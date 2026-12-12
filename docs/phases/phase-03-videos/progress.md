# phase-03-videos — Progress

## Status

Implementation complete locally on branch `feature/phase-03-videos` (from `main` — see the base-branch note in `context.md`). Unit verification green; Docker verification done in CI (see below).

## SI Status

### SI-03.1 — Dependencies, configuration and Docker Compose
- **Status:** completed
- **Tests:** `npx tsc --noEmit` exits with code 0; new dependencies installed (`@nestjs/bullmq@^11.0.5`, `bullmq@^5.81.6`, `ioredis@^5.11.1`, `@aws-sdk/client-s3@^3.1189.0`, `@aws-sdk/s3-request-presigner@^3.1189.0`)
- **Observations:** `minio`, `redis` and `video-worker` services added to `compose.yaml`. Docker is not available in the environment where this phase was implemented, so `docker compose up -d` could not be run here — pending validation on a machine with Docker.

### SI-03.2 — Video entity and migration
- **Status:** completed
- **Tests:** entity integration spec written (`src/videos/entities/video.entity.integration-spec.ts`) — requires PostgreSQL via Compose, pending
- **Observations:** migration `1796995200000-CreateVideos.ts` creates table `videos` with FK to `channels(id)` and unique `slug`. `migrations.integration-spec.ts` was intentionally left untouched: it pins the Phase 01/02 migration set (expects 2 migrations); the new migration is picked up by the glob in `src/database/data-source.ts` (`src/database/migrations/*.ts`).

### SI-03.3 — StorageService (MinIO/S3)
- **Status:** completed
- **Tests:** 5 unit tests passing (`storage.service.spec.ts`) — multipart create/complete/abort, presigned part URLs, Range passthrough
- **Observations:** none

### SI-03.4 — Upload: initiate, part URLs, complete, abort
- **Status:** completed
- **Tests:** 12 unit tests passing (`videos.service.spec.ts`); controller delegation covered in `videos.controller.spec.ts`
- **Observations:** found and fixed a real bug during testing: `abortMultipartUpload(...).catch(...)` threw when the underlying call did not return a promise — replaced by try/catch in both call sites in `videos.service.ts`.

### SI-03.5 — BullMQ queue and events
- **Status:** completed
- **Tests:** 2 unit tests passing (`video-queue.service.spec.ts`) — idempotent `jobId`, retry options, refusal without storage key
- **Observations:** none

### SI-03.6 — FFmpeg worker: metadata and thumbnail
- **Status:** completed
- **Tests:** 4 unit tests passing (`ffmpeg.service.spec.ts`, with real `ffmpeg`/`ffprobe` binaries on a generated test video); 3 unit tests passing (`video-processing.processor.spec.ts`)
- **Observations:** the BullMQ processor is registered only in `WorkerModule`, never in `VideosModule`, so the API process does not consume jobs.

### SI-03.7 — Streaming, download and manual retry
- **Status:** completed (code); end-to-end verification pending Docker
- **Tests:** stream 206 covered in `videos.controller.spec.ts`; full flow covered in `test/videos.e2e-spec.ts` — requires the full stack, pending
- **Observations:** download is owner-only (`findOwnedReadyBySlug`); stream and public metadata are public but only for `ready` videos.

### SI-03.8 — Closing: DoD, CLAUDE.md and review
- **Status:** completed, with the Docker caveats below
- **Tests:** `npx tsc --noEmit` exits with code 0; 35/35 unit tests in `src/videos/` passing; ESLint clean on all new files (`src/videos/`, `src/worker/`, new configs, migration, `test/videos.e2e-spec.ts`); `npm run build` succeeds and emits `dist/worker/main.js`
- **Observations:** `validation.md` remains `clean`. CLAUDE.md updated at the repo root and in `nestjs-project/` with the videos section.

## Verification Summary (local, no Docker)

| Check | Result |
|-------|--------|
| `npx tsc --noEmit` | code 0 |
| Unit tests `src/videos/` | 35/35 passing (7 suites) |
| Unit tests full suite (excl. integration) | 96/99 passing — 3 failures are the pre-existing module specs (`auth`, `channels`, `users`) that try to connect to PostgreSQL and fail with `ECONNRESET` in this environment; they fail identically on the untouched base |
| ESLint on new files | clean (0 errors) |
| ESLint full (`npm run lint`) | fails — 102 pre-existing errors on the `main` base (mostly `no-unsafe-*` in Phase 02 test files); out of scope for this phase, recorded in `context.md` |
| `npm run build` | succeeds; `dist/worker/main.js` emitted |

## Docker Verification (CI)

Validated in GitHub Actions with a clean compose environment:
`docker compose up -d --build`, migrations, integration tests
(12 suites, 82 tests) and e2e tests (4 suites, 58 tests) all green —
https://github.com/joseluizrosajunior/mba-ia-greenfield-project/actions/runs/48927433397

Startup bugs found by that validation and fixed on this branch:
`MAIL_FROM` quoting in `.env.example` that Compose could not parse;
the official `minio/minio` image no longer being publicly available
(replaced by the Chainguard image with a minimal `Dockerfile.minio`
adding `curl` for the healthcheck); the worker image installing only
production dependencies before building (`nest: not found`) and its
bind mount hiding the compiled `dist/`; the `StorageService` S3 client
parameter missing `@Optional()`, which kept the API from booting; the
migrations spec not covering the videos table/enum types; and the
storage bucket never being created on a clean MinIO (the service now
ensures it on startup).

Still manual: smoke test with a real MP4 through the presigned
multipart flow confirming the worker marks it `ready` with
duration/thumbnail and `GET /videos/:slug/stream` with `Range`
returns 206; full lint count check against the 102 pre-existing
errors.
