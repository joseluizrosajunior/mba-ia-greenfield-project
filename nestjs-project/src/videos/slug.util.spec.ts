import {
  extensionForMimeType,
  generateSlug,
  storageKeyForVideo,
  thumbnailKeyForVideo,
} from './slug.util';

describe('slug.util', () => {
  describe('generateSlug', () => {
    it('generates an 11-character base62 slug', () => {
      const slug = generateSlug();
      expect(slug).toMatch(/^[A-Za-z0-9]{11}$/);
    });

    it('generates unique slugs across calls', () => {
      const slugs = new Set(Array.from({ length: 100 }, () => generateSlug()));
      expect(slugs.size).toBe(100);
    });
  });

  describe('storageKeyForVideo', () => {
    it('builds the key under videos/{id}/original.{ext}', () => {
      expect(storageKeyForVideo('abc-123', 'mp4')).toBe(
        'videos/abc-123/original.mp4',
      );
      expect(storageKeyForVideo('abc-123', '.webm')).toBe(
        'videos/abc-123/original.webm',
      );
    });
  });

  describe('thumbnailKeyForVideo', () => {
    it('builds the thumbnail key under videos/{id}/thumbnail.jpg', () => {
      expect(thumbnailKeyForVideo('abc-123')).toBe(
        'videos/abc-123/thumbnail.jpg',
      );
    });
  });

  describe('extensionForMimeType', () => {
    it('maps known mime types to extensions', () => {
      expect(extensionForMimeType('video/mp4')).toBe('mp4');
      expect(extensionForMimeType('video/webm')).toBe('webm');
      expect(extensionForMimeType('video/quicktime')).toBe('mov');
      expect(extensionForMimeType('video/unknown')).toBe('bin');
    });
  });
});
