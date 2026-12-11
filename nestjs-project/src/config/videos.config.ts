import { registerAs } from '@nestjs/config';

const DEFAULT_ALLOWED_MIME_TYPES = 'video/mp4,video/webm,video/quicktime';

export default registerAs('videos', () => ({
  maxSizeBytes: parseInt(process.env.VIDEO_MAX_SIZE_BYTES ?? '10737418240', 10),
  uploadPartSizeBytes: parseInt(
    process.env.VIDEO_UPLOAD_PART_SIZE_BYTES ?? '67108864',
    10,
  ),
  allowedMimeTypes: (
    process.env.VIDEO_ALLOWED_MIME_TYPES ?? DEFAULT_ALLOWED_MIME_TYPES
  )
    .split(',')
    .map((mimeType) => mimeType.trim())
    .filter((mimeType) => mimeType.length > 0),
}));
