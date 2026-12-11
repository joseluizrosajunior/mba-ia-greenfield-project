import { QueryFailedError } from 'typeorm';
import type { Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import {
  InvalidVideoStateException,
  UnsupportedVideoTypeException,
  VideoNotFoundException,
  VideoNotOwnedException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import type { InitiateUploadDto } from './dto/initiate-upload.dto';
import { Video } from './entities/video.entity';
import { VideoQueueService } from './queue/video-queue.service';
import { StorageService } from './storage/storage.service';
import { VideosService } from './videos.service';
import { VideoStatus } from './video-status.enum';

function makeChannel(): Channel {
  const channel = new Channel();
  channel.id = 'channel-id';
  channel.user_id = 'user-id';
  channel.name = 'test';
  channel.nickname = 'test';
  channel.description = null;
  channel.created_at = new Date();
  channel.updated_at = new Date();
  return channel;
}

function makeVideo(overrides: Partial<Video> = {}): Video {
  const video = new Video();
  video.id = 'video-id';
  video.channel_id = 'channel-id';
  video.title = 'Test video';
  video.description = null;
  video.slug = 'Ab3xK9mQ2zR';
  video.status = VideoStatus.DRAFT;
  video.original_filename = 'test.mp4';
  video.mime_type = 'video/mp4';
  video.size_bytes = '1024';
  video.duration_seconds = null;
  video.width = null;
  video.height = null;
  video.video_codec = null;
  video.format = null;
  video.storage_key = 'videos/video-id/original.mp4';
  video.thumbnail_storage_key = null;
  video.upload_id = 'upload-123';
  video.error_message = null;
  video.created_at = new Date();
  video.updated_at = new Date();
  Object.assign(video, overrides);
  return video;
}

function makeUniqueError(): QueryFailedError {
  const err = new QueryFailedError('INSERT', [], new Error()) as unknown as {
    code: string;
    detail: string;
  };
  err.code = '23505';
  err.detail = 'Key (slug)=(Ab3xK9mQ2zR) already exists.';
  return err as unknown as QueryFailedError;
}

const baseDto: InitiateUploadDto = {
  title: 'Test video',
  originalFilename: 'test.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 1024,
};

describe('VideosService', () => {
  let videoRepository: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    delete: jest.Mock;
  };
  let channelRepository: { findOne: jest.Mock };
  let storageService: {
    createMultipartUpload: jest.Mock;
    presignedUploadPartUrl: jest.Mock;
    completeMultipartUpload: jest.Mock;
    abortMultipartUpload: jest.Mock;
    getObjectStream: jest.Mock;
    putObject: jest.Mock;
  };
  let queueService: { enqueueProcessing: jest.Mock };
  let service: VideosService;

  beforeEach(() => {
    videoRepository = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      delete: jest.fn(),
    };
    channelRepository = { findOne: jest.fn() };
    storageService = {
      createMultipartUpload: jest.fn(),
      presignedUploadPartUrl: jest.fn(),
      completeMultipartUpload: jest.fn(),
      abortMultipartUpload: jest.fn(),
      getObjectStream: jest.fn(),
      putObject: jest.fn(),
    };
    queueService = { enqueueProcessing: jest.fn() };
    const config = {
      maxSizeBytes: 10737418240,
      uploadPartSizeBytes: 67108864,
      allowedMimeTypes: ['video/mp4', 'video/webm', 'video/quicktime'],
    };
    service = new VideosService(
      videoRepository as unknown as Repository<Video>,
      channelRepository as unknown as Repository<Channel>,
      storageService as unknown as StorageService,
      queueService as unknown as VideoQueueService,
      config as never,
    );
  });

  describe('initiateUpload', () => {
    it('creates a draft video and starts a multipart upload', async () => {
      channelRepository.findOne.mockResolvedValue(makeChannel());
      storageService.createMultipartUpload.mockResolvedValue('upload-123');
      const video = makeVideo();
      videoRepository.create.mockReturnValue(video);
      videoRepository.save.mockResolvedValue(video);

      const result = await service.initiateUpload('user-id', baseDto);

      expect(result.status).toBe(VideoStatus.DRAFT);
      expect(result.uploadId).toBe('upload-123');
      expect(result.storageKey).toBe('videos/video-id/original.mp4');
      expect(storageService.createMultipartUpload).toHaveBeenCalledWith(
        expect.stringContaining('videos/'),
        'video/mp4',
      );
    });

    it('rejects unsupported mime types with 415', async () => {
      await expect(
        service.initiateUpload('user-id', {
          ...baseDto,
          mimeType: 'video/avi',
        }),
      ).rejects.toBeInstanceOf(UnsupportedVideoTypeException);
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('rejects videos over 10 GB with 413', async () => {
      await expect(
        service.initiateUpload('user-id', {
          ...baseDto,
          sizeBytes: 10737418241,
        }),
      ).rejects.toBeInstanceOf(VideoTooLargeException);
    });

    it('retries the slug on unique constraint collision', async () => {
      channelRepository.findOne.mockResolvedValue(makeChannel());
      storageService.createMultipartUpload.mockResolvedValue('upload-123');
      const video = makeVideo();
      videoRepository.create.mockReturnValue(video);
      videoRepository.save
        .mockRejectedValueOnce(makeUniqueError())
        .mockResolvedValueOnce(video);

      const result = await service.initiateUpload('user-id', baseDto);

      expect(result.id).toBe('video-id');
      expect(videoRepository.save).toHaveBeenCalledTimes(2);
    });

    it('aborts the multipart upload when the save fails for another reason', async () => {
      channelRepository.findOne.mockResolvedValue(makeChannel());
      storageService.createMultipartUpload.mockResolvedValue('upload-123');
      videoRepository.create.mockReturnValue(makeVideo());
      videoRepository.save.mockRejectedValue(new Error('db down'));

      await expect(service.initiateUpload('user-id', baseDto)).rejects.toThrow(
        'db down',
      );
      expect(storageService.abortMultipartUpload).toHaveBeenCalled();
    });
  });

  describe('completeUpload', () => {
    it('completes the multipart, marks processing and enqueues the job', async () => {
      const video = makeVideo({ status: VideoStatus.UPLOADING });
      channelRepository.findOne.mockResolvedValue(makeChannel());
      videoRepository.findOne.mockResolvedValue(video);
      videoRepository.save.mockImplementation((v: Video) => Promise.resolve(v));
      storageService.completeMultipartUpload.mockResolvedValue(undefined);

      const result = await service.completeUpload('user-id', 'video-id', {
        parts: [{ partNumber: 1, etag: 'etag-1' }],
      });

      expect(result.status).toBe(VideoStatus.PROCESSING);
      expect(queueService.enqueueProcessing).toHaveBeenCalledTimes(1);
    });

    it('rejects completing a video that is already ready', async () => {
      const video = makeVideo({ status: VideoStatus.READY });
      channelRepository.findOne.mockResolvedValue(makeChannel());
      videoRepository.findOne.mockResolvedValue(video);

      await expect(
        service.completeUpload('user-id', 'video-id', {
          parts: [{ partNumber: 1, etag: 'etag-1' }],
        }),
      ).rejects.toBeInstanceOf(InvalidVideoStateException);
    });

    it('rejects operations on videos of another channel', async () => {
      const video = makeVideo({ channel_id: 'other-channel' });
      channelRepository.findOne.mockResolvedValue(makeChannel());
      videoRepository.findOne.mockResolvedValue(video);

      await expect(
        service.completeUpload('user-id', 'video-id', {
          parts: [{ partNumber: 1, etag: 'etag-1' }],
        }),
      ).rejects.toBeInstanceOf(VideoNotOwnedException);
    });
  });

  describe('retryProcessing', () => {
    it('re-enqueues a video in error state', async () => {
      const video = makeVideo({ status: VideoStatus.ERROR });
      channelRepository.findOne.mockResolvedValue(makeChannel());
      videoRepository.findOne.mockResolvedValue(video);
      videoRepository.save.mockImplementation((v: Video) => Promise.resolve(v));

      const result = await service.retryProcessing('user-id', 'video-id');

      expect(result.status).toBe(VideoStatus.PROCESSING);
      expect(queueService.enqueueProcessing).toHaveBeenCalledTimes(1);
    });

    it('rejects retrying a video that is ready', async () => {
      const video = makeVideo({ status: VideoStatus.READY });
      channelRepository.findOne.mockResolvedValue(makeChannel());
      videoRepository.findOne.mockResolvedValue(video);

      await expect(
        service.retryProcessing('user-id', 'video-id'),
      ).rejects.toBeInstanceOf(InvalidVideoStateException);
    });
  });

  describe('getBySlug', () => {
    it('returns metadata only for ready videos', async () => {
      videoRepository.findOne.mockResolvedValue(
        makeVideo({ status: VideoStatus.READY }),
      );
      const result = await service.getBySlug('Ab3xK9mQ2zR');
      expect(result.slug).toBe('Ab3xK9mQ2zR');
      expect(result.status).toBe(VideoStatus.READY);
    });

    it('returns 404 for draft videos', async () => {
      videoRepository.findOne.mockResolvedValue(
        makeVideo({ status: VideoStatus.DRAFT }),
      );
      await expect(service.getBySlug('Ab3xK9mQ2zR')).rejects.toBeInstanceOf(
        VideoNotFoundException,
      );
    });
  });
});
