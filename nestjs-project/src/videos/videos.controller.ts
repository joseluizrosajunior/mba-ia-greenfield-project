import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { CompleteUploadDto, UploadPartUrlsDto } from './dto/upload.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import type { VideoResponseDto } from './dto/video-response.dto';
import { StorageService } from './storage/storage.service';
import { VideosService } from './videos.service';

@ApiTags('videos')
@ApiBearerAuth('access-token')
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
  ) {}

  @Post('initiate')
  @ApiOperation({ summary: 'Initiate a video upload' })
  @ApiResponse({ status: 201, description: 'Upload initiated (draft created)' })
  @ApiResponse({
    status: 413,
    description: 'Video exceeds the maximum allowed size',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 415,
    description: 'Unsupported video type',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
  ): Promise<{
    id: string;
    slug: string;
    status: string;
    storageKey: string;
    uploadId: string;
  }> {
    return this.videosService.initiateUpload(user.sub, dto);
  }

  @Post(':id/upload-parts')
  @ApiOperation({ summary: 'Get presigned URLs for multipart upload parts' })
  @ApiResponse({ status: 200, description: 'Presigned part URLs' })
  async getUploadPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('id') videoId: string,
    @Body() dto: UploadPartUrlsDto,
  ): Promise<{ parts: { partNumber: number; url: string }[] }> {
    return this.videosService.getUploadPartUrls(
      user.sub,
      videoId,
      dto.partNumbers,
    );
  }

  @Post(':id/complete-upload')
  @ApiOperation({ summary: 'Complete a multipart upload and start processing' })
  @ApiResponse({
    status: 200,
    description: 'Upload completed, video processing',
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('id') videoId: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<VideoResponseDto> {
    return this.videosService.completeUpload(user.sub, videoId, dto);
  }

  @Post(':id/abort-upload')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Abort a multipart upload and delete the draft' })
  @ApiResponse({ status: 204, description: 'Upload aborted' })
  async abortUpload(
    @CurrentUser() user: JwtPayload,
    @Param('id') videoId: string,
  ): Promise<void> {
    return this.videosService.abortUpload(user.sub, videoId);
  }

  @Post(':id/retry')
  @ApiOperation({ summary: 'Retry processing of a video in error state' })
  @ApiResponse({ status: 200, description: 'Processing restarted' })
  @ApiResponse({
    status: 409,
    description: 'Video is not in error state',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async retryProcessing(
    @CurrentUser() user: JwtPayload,
    @Param('id') videoId: string,
  ): Promise<VideoResponseDto> {
    return this.videosService.retryProcessing(user.sub, videoId);
  }

  @Public()
  @Get(':slug')
  @ApiOperation({ summary: 'Get public metadata of a ready video' })
  @ApiResponse({ status: 200, description: 'Video metadata' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getBySlug(@Param('slug') slug: string): Promise<VideoResponseDto> {
    return this.videosService.getBySlug(slug);
  }

  @Public()
  @Get(':slug/stream')
  @ApiOperation({ summary: 'Stream a ready video (supports Range / 206)' })
  @ApiResponse({ status: 200, description: 'Full video stream' })
  @ApiResponse({ status: 206, description: 'Partial video stream' })
  async streamVideo(
    @Param('slug') slug: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const video = await this.videosService.findReadyBySlug(slug);
    if (!video.storage_key) {
      throw new VideoNotFoundException();
    }
    const range = req.headers.range;
    const result = await this.storageService.getObjectStream(
      video.storage_key,
      range,
    );
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', result.contentType ?? video.mime_type);
    if (result.contentLength !== undefined) {
      res.setHeader('Content-Length', String(result.contentLength));
    }
    if (range && result.contentRange) {
      res.setHeader('Content-Range', result.contentRange);
      res.status(HttpStatus.PARTIAL_CONTENT);
    } else {
      res.status(HttpStatus.OK);
    }
    result.stream.pipe(res);
  }

  @Get(':slug/download')
  @ApiOperation({ summary: 'Download a ready video (owner only)' })
  @ApiResponse({ status: 200, description: 'Video file download' })
  async downloadVideo(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
    @Res() res: Response,
  ): Promise<void> {
    const video = await this.videosService.findOwnedReadyBySlug(user.sub, slug);
    if (!video.storage_key) {
      throw new VideoNotFoundException();
    }
    const result = await this.storageService.getObjectStream(video.storage_key);
    res.setHeader('Content-Type', result.contentType ?? video.mime_type);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${video.original_filename}"`,
    );
    if (result.contentLength !== undefined) {
      res.setHeader('Content-Length', String(result.contentLength));
    }
    res.status(HttpStatus.OK);
    result.stream.pipe(res);
  }
}
