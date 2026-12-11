import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  endpoint: process.env.STORAGE_ENDPOINT ?? 'minio',
  port: parseInt(process.env.STORAGE_PORT ?? '9000', 10),
  useSsl: process.env.STORAGE_USE_SSL === 'true',
  region: process.env.STORAGE_REGION ?? 'us-east-1',
  accessKey: process.env.STORAGE_ACCESS_KEY ?? 'minioadmin',
  secretKey: process.env.STORAGE_SECRET_KEY ?? 'minioadmin',
  bucket: process.env.STORAGE_BUCKET ?? 'streamtube-videos',
  forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== 'false',
  presignedUrlExpirationSeconds: parseInt(
    process.env.STORAGE_PRESIGNED_URL_EXPIRATION_SECONDS ?? '3600',
    10,
  ),
}));
