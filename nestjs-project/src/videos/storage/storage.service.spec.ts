import type { ConfigType } from '@nestjs/config';
import type { S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import storageConfig from '../../config/storage.config';
import { StorageService } from './storage.service';

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn(),
}));

const mockedGetSignedUrl = getSignedUrl as unknown as jest.Mock;

function makeConfig(): ConfigType<typeof storageConfig> {
  return {
    endpoint: 'minio',
    port: 9000,
    useSsl: false,
    region: 'us-east-1',
    accessKey: 'minioadmin',
    secretKey: 'minioadmin',
    bucket: 'streamtube-videos',
    forcePathStyle: true,
    presignedUrlExpirationSeconds: 3600,
  };
}

describe('StorageService', () => {
  let send: jest.Mock;
  let service: StorageService;

  beforeEach(() => {
    jest.clearAllMocks();
    send = jest.fn();
    const client = { send } as unknown as S3Client;
    service = new StorageService(makeConfig(), client);
  });

  describe('createMultipartUpload', () => {
    it('returns the UploadId from S3', async () => {
      send.mockResolvedValue({ UploadId: 'upload-123' });
      const uploadId = await service.createMultipartUpload(
        'videos/abc/original.mp4',
        'video/mp4',
      );
      expect(uploadId).toBe('upload-123');
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('throws when S3 does not return an UploadId', async () => {
      send.mockResolvedValue({});
      await expect(
        service.createMultipartUpload('videos/abc/original.mp4', 'video/mp4'),
      ).rejects.toThrow('Failed to create multipart upload');
    });
  });

  describe('presignedUploadPartUrl', () => {
    it('returns a presigned URL for the part', async () => {
      mockedGetSignedUrl.mockResolvedValue('https://minio/part-url');
      const url = await service.presignedUploadPartUrl(
        'videos/abc/original.mp4',
        'upload-123',
        2,
      );
      expect(url).toBe('https://minio/part-url');
      expect(mockedGetSignedUrl).toHaveBeenCalledTimes(1);
    });
  });

  describe('completeMultipartUpload', () => {
    it('sorts parts by partNumber before completing', async () => {
      send.mockResolvedValue({});
      await service.completeMultipartUpload('videos/abc/original.mp4', 'up', [
        { partNumber: 2, etag: 'etag-2' },
        { partNumber: 1, etag: 'etag-1' },
      ]);
      const calls = send.mock.calls as unknown as [
        [{ input: { MultipartUpload: { Parts: unknown[] } } }],
      ];
      const command = calls[0][0];
      expect(command.input.MultipartUpload.Parts).toEqual([
        { PartNumber: 1, ETag: 'etag-1' },
        { PartNumber: 2, ETag: 'etag-2' },
      ]);
    });
  });

  describe('getObjectStream', () => {
    it('passes the Range header through to S3', async () => {
      const fakeStream = { pipe: jest.fn() };
      send.mockResolvedValue({
        Body: fakeStream,
        ContentLength: 100,
        ContentRange: 'bytes 0-99/1000',
        ContentType: 'video/mp4',
      });
      const result = await service.getObjectStream(
        'videos/abc/original.mp4',
        'bytes=0-99',
      );
      expect(result.contentRange).toBe('bytes 0-99/1000');
      expect(result.contentLength).toBe(100);
      const calls = send.mock.calls as unknown as [
        [{ input: { Range?: string } }],
      ];
      const command = calls[0][0];
      expect(command.input.Range).toBe('bytes=0-99');
    });

    it('throws when S3 returns no Body', async () => {
      send.mockResolvedValue({});
      await expect(
        service.getObjectStream('videos/abc/original.mp4'),
      ).rejects.toThrow('Object not found in storage');
    });
  });
});
