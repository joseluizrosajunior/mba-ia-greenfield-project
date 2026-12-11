import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import queueConfig from '../../config/queue.config';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.job';
import { VideoQueueService } from './video-queue.service';

@Module({
  imports: [
    ConfigModule.forFeature(queueConfig),
    BullModule.registerQueueAsync({
      name: VIDEO_PROCESSING_QUEUE,
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        connection: { host: config.redisHost, port: config.redisPort },
      }),
    }),
  ],
  providers: [VideoQueueService],
  exports: [VideoQueueService, BullModule],
})
export class VideoQueueModule {}
