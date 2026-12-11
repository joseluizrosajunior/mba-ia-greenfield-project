import { Readable } from 'stream';
import { writeFile } from 'fs/promises';
import type { Job } from 'bullmq';
import type { Video } from './entities/video.entity';
import type { VideoProcessingJobPayload } from './queue/video-processing.job';
import type { FfmpegService } from './video-processing/ffmpeg.service';
import type { StorageService } from './storage/storage.service';
import type { VideosService } from './videos.service';
import { VideoProcessingProcessor } from './video-processing.processor';

function makeJob(): Job<VideoProcessingJobPayload> {
  return {
    data: {
      videoId: 'video-id',
      storageKey: 'videos/video-id/original.mp4',
      mimeType: 'video/mp4',
    },
  } as unknown as Job<VideoProcessingJobPayload>;
}

function makeVideo(): Video {
  return { id: 'video-id' } as unknown as Video;
}

describe('VideoProcessingProcessor', () => {
  let videosService: {
    findById: jest.Mock;
    markReady: jest.Mock;
    markError: jest.Mock;
    thumbnailKey: jest.Mock;
  };
  let storageService: {
    getObjectStream: jest.Mock;
    putObject: jest.Mock;
  };
  let ffmpegService: {
    probe: jest.Mock;
    generateThumbnail: jest.Mock;
    thumbnailSeekSeconds: jest.Mock;
  };
  let processor: VideoProcessingProcessor;

  beforeEach(() => {
    videosService = {
      findById: jest.fn(),
      markReady: jest.fn(),
      markError: jest.fn(),
      thumbnailKey: jest.fn().mockReturnValue('videos/video-id/thumbnail.jpg'),
    };
    storageService = {
      getObjectStream: jest.fn(),
      putObject: jest.fn(),
    };
    ffmpegService = {
      probe: jest.fn(),
      generateThumbnail: jest.fn(),
      thumbnailSeekSeconds: jest.fn().mockReturnValue(1),
    };
    processor = new VideoProcessingProcessor(
      videosService as unknown as VideosService,
      storageService as unknown as StorageService,
      ffmpegService as unknown as FfmpegService,
    );
  });

  it('marks the video ready with metadata and thumbnail on success', async () => {
    videosService.findById.mockResolvedValue(makeVideo());
    storageService.getObjectStream.mockResolvedValue({
      stream: Readable.from([Buffer.from('fake-video-bytes')]),
    });
    ffmpegService.probe.mockResolvedValue({
      durationSeconds: 120,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      format: 'mp4',
    });
    ffmpegService.generateThumbnail.mockImplementation(
      async (_input: string, output: string) => {
        await writeFile(output, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
      },
    );
    storageService.putObject.mockResolvedValue(undefined);
    videosService.markReady.mockResolvedValue(makeVideo());

    const result = await processor.process(makeJob());

    expect(result).toEqual({ videoId: 'video-id', status: 'ready' });
    expect(videosService.markReady).toHaveBeenCalledWith('video-id', {
      durationSeconds: 120,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      format: 'mp4',
    });
    expect(storageService.putObject).toHaveBeenCalledWith(
      'videos/video-id/thumbnail.jpg',
      expect.any(Buffer),
      'image/jpeg',
    );
    expect(videosService.markError).not.toHaveBeenCalled();
  });

  it('marks the video error and rethrows when probing fails', async () => {
    videosService.findById.mockResolvedValue(makeVideo());
    storageService.getObjectStream.mockResolvedValue({
      stream: Readable.from([Buffer.from('corrupt')]),
    });
    ffmpegService.probe.mockRejectedValue(new Error('Invalid data found'));

    await expect(processor.process(makeJob())).rejects.toThrow(
      'Invalid data found',
    );
    expect(videosService.markError).toHaveBeenCalledWith(
      'video-id',
      'Invalid data found',
    );
    expect(videosService.markReady).not.toHaveBeenCalled();
  });

  it('throws when the video does not exist', async () => {
    videosService.findById.mockResolvedValue(null);
    await expect(processor.process(makeJob())).rejects.toThrow(
      'Video not found: video-id',
    );
  });
});
