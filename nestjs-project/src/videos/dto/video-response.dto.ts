import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../video-status.enum';

export class VideoResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id: string;

  @ApiProperty({ example: 'Ab3xK9mQ2zR' })
  slug: string;

  @ApiProperty({ example: 'Meu primeiro vídeo' })
  title: string;

  @ApiProperty({ example: null, nullable: true })
  description: string | null;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.READY })
  status: VideoStatus;

  @ApiProperty({ example: 125.5, nullable: true })
  durationSeconds: number | null;

  @ApiProperty({ example: 1920, nullable: true })
  width: number | null;

  @ApiProperty({ example: 1080, nullable: true })
  height: number | null;
}
