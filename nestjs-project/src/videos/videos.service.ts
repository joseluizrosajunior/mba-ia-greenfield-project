import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import {
  InvalidVideoStateException,
  UnsupportedVideoTypeException,
  VideoNotFoundException,
  VideoNotOwnedException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import videosConfig from '../config/videos.config';
import type { CompleteUploadDto } from './dto/upload.dto';
import type { InitiateUploadDto } from './dto/initiate-upload.dto';
import type { VideoResponseDto } from './dto/video-response.dto';
import { Video } from './entities/video.entity';
import { VideoQueueService } from './queue/video-queue.service';
import {
  extensionForMimeType,
  generateSlug,
  storageKeyForVideo,
  thumbnailKeyForVideo,
} from './slug.util';
import { StorageService } from './storage/storage.service';
import { VideoStatus } from './video-status.enum';

const PG_UNIQUE_VIOLATION = '23505';
const SLUG_COLUMN = 'slug';
const MAX_SLUG_RETRIES = 5;

export interface VideoMetadata {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  format: string | null;
}

function isPgUniqueViolationOnColumn(err: unknown, column: string): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const e = err as unknown as { code?: unknown; detail?: unknown };
  return (
    e.code === PG_UNIQUE_VIOLATION &&
    typeof e.detail === 'string' &&
    e.detail.includes(column)
  );
}

function toResponse(video: Video): VideoResponseDto {
  return {
    id: video.id,
    slug: video.slug,
    title: video.title,
    description: video.description,
    status: video.status,
    durationSeconds: video.duration_seconds,
    width: video.width,
    height: video.height,
  };
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    @InjectRepository(Channel)
    private readonly channelRepository: Repository<Channel>,
    private readonly storageService: StorageService,
    private readonly videoQueueService: VideoQueueService,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  async initiateUpload(
    userId: string,
    dto: InitiateUploadDto,
  ): Promise<{
    id: string;
    slug: string;
    status: VideoStatus;
    storageKey: string;
    uploadId: string;
  }> {
    if (!this.config.allowedMimeTypes.includes(dto.mimeType)) {
      throw new UnsupportedVideoTypeException();
    }
    if (dto.sizeBytes > this.config.maxSizeBytes) {
      throw new VideoTooLargeException();
    }
    const channel = await this.findChannelOfUser(userId);
    const videoId = randomUUID();
    const storageKey = storageKeyForVideo(
      videoId,
      extensionForMimeType(dto.mimeType),
    );
    const uploadId = await this.storageService.createMultipartUpload(
      storageKey,
      dto.mimeType,
    );
    try {
      const video = await this.saveWithUniqueSlug(
        videoId,
        channel.id,
        dto,
        storageKey,
        uploadId,
      );
      return {
        id: video.id,
        slug: video.slug,
        status: video.status,
        storageKey: video.storage_key as string,
        uploadId: video.upload_id as string,
      };
    } catch (err) {
      try {
        await this.storageService.abortMultipartUpload(storageKey, uploadId);
      } catch {
        // Best effort: the orphaned multipart upload expires server-side.
      }
      throw err;
    }
  }

  async getUploadPartUrls(
    userId: string,
    videoId: string,
    partNumbers: number[],
  ): Promise<{ parts: { partNumber: number; url: string }[] }> {
    const video = await this.findOwnedVideo(userId, videoId);
    if (
      video.status !== VideoStatus.DRAFT &&
      video.status !== VideoStatus.UPLOADING
    ) {
      throw new InvalidVideoStateException(
        `Video in status ${video.status} cannot receive upload parts`,
      );
    }
    if (!video.upload_id || !video.storage_key) {
      throw new InvalidVideoStateException(
        'Video has no multipart upload in progress',
      );
    }
    if (video.status === VideoStatus.DRAFT) {
      video.status = VideoStatus.UPLOADING;
      await this.videoRepository.save(video);
    }
    const parts: { partNumber: number; url: string }[] = [];
    for (const partNumber of partNumbers) {
      const url = await this.storageService.presignedUploadPartUrl(
        video.storage_key,
        video.upload_id,
        partNumber,
      );
      parts.push({ partNumber, url });
    }
    return { parts };
  }

  async completeUpload(
    userId: string,
    videoId: string,
    dto: CompleteUploadDto,
  ): Promise<VideoResponseDto> {
    const video = await this.findOwnedVideo(userId, videoId);
    if (
      video.status !== VideoStatus.DRAFT &&
      video.status !== VideoStatus.UPLOADING
    ) {
      throw new InvalidVideoStateException(
        `Video in status ${video.status} cannot be completed`,
      );
    }
    if (!video.upload_id || !video.storage_key) {
      throw new InvalidVideoStateException(
        'Video has no multipart upload in progress',
      );
    }
    await this.storageService.completeMultipartUpload(
      video.storage_key,
      video.upload_id,
      dto.parts,
    );
    video.status = VideoStatus.PROCESSING;
    video.upload_id = null;
    const saved = await this.videoRepository.save(video);
    await this.videoQueueService.enqueueProcessing(saved);
    return toResponse(saved);
  }

  async abortUpload(userId: string, videoId: string): Promise<void> {
    const video = await this.findOwnedVideo(userId, videoId);
    if (
      video.status !== VideoStatus.DRAFT &&
      video.status !== VideoStatus.UPLOADING
    ) {
      throw new InvalidVideoStateException(
        `Video in status ${video.status} cannot be aborted`,
      );
    }
    if (video.upload_id && video.storage_key) {
      try {
        await this.storageService.abortMultipartUpload(
          video.storage_key,
          video.upload_id,
        );
      } catch {
        // Best effort: the orphaned multipart upload expires server-side.
      }
    }
    await this.videoRepository.delete(video.id);
  }

  async getBySlug(slug: string): Promise<VideoResponseDto> {
    const video = await this.videoRepository.findOne({ where: { slug } });
    if (!video || video.status !== VideoStatus.READY) {
      throw new VideoNotFoundException();
    }
    return toResponse(video);
  }

  async findReadyBySlug(slug: string): Promise<Video> {
    const video = await this.videoRepository.findOne({ where: { slug } });
    if (!video || video.status !== VideoStatus.READY) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  async findOwnedReadyBySlug(userId: string, slug: string): Promise<Video> {
    const video = await this.findReadyBySlug(slug);
    const channel = await this.findChannelOfUser(userId);
    if (video.channel_id !== channel.id) {
      throw new VideoNotOwnedException();
    }
    return video;
  }

  async retryProcessing(
    userId: string,
    videoId: string,
  ): Promise<VideoResponseDto> {
    const video = await this.findOwnedVideo(userId, videoId);
    if (video.status !== VideoStatus.ERROR) {
      throw new InvalidVideoStateException(
        `Only videos in error state can be retried (current: ${video.status})`,
      );
    }
    video.status = VideoStatus.PROCESSING;
    video.error_message = null;
    const saved = await this.videoRepository.save(video);
    await this.videoQueueService.enqueueProcessing(saved);
    return toResponse(saved);
  }

  async findById(videoId: string): Promise<Video | null> {
    return this.videoRepository.findOne({ where: { id: videoId } });
  }

  async markReady(
    videoId: string,
    metadata: VideoMetadata,
  ): Promise<Video | null> {
    const video = await this.findById(videoId);
    if (!video) return null;
    video.status = VideoStatus.READY;
    video.duration_seconds = metadata.durationSeconds;
    video.width = metadata.width;
    video.height = metadata.height;
    video.video_codec = metadata.videoCodec;
    video.format = metadata.format;
    video.thumbnail_storage_key = thumbnailKeyForVideo(video.id);
    video.error_message = null;
    return this.videoRepository.save(video);
  }

  async markError(videoId: string, message: string): Promise<Video | null> {
    const video = await this.findById(videoId);
    if (!video) return null;
    video.status = VideoStatus.ERROR;
    video.error_message = message.slice(0, 1000);
    return this.videoRepository.save(video);
  }

  thumbnailKey(videoId: string): string {
    return thumbnailKeyForVideo(videoId);
  }

  private async findChannelOfUser(userId: string): Promise<Channel> {
    const channel = await this.channelRepository.findOne({
      where: { user_id: userId },
    });
    if (!channel) {
      throw new VideoNotFoundException();
    }
    return channel;
  }

  private async findOwnedVideo(
    userId: string,
    videoId: string,
  ): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { id: videoId },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    const channel = await this.findChannelOfUser(userId);
    if (video.channel_id !== channel.id) {
      throw new VideoNotOwnedException();
    }
    return video;
  }

  private async saveWithUniqueSlug(
    videoId: string,
    channelId: string,
    dto: InitiateUploadDto,
    storageKey: string,
    uploadId: string,
  ): Promise<Video> {
    for (let attempt = 0; attempt < MAX_SLUG_RETRIES; attempt++) {
      const video = this.videoRepository.create({
        id: videoId,
        channel_id: channelId,
        title: dto.title,
        description: dto.description ?? null,
        slug: generateSlug(),
        status: VideoStatus.DRAFT,
        original_filename: dto.originalFilename,
        mime_type: dto.mimeType,
        size_bytes: String(dto.sizeBytes),
        duration_seconds: null,
        width: null,
        height: null,
        video_codec: null,
        format: null,
        storage_key: storageKey,
        thumbnail_storage_key: null,
        upload_id: uploadId,
        error_message: null,
      });
      try {
        return await this.videoRepository.save(video);
      } catch (err) {
        if (isPgUniqueViolationOnColumn(err, SLUG_COLUMN)) {
          continue;
        }
        throw err;
      }
    }
    throw new Error('Slug conflict could not be resolved after max retries');
  }
}
