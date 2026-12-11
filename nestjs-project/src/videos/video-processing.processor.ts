import { createWriteStream } from 'fs';
import { readFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Injectable, Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { pipeline } from 'stream/promises';
import { StorageService } from './storage/storage.service';
import { VideosService } from './videos.service';
import {
  VIDEO_PROCESSING_QUEUE,
  type VideoProcessingJobPayload,
} from './queue/video-processing.job';
import { FfmpegService } from './video-processing/ffmpeg.service';

@Processor(VIDEO_PROCESSING_QUEUE)
@Injectable()
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
    private readonly ffmpegService: FfmpegService,
  ) {
    super();
  }

  async process(
    job: Job<VideoProcessingJobPayload>,
  ): Promise<{ videoId: string; status: string }> {
    const { videoId, storageKey } = job.data;
    const video = await this.videosService.findById(videoId);
    if (!video) {
      throw new Error(`Video not found: ${videoId}`);
    }
    const tmpVideoPath = join(tmpdir(), `streamtube-${videoId}.bin`);
    const tmpThumbnailPath = join(tmpdir(), `streamtube-${videoId}.jpg`);
    try {
      const { stream } = await this.storageService.getObjectStream(storageKey);
      await pipeline(stream, createWriteStream(tmpVideoPath));
      const probe = await this.ffmpegService.probe(tmpVideoPath);
      await this.ffmpegService.generateThumbnail(
        tmpVideoPath,
        tmpThumbnailPath,
        this.ffmpegService.thumbnailSeekSeconds(probe.durationSeconds),
      );
      const thumbnail = await readFile(tmpThumbnailPath);
      await this.storageService.putObject(
        this.videosService.thumbnailKey(videoId),
        thumbnail,
        'image/jpeg',
      );
      await this.videosService.markReady(videoId, probe);
      this.logger.log(`Video ${videoId} processed successfully`);
      return { videoId, status: 'ready' };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unknown processing error';
      this.logger.error(`Video ${videoId} processing failed: ${message}`);
      await this.videosService.markError(videoId, message);
      throw err;
    } finally {
      await unlink(tmpVideoPath).catch(() => undefined);
      await unlink(tmpThumbnailPath).catch(() => undefined);
    }
  }
}
