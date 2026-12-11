# phase-03-videos — Library References

Libraries fixadas nesta fase, com as versões instaladas no `nestjs-project/package.json`.

## @nestjs/bullmq — ^11.0.5

- **Uso:** integração oficial do BullMQ com NestJS — `BullModule.forRootAsync`, `@InjectQueue`, `@Processor`, `@Process`.
- **Versão instalada:** 11.0.5 (compatível com NestJS 11).
- **Referência:** documentação oficial do NestJS, capítulo "Queues" (BullMQ), e README do pacote `@nestjs/bullmq`.

## bullmq — ^5.81.6

- **Uso:** fila de jobs em Redis — tentativas, backoff exponencial, jobs falhados retidos (DLQ), eventos de ciclo de vida.
- **Versão instalada:** 5.81.6.
- **Referência:** documentação oficial do BullMQ v5 (`docs.bullmq.io`).

## ioredis — ^5.11.1

- **Uso:** cliente Redis usado pelo BullMQ (dependência peer/transitiva) e pela configuração de conexão da fila.
- **Versão instalada:** 5.11.1.
- **Referência:** documentação oficial do ioredis v5.

## @aws-sdk/client-s3 — ^3.1189.0

- **Uso:** cliente S3 — `CreateMultipartUploadCommand`, `UploadPartCommand`, `CompleteMultipartUploadCommand`, `AbortMultipartUploadCommand`, `GetObjectCommand`, `PutObjectCommand`, `DeleteObjectsCommand`.
- **Versão instalada:** 3.1189.0.
- **Referência:** AWS SDK for JavaScript v3, API Reference do `@aws-sdk/client-s3`.

## @aws-sdk/s3-request-presigner — ^3.1189.0

- **Uso:** geração de URLs pré-assinadas (`getSignedUrl`) para `PutObject` (partes do multipart) e `GetObject`.
- **Versão instalada:** 3.1189.0.
- **Referência:** AWS SDK for JavaScript v3, pacote `@aws-sdk/s3-request-presigner`.

## FFmpeg / ffprobe (binários do sistema, sem pacote npm)

- **Uso:** `ffprobe` para extração de metadados (duração, dimensões, codec, formato) em JSON; `ffmpeg` para geração da thumbnail (1 frame JPEG).
- **Versão:** a instalada na imagem do worker (`Dockerfile.worker`, baseada em `jrottenberg/ffmpeg:7-alpine`); localmente, a versão presente no ambiente de desenvolvimento.
- **Referência:** documentação oficial do FFmpeg (`ffmpeg.org/documentation.html`).
- **Decisão:** invocação direta via `child_process.spawn`, sem wrapper `fluent-ffmpeg` — ver TD-03.
