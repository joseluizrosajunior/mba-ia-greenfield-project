import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import queueConfig from '../../config/queue.config';
import type { Video } from '../entities/video.entity';
import {
  VIDEO_PROCESSING_JOB_NAME,
  VIDEO_PROCESSING_QUEUE,
  type VideoProcessingJobPayload,
} from './video-processing.job';

@Injectable()
export class VideoQueueService {
  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<VideoProcessingJobPayload>,
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {}

  async enqueueProcessing(video: Video): Promise<void> {
    if (!video.storage_key) {
      throw new Error('Cannot enqueue processing: video has no storage key');
    }
    await this.queue.add(
      VIDEO_PROCESSING_JOB_NAME,
      {
        videoId: video.id,
        storageKey: video.storage_key,
        mimeType: video.mime_type,
      },
      {
        jobId: `video-${video.id}`,
        attempts: this.config.videoProcessingMaxAttempts,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { age: 604800 },
        removeOnFail: { age: 604800 },
      },
    );
  }
}
