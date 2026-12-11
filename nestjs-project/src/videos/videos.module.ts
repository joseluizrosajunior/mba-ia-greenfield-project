import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import videosConfig from '../config/videos.config';
import { Video } from './entities/video.entity';
import { VideoQueueModule } from './queue/video-queue.module';
import { StorageModule } from './storage/storage.module';
import { FfmpegService } from './video-processing/ffmpeg.service';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [
    ConfigModule.forFeature(videosConfig),
    TypeOrmModule.forFeature([Video, Channel]),
    StorageModule,
    VideoQueueModule,
  ],
  controllers: [VideosController],
  providers: [VideosService, FfmpegService],
  exports: [VideosService, FfmpegService, StorageModule, VideoQueueModule],
})
export class VideosModule {}
