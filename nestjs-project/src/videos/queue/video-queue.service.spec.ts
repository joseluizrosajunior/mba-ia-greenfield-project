import type { Queue } from 'bullmq';
import type { Video } from '../entities/video.entity';
import { VideoQueueService } from './video-queue.service';
import type { VideoProcessingJobPayload } from './video-processing.job';
import { VideoStatus } from '../video-status.enum';

describe('VideoQueueService', () => {
  it('enqueues processing with an idempotent jobId and retry options', async () => {
    const add = jest.fn().mockResolvedValue({});
    const queue = { add } as unknown as Queue<VideoProcessingJobPayload>;
    const config = { videoProcessingMaxAttempts: 3 };
    const service = new VideoQueueService(queue, config as never);
    const video = {
      id: 'video-id',
      storage_key: 'videos/x/original.mp4',
      mime_type: 'video/mp4',
      status: VideoStatus.PROCESSING,
    } as unknown as Video;

    await service.enqueueProcessing(video);

    expect(add).toHaveBeenCalledTimes(1);
    const [name, payload, options] = add.mock.calls[0] as [
      string,
      VideoProcessingJobPayload,
      { jobId: string; attempts: number },
    ];
    expect(name).toBe('video.processing');
    expect(payload).toEqual({
      videoId: 'video-id',
      storageKey: 'videos/x/original.mp4',
      mimeType: 'video/mp4',
    });
    expect(options.jobId).toBe('video-video-id');
    expect(options.attempts).toBe(3);
  });

  it('refuses to enqueue a video without a storage key', async () => {
    const add = jest.fn();
    const queue = { add } as unknown as Queue<VideoProcessingJobPayload>;
    const service = new VideoQueueService(queue, {
      videoProcessingMaxAttempts: 3,
    } as never);
    const video = { id: 'video-id', storage_key: null } as unknown as Video;

    await expect(service.enqueueProcessing(video)).rejects.toThrow(
      'no storage key',
    );
    expect(add).not.toHaveBeenCalled();
  });
});
