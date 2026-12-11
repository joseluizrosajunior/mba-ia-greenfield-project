import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  redisHost: process.env.REDIS_HOST ?? 'redis',
  redisPort: parseInt(process.env.REDIS_PORT ?? '6379', 10),
  videoProcessingMaxAttempts: parseInt(
    process.env.VIDEO_PROCESSING_MAX_ATTEMPTS ?? '3',
    10,
  ),
}));
