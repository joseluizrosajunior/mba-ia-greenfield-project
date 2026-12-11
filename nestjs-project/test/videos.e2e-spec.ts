import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { MailService } from '../src/mail/mail.service';
import { cleanAllTables } from '../src/test/create-test-data-source';

/**
 * E2E — requires the full stack via Docker Compose
 * (PostgreSQL, Redis, MinIO, video-worker).
 * Run: docker compose exec nestjs-api npm run test:e2e
 *
 * The upload flow talks to MinIO directly from the test client using the
 * presigned URLs returned by the API, so the test needs network access to
 * the `minio` service (host `minio:9000` inside the Compose network).
 */
describe('Videos (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();
    dataSource = moduleFixture.get(DataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await dataSource.query('DELETE FROM "videos"');
    await cleanAllTables(dataSource);
  });

  async function registerConfirmAndLogin(
    email: string,
    password: string,
  ): Promise<{ access_token: string }> {
    const authService = app.get(AuthService);
    const mailServiceInstance = (
      authService as unknown as { mailService: MailService }
    ).mailService;
    let capturedToken = '';
    jest
      .spyOn(mailServiceInstance, 'sendConfirmationEmail')
      .mockImplementationOnce((_e: string, _n: string, t: string) => {
        capturedToken = t;
        return Promise.resolve();
      });
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password });
    await request(app.getHttpServer())
      .get('/auth/confirm-email')
      .query({ token: capturedToken });
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password });
    const body = res.body as { access_token: string };
    return { access_token: body.access_token };
  }

  describe('POST /videos/initiate', () => {
    it('returns 201 with uploadId and slug for a valid request', async () => {
      const { access_token } = await registerConfirmAndLogin(
        'uploader@example.com',
        'password123',
      );
      const res = await request(app.getHttpServer())
        .post('/videos/initiate')
        .set('Authorization', `Bearer ${access_token}`)
        .send({
          title: 'My video',
          originalFilename: 'my-video.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 1024,
        })
        .expect(201);

      const body = res.body as {
        slug: string;
        status: string;
        uploadId: string;
        storageKey: string;
      };
      expect(body.slug).toMatch(/^[A-Za-z0-9]{11}$/);
      expect(body.status).toBe('draft');
      expect(body.uploadId).toBeDefined();
      expect(body.storageKey).toContain('videos/');
    });

    it('returns 401 without a token', async () => {
      await request(app.getHttpServer())
        .post('/videos/initiate')
        .send({
          title: 'My video',
          originalFilename: 'my-video.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 1024,
        })
        .expect(401);
    });

    it('returns 415 for an unsupported mime type', async () => {
      const { access_token } = await registerConfirmAndLogin(
        'uploader2@example.com',
        'password123',
      );
      const res = await request(app.getHttpServer())
        .post('/videos/initiate')
        .set('Authorization', `Bearer ${access_token}`)
        .send({
          title: 'My video',
          originalFilename: 'movie.avi',
          mimeType: 'video/avi',
          sizeBytes: 1024,
        })
        .expect(415);
      expect((res.body as { error: string }).error).toBe(
        'UNSUPPORTED_VIDEO_TYPE',
      );
    });

    it('returns 413 for a video over 10 GB', async () => {
      const { access_token } = await registerConfirmAndLogin(
        'uploader3@example.com',
        'password123',
      );
      const res = await request(app.getHttpServer())
        .post('/videos/initiate')
        .set('Authorization', `Bearer ${access_token}`)
        .send({
          title: 'My video',
          originalFilename: 'big.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 10737418241,
        })
        .expect(413);
      expect((res.body as { error: string }).error).toBe('VIDEO_TOO_LARGE');
    });
  });

  describe('GET /videos/:slug/stream', () => {
    it('returns 404 for an unknown slug', async () => {
      await request(app.getHttpServer())
        .get('/videos/Ab3xK9mQ2zR/stream')
        .expect(404);
    });
  });

  describe('POST /videos/:id/retry', () => {
    it('returns 404 for an unknown video', async () => {
      const { access_token } = await registerConfirmAndLogin(
        'uploader4@example.com',
        'password123',
      );
      await request(app.getHttpServer())
        .post('/videos/00000000-0000-0000-0000-000000000000/retry')
        .set('Authorization', `Bearer ${access_token}`)
        .expect(404);
    });
  });
});
