# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

> **Phase:** 03 — Upload e Processamento de Vídeos
> **Status:** Finalized
> **Date:** 2026-12-11

---

## TD-01: Tecnologia da fila de processamento

**Context:** A Fase 03 precisa de uma fila em segundo plano entre a API e o worker de vídeo. O plano do projeto deixa essa decisão explicitamente em aberto ("TBD"). A fila precisa suportar retries com backoff, jobs falhados observáveis (DLQ) e execução concorrente no worker, rodando localmente em Docker e sem acoplamento a um provedor de nuvem.

**Options:**

### Option A: BullMQ + Redis
- Fila em Redis com a biblioteca `bullmq` e a integração oficial `@nestjs/bullmq`. Jobs com tentativas configuráveis, backoff exponencial, delayed jobs, rate limiting e eventos de ciclo de vida. Redis 7 em container próprio no Compose.
- **Pros:** Integração nativa com NestJS (decorators `@Processor`, `@Process`, `@InjectQueue`); retries e DLQ (jobs falhados retidos) sem código extra; dashboard/observabilidade via eventos do BullMQ; Redis também serve para rate limiting e cache futuros; roda localmente em Docker sem conta de nuvem.
- **Cons:** Introduz um novo serviço (Redis) na stack; jobs são perdidos se o Redis perder os dados sem persistência (mitigado com AOF ativado); exige disciplina de versionamento dos payloads dos jobs.

### Option B: RabbitMQ (AMQP)
- Broker AMQP maduro, com exchanges, routing keys e dead-letter exchanges nativas.
- **Pros:** DLQ de primeira classe via dead-letter exchange; roteamento flexível; muito usado em produção.
- **Cons:** Não tem integração oficial com NestJS tão direta quanto o BullMQ; modelo AMQP é mais complexo para um único tipo de job; mais um serviço pesado para operar localmente; retries com backoff exigem configuração manual de TTL/DLX.

### Option C: Amazon SQS
- Fila gerenciada da AWS, sem servidor para operar.
- **Pros:** Zero operação; DLQ nativa; escala gerenciada.
- **Cons:** Exige conta AWS e credenciais mesmo em desenvolvimento (LocalStack para testes locais é uma simulação, não o serviço real); custo por milhão de requisições; acoplamento ao provedor; latência de polling maior.

### Option D: pg-boss (fila no PostgreSQL)
- Fila implementada sobre o PostgreSQL que já existe no projeto.
- **Pros:** Nenhuma infraestrutura nova; transacionalidade com o banco.
- **Cons:** Acopla processamento assíncrono ao banco transacional (contenção em carga); throughput e latência inferiores a um broker dedicado; sem ecossistema de observabilidade de filas.

**Recommendation:** **Option A (BullMQ + Redis)** — É a única opção com integração oficial NestJS, retries/DLQ sem código customizado e operação local simples em Docker. O custo de um serviço Redis é baixo e o Redis já é um candidato natural para as próximas fases.

**Decision:** A (BullMQ 5 + Redis 7, via `@nestjs/bullmq`)

**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^5.81.6`, `ioredis@^5.11.1`

---

## TD-02: Estratégia de upload de arquivos de até 10 GB

**Context:** O upload de até 10 GB não pode passar pelo processo da API: segurar 10 GB em memória ou em stream bloqueia o event loop, estoura timeouts de proxy e impede retomada após falha de conexão. O plano exige upload sem travar o sistema.

**Options:**

### Option A: Upload multipart direto ao storage, com URLs pré-assinadas
- A API inicia um multipart upload no S3/MinIO e devolve URLs pré-assinadas por parte (tamanho fixo de 64 MiB). O cliente envia cada parte direto ao MinIO e a API só completa o multipart. O arquivo nunca passa pela API.
- **Pros:** A API não toca nos bytes do vídeo; partes podem ser enviadas em paralelo e retomadas individualmente após falha; limite prático de 10 GB respeitado (até ~157 partes de 64 MiB); padrão S3, sem código de streaming customizado na API.
- **Cons:** Mais endpoints (iniciar, URLs das partes, completar, abortar); o cliente precisa implementar o loop de partes; o multipart precisa ser abortado se o cliente desistir (limpeza por job de expiração ou endpoint de abort).

### Option B: PUT único com URL pré-assinada
- A API gera uma única URL pré-assinada de PUT e o cliente envia o arquivo inteiro direto ao storage.
- **Pros:** Fluxo mais simples — um endpoint, um PUT.
- **Cons:** O S3 limita um PUT único a 5 GB, então não atende o requisito de 10 GB; falha no meio do envio obriga reenviar o arquivo inteiro; sem paralelismo.

### Option C: Upload via API com streaming para o storage
- O cliente envia o arquivo para a API (multipart/form-data) e a API faz stream para o MinIO.
- **Pros:** Um único endpoint; a API valida tudo antes de persistir.
- **Cons:** Cada byte passa pela API — é exatamente o caminho que o plano proíbe ("passar o arquivo inteiro pela API é o caminho errado"); consome memória/CPU da API, trava sob concorrência e não permite retomada parcial. **Descartada pelo plano.**

**Recommendation:** **Option A (multipart pré-assinado)** — É a única opção que atende 10 GB, permite retomada por parte e mantém a API fora do caminho dos bytes.

**Decision:** A (multipart S3, partes de 64 MiB, URLs pré-assinadas por parte, expiração de 1 h)

**Libraries:** `@aws-sdk/client-s3@^3.1189.0`, `@aws-sdk/s3-request-presigner@^3.1189.0`

---

## TD-03: Como o worker roda e processa o vídeo

**Context:** A extração de metadados e a geração de thumbnail são pesadas (FFmpeg) e não podem rodar no request da API. É preciso um worker separado que consuma a fila, com FFmpeg disponível, e que atualize o banco e o storage.

**Options:**

### Option A: Processo NestJS separado no Compose, BullMQ Worker, FFmpeg via spawn
- Um segundo entrypoint (`src/worker/main.ts`) no mesmo `nestjs-project`, com seu próprio serviço no Compose (`video-worker`, imagem com FFmpeg instalado). O worker usa `ffprobe` para metadados (JSON) e `ffmpeg` para o thumbnail, invocados via `child_process.spawn` — sem wrapper de terceiros.
- **Pros:** Reusa os módulos NestJS existentes (TypeORM, config, storage); separação real de processo — um vídeo pesado não afeta a API; `spawn` direto evita dependência de `fluent-ffmpeg` (pouco mantido) e deixa o comando FFmpeg explícito e testável; escala por réplicas do serviço no Compose.
- **Cons:** Imagem do worker precisa do FFmpeg instalado (Dockerfile próprio); o parsing do JSON do `ffprobe` é manual; concorrência do worker precisa ser limitada (1 job por réplica por padrão) para não sobrecarregar CPU.

### Option B: Worker dentro do processo da API
- O BullMQ Worker roda no mesmo processo da API (`@Processor` registrado no `AppModule`).
- **Pros:** Menos serviços e menos Dockerfile.
- **Cons:** O processamento compete por CPU com os requests da API; um crash do FFmpeg pode derrubar a API; viola a separação prevista no diagrama de arquitetura (worker como container próprio).

### Option C: Função serverless / serviço externo
- Processamento delegado a um serviço gerenciado (ex.: AWS Lambda + MediaConvert).
- **Pros:** Escala gerenciada.
- **Cons:** Exige conta de nuvem e acoplamento ao provedor; impossível de validar localmente em Docker; fora do escopo de infraestrutura local do projeto.

**Recommendation:** **Option A (worker separado, spawn direto de ffmpeg/ffprobe)** — Segue o diagrama de arquitetura, isola a carga da API e mantém o processamento validável localmente em Docker.

**Decision:** A (serviço `video-worker` no Compose, entrypoint `src/worker/main.ts`, `ffprobe`/`ffmpeg` via `spawn`)

---

## TD-04: Estratégia de URL única por vídeo

**Context:** Cada vídeo precisa de uma URL curta e única, sem conflito com outros vídeos, usável para assistir e compartilhar. O plano sugere que a URL seja gerada no cadastro do vídeo.

**Options:**

### Option A: Slug aleatório de 11 caracteres (base62), com retry em colisão
- `crypto.randomBytes` codificado em base62 (`A-Za-z0-9`), 11 caracteres (~62^11 combinações). Unicidade garantida por constraint única no banco + retry com novo slug em caso de colisão (mesmo padrão do `nickname.util` dos canais, com até 5 tentativas).
- **Pros:** Curto, legível e compartilhável; colisão praticamente impossível e, se ocorrer, tratada; não vaza informação (sem ID sequencial nem título).
- **Cons:** Não é memorável nem semântico; requer uma coluna única e o loop de retry.

### Option B: UUID v4 como identificador público
- Usar o próprio `id` (UUID) do vídeo na URL.
- **Pros:** Zero código extra; unicidade garantida.
- **Cons:** URL longa (36 caracteres) e pouco amigável para compartilhar; vaza o identificador interno do banco.

### Option C: Slug derivado do título
- Gerar o slug a partir do título (`meu-video-legal`) com sufixo numérico em colisão.
- **Pros:** Semântico e amigável.
- **Cons:** Títulos mudam (o slug ficaria obsoleto ou precisaria de redirecionamento); títulos duplicados geram colisões frequentes; títulos em outros idiomas exigem normalização.

**Recommendation:** **Option A (slug aleatório de 11 caracteres)** — Atende "URL única, sem conflito" com o menor acoplamento ao conteúdo e reusa o padrão de retry já existente no projeto.

**Decision:** A (slug base62 de 11 caracteres, coluna única, retry até 5 vezes)

---

## TD-05: Streaming e download

**Context:** O usuário precisa assistir ao vídeo sem baixar o arquivo inteiro (streaming com seek) e também poder baixá-lo. O storage não pode ficar público: só o dono (ou vídeo pronto) deve ser acessível, e a autorização pertence à API.

**Options:**

### Option A: API faz proxy com suporte a Range (206 Partial Content)
- `GET /videos/:slug/stream` valida a autorização na API, abre o objeto no MinIO com o header `Range` repassado e devolve `206 Partial Content` com `Content-Range`, `Accept-Ranges: bytes` e o stream pipado. `GET /videos/:slug/download` faz o mesmo com `Content-Disposition: attachment`.
- **Pros:** Autorização centralizada na API (o storage nunca é exposto); o player faz seek normalmente via Range; download e streaming compartilham o mesmo caminho.
- **Cons:** Os bytes passam pela API no streaming (aceitável: é leitura com pipe, sem buffer em memória, e o volume é limitado ao consumo real do player — diferente do upload, onde o arquivo inteiro atravessaria a API em escrita).

### Option B: Redirecionar para URL pré-assinada do MinIO
- A API valida e devolve um redirect 302 para uma URL pré-assinada de GET no MinIO.
- **Pros:** A API não toca nos bytes nem no streaming.
- **Cons:** O cliente passa a falar direto com o storage (o host do MinIO vaza para o navegador); expiração curta da URL quebra seek longo; o player precisa seguir redirects com Range preservado, o que nem todos os players fazem bem.

### Option C: Bucket público com URLs diretas
- O bucket de vídeos é público e o frontend lê direto do MinIO.
- **Pros:** Mais simples.
- **Cons:** Qualquer pessoa com a URL acessa qualquer vídeo, inclusive rascunhos; viola o controle de acesso do projeto. **Descartada.**

**Recommendation:** **Option A (proxy com Range/206 na API)** — Mantém a autorização na API e o comportamento de seek correto. O custo de bytes passando pela API é de leitura sob demanda, não de escrita de 10 GB.

**Decision:** A (endpoints de stream e download na API, repassando `Range` ao S3 e devolvendo 206)

---

## TD-06: Ciclo de status e tratamento de falhas

**Context:** O vídeo passa por estados bem definidos e o processamento pode falhar (arquivo corrompido, FFmpeg com erro, MinIO indisponível). O sistema precisa refletir o estado no banco, retentar falhas transitórias e não deixar o vídeo preso em "processando" para sempre.

**Options:**

### Option A: Máquina de estados no banco + retries do BullMQ + endpoint de retry manual
- Estados: `draft → uploading → processing → ready | error`. Transições: `initiate` cria `draft`; `complete-upload` move para `processing` e enfileira o job; o worker marca `ready` no sucesso ou `error` (com `error_message`) na falha. BullMQ: 3 tentativas, backoff exponencial (5 s, 30 s, 2 min). Jobs falhados ficam retidos na fila (DLQ implícita do BullMQ) e `POST /videos/:id/retry` permite reenfileirar manualmente um vídeo em `error`.
- **Pros:** Estado sempre visível no banco; falhas transitórias se resolvem sozinhas; falha definitiva fica explícita e recuperável manualmente; sem tabela de DLQ customizada.
- **Cons:** Retry manual exige ação do dono; jobs falhados ocupam espaço no Redis até limpeza (configurar retenção de 7 dias).

### Option B: Apenas estados, sem retry automático
- Falha no worker marca `error` imediatamente, sem retentativas.
- **Pros:** Mais simples.
- **Cons:** Falha transitória (MinIO indisponível por segundos) vira erro definitivo e exige intervenção manual sempre.

### Option C: Retry infinito até sucesso
- O job é retentado indefinidamente.
- **Pros:** Nunca perde um vídeo por falha transitória longa.
- **Cons:** Arquivo corrompido gera retry infinito e consome o worker para sempre; sem visibilidade de falha definitiva.

**Recommendation:** **Option A (estados + 3 tentativas com backoff + retry manual)** — Equilibra recuperação automática e visibilidade de falha definitiva.

**Decision:** A (`draft → uploading → processing → ready | error`; BullMQ attempts 3, backoff exponencial; `POST /videos/:id/retry`)

---

## TD-07: Organização do storage

**Context:** Vídeos e thumbnails precisam de chaves previsíveis no storage, sem colisão entre vídeos e sem vazar o layout interno para o cliente.

**Options:**

### Option A: Um bucket, chaves por vídeo
- Bucket único `streamtube-videos`. Chaves: `videos/{videoId}/original.{ext}` para o arquivo e `videos/{videoId}/thumbnail.jpg` para o thumbnail. O `videoId` (UUID interno) nunca aparece na URL pública — o acesso é pelo slug.
- **Pros:** Uma configuração de bucket; ciclo de vida e limpeza por prefixo de vídeo; exclusão de um vídeo é um delete por prefixo.
- **Cons:** Thumbnails e vídeos compartilham políticas de bucket (aceitável: ambos são privados e servidos pela API).

### Option B: Buckets separados para vídeos e thumbnails
- `streamtube-videos` e `streamtube-thumbnails`.
- **Pros:** Políticas separadas (ex.: thumbnails poderiam ser públicas no futuro).
- **Cons:** Duas configurações, duas credenciais de bucket para gerenciar; sem benefício concreto nesta fase.

**Recommendation:** **Option A (bucket único, chaves por vídeo)** — Mais simples e suficiente; a separação por bucket pode ser feita depois sem mudar a API.

**Decision:** A (bucket `streamtube-videos`; `videos/{videoId}/original.{ext}` e `videos/{videoId}/thumbnail.jpg`)

---

## TD-08: Geração de thumbnail

**Context:** Após o upload, o sistema gera automaticamente uma thumbnail a partir de um frame do vídeo.

**Options:**

### Option A: Frame a 10% da duração, JPEG, via ffmpeg
- `ffmpeg -ss <10% da duração> -i <entrada> -vframes 1 -q:v 2 thumbnail.jpg`. O ponto de 10% evita telas pretas de abertura e créditos finais.
- **Pros:** Representativo do conteúdo; um único frame, rápido de gerar; JPEG com qualidade 2 é compacto.
- **Cons:** Em vídeos muito curtos, 10% pode ainda ser tela preta (mitigado: se a duração for menor que 10 s, usa 1 s).

### Option B: Primeiro frame (`-ss 0`)
- **Pros:** Mais simples, sem precisar da duração antes.
- **Cons:** Frequentemente tela preta ou fade-in.

**Recommendation:** **Option A (frame a 10% da duração, fallback para 1 s em vídeos curtos)** — Melhor representatividade com custo zero adicional.

**Decision:** A (thumbnail JPEG a 10% da duração, fallback 1 s)
