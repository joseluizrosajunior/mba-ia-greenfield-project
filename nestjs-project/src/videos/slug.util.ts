import { randomBytes } from 'crypto';

const SLUG_LENGTH = 11;
const BASE62_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function generateSlug(): string {
  const bytes = randomBytes(SLUG_LENGTH);
  let slug = '';
  for (const byte of bytes) {
    slug += BASE62_ALPHABET[byte % BASE62_ALPHABET.length];
  }
  return slug;
}

export function storageKeyForVideo(videoId: string, extension: string): string {
  const ext = extension.startsWith('.') ? extension.slice(1) : extension;
  return `videos/${videoId}/original.${ext}`;
}

export function thumbnailKeyForVideo(videoId: string): string {
  return `videos/${videoId}/thumbnail.jpg`;
}

export function extensionForMimeType(mimeType: string): string {
  switch (mimeType) {
    case 'video/mp4':
      return 'mp4';
    case 'video/webm':
      return 'webm';
    case 'video/quicktime':
      return 'mov';
    default:
      return 'bin';
  }
}
