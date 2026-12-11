---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-04-08T14:58:57-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-11T00:00:00-03:00"
  docs/phases/phase-02-auth/phase-02-auth.md: "2026-05-12T12:23:19-03:00"
  docs/diagrams/software-arch.mermaid: "2026-04-08T14:58:57-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities**

- Upload de vídeos de até 10 GB sem travar a API, via multipart direto ao storage com URLs pré-assinadas
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático após o upload: extração de duração e metadados (ffprobe) e geração de thumbnail (ffmpeg)
- URL única por vídeo (slug aleatório de 11 caracteres), sem conflito
- Reprodução via streaming com suporte a Range (206 Partial Content) e download do vídeo
- Ciclo de status do vídeo: `draft → uploading → processing → ready | error`, refletido no banco
- Fila BullMQ + Redis e worker de vídeo em processo/container separado, subindo via Docker Compose junto com a stack

**Out of scope:** Edição de vídeo e publicação (Fase 04), página de visualização no frontend (Fase 05), comentários/likes/inscrições (Fase 06), home e busca (Fase 07). Interface de vídeo no frontend fora de escopo desta fase.

**Deliverables:** módulo de vídeos no backend, migration da tabela de vídeos, infraestrutura nova no Compose (MinIO, Redis, worker), testes nos níveis adequados, CLAUDE.md atualizado com a seção de vídeos.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — nenhuma tela desta fase.

**Sequencing notes:** Depends on Fase 01 (configuração base) e Fase 02 (autenticação, usuários e canais). Os vídeos pertencem a um canal (relação 1:1 usuário–canal criada no cadastro).

**Neighbors (for boundary detection only):** Fase 02 (prior), Fase 04 — Gerenciamento de Vídeos e Canal (next).

**Base branch note:** A branch `dev` do repositório está desatualizada e não contém o backend da Fase 02 (auth, users, channels). A base real desta fase é a `main`, que contém as Fases 01 e 02 completas. A branch `feature/phase-03-videos` foi criada a partir de `main` por esse motivo; o desvio de Git Flow está registrado aqui e deve ser reconciliado com a integração da `main` de volta para `dev` após o merge desta fase.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Tecnologia da fila | decided | A (BullMQ + Redis) | @nestjs/bullmq@^11.0.5, bullmq@^5.81.6, ioredis@^5.11.1 |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Backend | Estratégia de upload de 10 GB | decided | A (multipart pré-assinado) | @aws-sdk/client-s3@^3.1189.0, @aws-sdk/s3-request-presigner@^3.1189.0 |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Backend | Worker de vídeo | decided | A (processo separado, spawn ffmpeg/ffprobe) | — |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Backend | URL única por vídeo | decided | A (slug base62, 11 chars, retry) | — |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | Streaming e download | decided | A (proxy com Range/206 na API) | — |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | Ciclo de status e falhas | decided | A (estados + 3 tentativas + retry manual) | — |
| phase-03-videos/TD-07 | technical-decisions-phase-03-videos.md | Backend | Organização do storage | decided | A (bucket único, chaves por vídeo) | — |
| phase-03-videos/TD-08 | technical-decisions-phase-03-videos.md | Backend | Geração de thumbnail | decided | A (frame a 10% da duração) | — |

## Existing Patterns Reused

- Guard JWT global (`JwtAuthGuard` + `@Public()`), filtro de exceções de domínio (`DomainException` com `errorCode`/`httpStatus`), `ValidationPipe` global com whitelist.
- Config namespaces via `registerAs` + validação Joi em `env.validation.ts`; hosts de serviços sempre pelo nome do serviço do Compose, nunca `localhost`.
- Repository pattern via TypeORM (`TypeOrmModule.forFeature`, `DataSource.transaction`); migrations versionadas em `src/database/migrations/`.
- Retry de unicidade com pré-checagem + tratamento de `QueryFailedError` 23505, no mesmo padrão de `channels.service.ts` (nickname).
- Testes: `*.spec.ts` (unit), `*.integration-spec.ts` (integração com banco/serviços reais), `*.e2e-spec.ts` (e2e via supertest).

## Known Constraints

- Docker não está disponível no ambiente onde esta fase foi implementada: os serviços novos do Compose (MinIO, Redis, worker) e os testes de integração/e2e que dependem de Postgres/Redis/MinIO não puderam ser executados aqui. A validação com Docker está documentada em `progress.md` como passo obrigatório na máquina com Docker antes de considerar a fase pronta.
- O lint completo (`npm run lint`) já falha na base da `main` (102 erros pré-existentes em arquivos de teste da Fase 02, majoritariamente `no-unsafe-*` sobre `any`). Os arquivos novos desta fase são lint-clean; a dívida pré-existente não foi incluída no escopo desta fase.
