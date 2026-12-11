---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-04-08T14:58:57-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-11T00:00:00-03:00"
  docs/phases/phase-02-auth/phase-02-auth.md: "2026-05-12T12:23:19-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o upload de vídeos de até 10 GB sem travar a API, com pré-cadastro como rascunho, processamento automático (metadados + thumbnail), URL única, streaming e download — com fila BullMQ + Redis, object storage MinIO/S3 e worker de vídeo em processo separado, subindo via Docker Compose junto com a stack.

---

## Step Implementations

### SI-03.1 — Dependências, configuração e Docker Compose

**Description:** Instalar as dependências da fase, criar os namespaces de configuração (`storage`, `queue`, `videos`) seguindo o padrão `registerAs` da Fase 01, estender o schema Joi e adicionar os serviços novos ao Compose.

**Technical actions:**

- Instalar em `nestjs-project`: `@nestjs/bullmq@^11.0.5`, `bullmq@^5.81.6`, `ioredis@^5.11.1`, `@aws-sdk/client-s3@^3.1189.0`, `@aws-sdk/s3-request-presigner@^3.1189.0`
- Criar `src/config/storage.config.ts` — `registerAs('storage', ...)` lendo `STORAGE_ENDPOINT` (default `'minio'`), `STORAGE_REGION` (default `'us-east-1'`), `STORAGE_ACCESS_KEY` (default `'minioadmin'`), `STORAGE_SECRET_KEY` (required em produção, default de dev `'minioadmin'`), `STORAGE_BUCKET` (default `'streamtube-videos'`), `STORAGE_FORCE_PATH_STYLE` (default `true`), `STORAGE_PRESIGNED_URL_EXPIRATION_SECONDS` (default `3600`)
- Criar `src/config/queue.config.ts` — `registerAs('queue', ...)` lendo `REDIS_HOST` (default `'redis'`), `REDIS_PORT` (default `6379`), `VIDEO_PROCESSING_MAX_ATTEMPTS` (default `3`)
- Criar `src/config/videos.config.ts` — `registerAs('videos', ...)` lendo `VIDEO_MAX_SIZE_BYTES` (default `10737418240` = 10 GB), `VIDEO_UPLOAD_PART_SIZE_BYTES` (default `67108864` = 64 MiB), `VIDEO_ALLOWED_MIME_TYPES` (default `video/mp4,video/webm,video/quicktime`)
- Estender `src/config/env.validation.ts` com as novas variáveis e atualizar `.env.example`
- Adicionar ao `nestjs-project/compose.yaml`: serviço `minio` (imagem `minio/minio`, API em 9000, console em 9001, comando `server /data --console-address ":9001"`, healthcheck), serviço `redis` (imagem `redis:7-alpine`, AOF ativado, healthcheck), serviço `video-worker` (build com `Dockerfile.worker`, depende de `db`, `redis` e `minio` saudáveis)
- Criar `nestjs-project/Dockerfile.worker` (base `jrottenberg/ffmpeg:7-alpine` + Node 25, instala dependências, roda `node dist/worker/main`)

**Dependencies:** None

**Acceptance criteria:**

- `npm install` completa sem erros; `npx tsc --noEmit` sai com código 0
- Subir a stack com `docker compose up -d` levanta `minio`, `redis` e `video-worker` saudáveis junto com `nestjs-api`, `db` e `mailpit` (validação com Docker — ver `progress.md`)

---

### SI-03.2 — Entidade Video e migration

**Description:** Criar a entidade `Video` ligada ao canal, com o ciclo de status, e a migration que cria a tabela `videos`.

**Technical actions:**

- Criar `src/videos/entities/video.entity.ts` — `@Entity('videos')` com `id` (uuid), `channel_id` (uuid, FK para `channels.id`), `title` (varchar 200), `description` (text, nullable), `slug` (varchar 11, único), `status` (enum `VideoStatus`: `draft`, `uploading`, `processing`, `ready`, `error`), `original_filename` (varchar 255), `mime_type` (varchar 100), `size_bytes` (bigint, nullable), `duration_seconds` (numeric, nullable), `width`/`height` (int, nullable), `video_codec`/`format` (varchar, nullable), `storage_key` (varchar 500, nullable), `thumbnail_storage_key` (varchar 500, nullable), `upload_id` (varchar 255, nullable — id do multipart em andamento), `error_message` (text, nullable), `created_at`/`updated_at`, relação `ManyToOne` para `Channel`
- Criar `src/videos/video-status.enum.ts` com o enum `VideoStatus`
- Criar a migration `<timestamp>-CreateVideos.ts` em `src/database/migrations/` criando a tabela `videos` com FK para `channels(id)` e índice único em `slug`
- Registrar a entidade no `VideosModule` via `TypeOrmModule.forFeature([Video])`

**Dependencies:** SI-03.1

**Acceptance criteria:**

- Migration executa e cria a tabela; `migrations.integration-spec.ts` continua verde
- Entidade carrega via `autoLoadEntities` sem erro de bootstrap

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/entities/video.entity.integration-spec.ts` | Integration | Persiste e lê um vídeo ligado a um canal; unicidade do slug é imposta |

---

### SI-03.3 — StorageService (MinIO/S3)

**Description:** Criar o serviço de object storage que encapsula o SDK S3: multipart upload, URLs pré-assinadas, leitura com Range e exclusão.

**Technical actions:**

- Criar `src/videos/storage/storage.service.ts` — `StorageService` com `S3Client` configurado a partir de `storageConfig` (endpoint, região, credenciais, `forcePathStyle`)
- Métodos: `createMultipartUpload(key, mimeType)` → `uploadId`; `presignedUploadPartUrl(key, uploadId, partNumber)` → URL pré-assinada de `UploadPartCommand` (expiração configurada); `completeMultipartUpload(key, uploadId, parts)`; `abortMultipartUpload(key, uploadId)`; `getObjectStream(key, range?)` → stream com `ContentLength`/`ContentRange` para streaming; `putObject(key, body, mimeType)` (thumbnail); `deleteByPrefix(prefix)` (exclusão de um vídeo)
- Criar `src/videos/storage/storage.module.ts` exportando o `StorageService`
- Criar `src/videos/storage/storage.service.spec.ts` (unit, com cliente S3 mockado)

**Dependencies:** SI-03.1

**Acceptance criteria:**

- Upload multipart completo funciona contra o MinIO local (validação com Docker)
- `getObjectStream` repassa `Range` e devolve os headers necessários para 206

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/storage/storage.service.spec.ts` | Unit | Gera URLs pré-assinadas por parte; completa/aborta multipart; repassa Range ao GetObject |

---

### SI-03.4 — Upload: initiate, part URLs, complete, abort

**Description:** Implementar os endpoints de upload com pré-cadastro do vídeo como rascunho e o fluxo multipart completo.

**Technical actions:**

- Criar `src/videos/dto/initiate-upload.dto.ts` (`title`, `description?`, `originalFilename`, `mimeType`, `sizeBytes`) com validação `class-validator` (título 1–200 chars; `mimeType` em `VIDEO_ALLOWED_MIME_TYPES`; `sizeBytes` 1–`VIDEO_MAX_SIZE_BYTES`)
- Criar `src/videos/dto/upload-part-urls.dto.ts` (`partNumbers: number[]`, cada um 1–10000) e `src/videos/dto/complete-upload.dto.ts` (`parts: { partNumber, etag }[]` ordenados)
- Criar `src/videos/videos.service.ts` — `initiateUpload(channelId, dto)`: resolve o canal do usuário autenticado, gera o slug único (retry até 5 vezes em colisão 23505, mesmo padrão de `channels.service.ts`), cria o vídeo como `draft` com `storage_key = videos/{id}/original.{ext}` e inicia o multipart no storage, salvando o `uploadId`; `getUploadPartUrls(videoId, channelId, dto)`; `completeUpload(videoId, channelId, dto)`: completa o multipart, marca `processing` e enfileira o job `video.processing`; `abortUpload(videoId, channelId)`: aborta o multipart e remove o vídeo em `draft`/`uploading`
- Criar `src/videos/videos.controller.ts` — `POST /videos/initiate`, `POST /videos/:id/upload-parts`, `POST /videos/:id/complete-upload`, `POST /videos/:id/abort-upload` (todos autenticados via guard global; dono = canal do usuário)
- Novas exceções de domínio em `src/common/exceptions/domain.exception.ts`: `VideoNotFoundException` (404, `VIDEO_NOT_FOUND`), `VideoNotOwnedException` (403, `VIDEO_NOT_OWNED`), `InvalidVideoStateException` (409, `INVALID_VIDEO_STATE`), `UnsupportedVideoTypeException` (415, `UNSUPPORTED_VIDEO_TYPE`), `VideoTooLargeException` (413, `VIDEO_TOO_LARGE`)

**Dependencies:** SI-03.2, SI-03.3, SI-03.5 (para o enqueue no `completeUpload`)

**Acceptance criteria:**

- `POST /videos/initiate` cria o vídeo como `draft` e devolve `uploadId` + slug + `storageKey`
- Completar o upload move o vídeo para `processing` e enfileira o job
- Upload de arquivo maior que 10 GB é rejeitado com 413 antes de qualquer chamada ao storage

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Slug único com retry; rejeita tipo/tamanho inválido; transições de estado |
| `src/videos/videos.controller.spec.ts` | Unit | Mapeia DTOs e códigos de erro |
| `src/videos/videos.e2e-spec.ts` | E2E | Fluxo initiate → part URLs → complete → processing (requer Docker) |

---

### SI-03.5 — Fila BullMQ e eventos

**Description:** Configurar a fila `video-processing` e o contrato de eventos do processamento.

**Technical actions:**

- Criar `src/videos/queue/video-queue.module.ts` — `BullModule.registerQueueAsync({ name: 'video-processing', ... })` com conexão Redis a partir de `queueConfig` e `defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: { age: 604800 }, removeOnFail: { age: 604800 } }`
- Criar `src/videos/queue/video-processing.job.ts` — payload `{ videoId, storageKey, mimeType }`, nome do job `video.processing`
- Criar `src/videos/queue/video-queue.service.ts` — `enqueueProcessing(video)` com `jobId = video-{id}` (idempotência: o mesmo vídeo não enfileira duas vezes)
- Registrar o módulo de fila no `VideosModule`

**Dependencies:** SI-03.1

**Acceptance criteria:**

- Job enfileirado aparece na fila `video-processing` do Redis; re-enfileirar o mesmo vídeo não duplica o job

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/queue/video-queue.service.spec.ts` | Unit | Enfileira com jobId idempotente e opções de retry |

---

### SI-03.6 — Worker FFmpeg: metadados e thumbnail

**Description:** Implementar o worker que consome a fila, extrai metadados com `ffprobe`, gera a thumbnail com `ffmpeg` e atualiza o vídeo para `ready` ou `error`.

**Technical actions:**

- Criar `src/worker/main.ts` — bootstrap NestJS mínimo do worker (`WorkerModule`), sem HTTP
- Criar `src/worker/worker.module.ts` — importa `VideosModule` (para `VideosService`/`StorageService`) e registra o processor
- Criar `src/videos/video-processing.processor.ts` — `@Processor('video-processing')` com `@Process('video.processing')`: baixa o objeto para arquivo temporário, roda `ffprobe` (JSON) para duração/dimensões/codec/formato, gera a thumbnail com `ffmpeg -ss <10% da duração> -vframes 1`, faz upload da thumbnail, atualiza o vídeo para `ready` (com metadados e `thumbnail_storage_key`) ou `error` (com `error_message`) em caso de falha; remove os arquivos temporários em `finally`
- Criar `src/videos/video-processing/ffmpeg.service.ts` — `FfmpegService` com `probe(filePath)` e `generateThumbnail(inputPath, outputPath, seconds)` via `child_process.spawn`, com timeout e parsing de erro
- Criar `src/videos/video-processing/ffmpeg.service.spec.ts` (unit, com `ffprobe`/`ffmpeg` reais em arquivo de teste gerado localmente — o binário existe no ambiente de desenvolvimento)

**Dependencies:** SI-03.2, SI-03.3, SI-03.5

**Acceptance criteria:**

- Um vídeo MP4 de teste é processado: duração e dimensões preenchidas, thumbnail gerada no storage, status `ready`
- Arquivo corrompido marca `error` com `error_message` e o job falha (retries do BullMQ)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/video-processing/ffmpeg.service.spec.ts` | Unit | `probe` retorna metadados de um MP4 real; `generateThumbnail` cria um JPEG válido |
| `src/videos/video-processing.processor.spec.ts` | Unit | Sucesso marca `ready`; falha marca `error` e relança para retry |

---

### SI-03.7 — Streaming, download e retry manual

**Description:** Implementar os endpoints públicos de acesso ao vídeo e a recuperação manual de falhas.

**Technical actions:**

- Em `videos.controller.ts`: `GET /videos/:slug/stream` (`@Public()`, repassa o header `Range` ao storage e devolve 206 com `Content-Range`/`Accept-Ranges`, ou 200 sem Range), `GET /videos/:slug/download` (autenticado, dono; `Content-Disposition: attachment`), `GET /videos/:slug` (metadados públicos do vídeo pronto; 404 se não existir ou não estiver `ready`), `POST /videos/:id/retry` (autenticado, dono; só aceita vídeo em `error`, volta para `processing` e reenfileira)
- Em `videos.service.ts`: `getBySlug`, `streamVideo` (valida estado `ready`), `retryProcessing`

**Dependencies:** SI-03.4, SI-03.6

**Acceptance criteria:**

- `GET /videos/:slug/stream` com `Range: bytes=0-1023` devolve 206 com os 1024 primeiros bytes
- `POST /videos/:id/retry` em vídeo `ready` devolve 409 `INVALID_VIDEO_STATE`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.e2e-spec.ts` | E2E | Stream 206, download com attachment, retry 409 (requer Docker) |

---

### SI-03.8 — Fechamento: DoD, CLAUDE.md e revisão

**Description:** Garantir a Definition of Done, atualizar a documentação de IA e revisar os critérios de aceite item a item.

**Technical actions:**

- Atualizar `CLAUDE.md` (raiz) e `nestjs-project/CLAUDE.md` (se existir) com a seção de vídeos: módulo, endpoints, fila/worker, storage e comandos de validação — coerente com o código
- Rodar `npx tsc --noEmit` (código 0), `npm run lint` nos arquivos novos (limpos; a dívida pré-existente de lint da base está registrada em `context.md` e fora do escopo), suíte de testes unitários verde
- Atualizar `docs/phases/phase-03-videos/progress.md` com status e testes por SI, incluindo o que só pode ser validado com Docker

**Dependencies:** SI-03.1 – SI-03.7

**Acceptance criteria:**

- `npx tsc --noEmit` com código 0; testes unitários novos verdes; `validation.md` continua `clean`

---

## Technical Specifications

### Data Model

Tabela `videos`:

| Coluna | Tipo | Regras |
|--------|------|--------|
| `id` | uuid, PK | gerado pelo banco |
| `channel_id` | uuid, FK → `channels.id` | obrigatório; vídeos pertencem a um canal |
| `title` | varchar(200) | obrigatório |
| `description` | text, nullable | opcional |
| `slug` | varchar(11), unique | gerado no initiate; retry em colisão |
| `status` | enum `draft`, `uploading`, `processing`, `ready`, `error` | default `draft` |
| `original_filename` | varchar(255) | obrigatório |
| `mime_type` | varchar(100) | `video/mp4`, `video/webm` ou `video/quicktime` |
| `size_bytes` | bigint, nullable | informado no initiate; confirmado no complete |
| `duration_seconds` | numeric, nullable | preenchido pelo worker |
| `width` / `height` | int, nullable | preenchidos pelo worker |
| `video_codec` / `format` | varchar, nullable | preenchidos pelo worker |
| `storage_key` | varchar(500), nullable | `videos/{id}/original.{ext}` |
| `thumbnail_storage_key` | varchar(500), nullable | `videos/{id}/thumbnail.jpg` |
| `upload_id` | varchar(255), nullable | id do multipart em andamento |
| `error_message` | text, nullable | preenchido pelo worker em falha |
| `created_at` / `updated_at` | timestamptz | automáticos |

### API Contracts

Base: `/videos` (autenticado via JWT global, exceto onde indicado `@Public()`).

| Método | Endpoint | Request | Response |
|--------|----------|---------|----------|
| POST | `/videos/initiate` | `{ title, description?, originalFilename, mimeType, sizeBytes }` | 201 `{ id, slug, status: 'draft', storageKey, uploadId }` |
| POST | `/videos/:id/upload-parts` | `{ partNumbers: number[] }` | 200 `{ parts: [{ partNumber, url }] }` |
| POST | `/videos/:id/complete-upload` | `{ parts: [{ partNumber, etag }] }` | 200 `{ id, slug, status: 'processing' }` |
| POST | `/videos/:id/abort-upload` | — | 204 |
| GET | `/videos/:slug` | — | 200 `{ id, slug, title, description, status, durationSeconds, width, height, thumbnailUrl }` (só `ready`; senão 404) |
| GET | `/videos/:slug/stream` | header `Range` opcional | 200 ou 206 (`Content-Range`, `Accept-Ranges: bytes`), stream do vídeo |
| GET | `/videos/:slug/download` | — | 200 com `Content-Disposition: attachment` |
| POST | `/videos/:id/retry` | — | 200 `{ id, slug, status: 'processing' }` (só de `error`) |

### Authorization Matrix

| Endpoint | Anônimo | Autenticado (qualquer usuário) | Dono do vídeo |
|----------|---------|-------------------------------|---------------|
| `POST /videos/initiate` | 401 | 200/201 (cria no próprio canal) | — |
| `POST /videos/:id/upload-parts` | 401 | 403 se não for dono | 200 |
| `POST /videos/:id/complete-upload` | 401 | 403 se não for dono | 200 |
| `POST /videos/:id/abort-upload` | 401 | 403 se não for dono | 204 |
| `GET /videos/:slug` | 200 (só `ready`) | 200 (só `ready`) | 200 (só `ready`) |
| `GET /videos/:slug/stream` | 200/206 (só `ready`) | 200/206 (só `ready`) | 200/206 (só `ready`) |
| `GET /videos/:slug/download` | 401 | 403 se não for dono | 200 |
| `POST /videos/:id/retry` | 401 | 403 se não for dono | 200 |

### Error Catalog

| Código | HTTP | Quando |
|--------|------|--------|
| `VIDEO_NOT_FOUND` | 404 | Vídeo inexistente, ou `GET /:slug` de vídeo não `ready` |
| `VIDEO_NOT_OWNED` | 403 | Usuário autenticado tenta operar vídeo de outro canal |
| `INVALID_VIDEO_STATE` | 409 | Transição inválida (ex.: completar upload de vídeo `ready`; retry de vídeo `ready`) |
| `UNSUPPORTED_VIDEO_TYPE` | 415 | `mimeType` fora de `video/mp4`, `video/webm`, `video/quicktime` |
| `VIDEO_TOO_LARGE` | 413 | `sizeBytes` maior que `VIDEO_MAX_SIZE_BYTES` (10 GB) |
| `VALIDATION_ERROR` | 400 | DTO inválido (padrão da Fase 02) |
| `VIDEO_PROCESSING_FAILED` | 422 | Worker esgotou as tentativas (registrado em `error_message`; o status fica `error`) |

### Events / Messages

Fila `video-processing` (BullMQ, Redis):

| Job | Payload | Produtor | Consumidor |
|-----|---------|----------|------------|
| `video.processing` | `{ videoId, storageKey, mimeType }` | `VideosService.completeUpload` | `VideoProcessingProcessor` (worker) |

Opções do job: `jobId = video-{videoId}` (idempotência), `attempts: 3`, `backoff: { type: 'exponential', delay: 5000 }`, retenção de concluídos/falhados por 7 dias.

### Dependency Map

- SI-03.1 → base de todos os SIs (dependências, config, Compose)
- SI-03.2 → SI-03.4, SI-03.6 (entidade e migration)
- SI-03.3 → SI-03.4, SI-03.6 (storage)
- SI-03.5 → SI-03.4 (enqueue), SI-03.6 (consumo)
- SI-03.4 → SI-03.7 (endpoints de acesso dependem do vídeo existir)
- SI-03.6 → SI-03.7 (retry depende do worker)
- SI-03.1–SI-03.7 → SI-03.8 (fechamento)

### Deliverables

- `docs/decisions/technical-decisions-phase-03-videos.md`
- `docs/phases/phase-03-videos/` — `context.md`, `validation.md` (clean), `library-refs.md`, `phase-03-videos.md`, `progress.md`
- `nestjs-project/src/videos/` — módulo completo (entidade, serviço, controller, DTOs, storage, fila, processor, FFmpeg)
- `nestjs-project/src/worker/` — entrypoint e módulo do worker
- `nestjs-project/src/database/migrations/<timestamp>-CreateVideos.ts`
- `nestjs-project/compose.yaml` + `Dockerfile.worker` — MinIO, Redis, worker
- `CLAUDE.md` atualizado com a seção de vídeos
