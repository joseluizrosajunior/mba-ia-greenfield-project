import type { Response } from 'express';
import { Readable, Writable } from 'stream';
import { StorageService } from './storage/storage.service';
import { VideosController } from './videos.controller';
import type { VideosService } from './videos.service';
import { VideoStatus } from './video-status.enum';

function makeResponse(): Response & {
  status: jest.Mock;
  setHeader: jest.Mock;
} {
  const res = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  }) as unknown as Response & { status: jest.Mock; setHeader: jest.Mock };
  res.status = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn().mockReturnValue(res);
  return res;
}

describe('VideosController', () => {
  let videosService: {
    initiateUpload: jest.Mock;
    getUploadPartUrls: jest.Mock;
    completeUpload: jest.Mock;
    abortUpload: jest.Mock;
    retryProcessing: jest.Mock;
    getBySlug: jest.Mock;
    findReadyBySlug: jest.Mock;
    findOwnedReadyBySlug: jest.Mock;
  };
  let storageService: { getObjectStream: jest.Mock };
  let controller: VideosController;

  beforeEach(() => {
    videosService = {
      initiateUpload: jest.fn(),
      getUploadPartUrls: jest.fn(),
      completeUpload: jest.fn(),
      abortUpload: jest.fn(),
      retryProcessing: jest.fn(),
      getBySlug: jest.fn(),
      findReadyBySlug: jest.fn(),
      findOwnedReadyBySlug: jest.fn(),
    };
    storageService = { getObjectStream: jest.fn() };
    controller = new VideosController(
      videosService as unknown as VideosService,
      storageService as unknown as StorageService,
    );
  });

  it('delegates initiate to the service with the user id', async () => {
    videosService.initiateUpload.mockResolvedValue({ id: 'video-id' });
    const result = await controller.initiateUpload(
      { sub: 'user-id', email: 'a@b.com' },
      {
        title: 'T',
        originalFilename: 't.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 10,
      },
    );
    expect(videosService.initiateUpload).toHaveBeenCalledWith('user-id', {
      title: 'T',
      originalFilename: 't.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 10,
    });
    expect(result).toEqual({ id: 'video-id' });
  });

  it('delegates complete and retry to the service', async () => {
    videosService.completeUpload.mockResolvedValue({
      status: VideoStatus.PROCESSING,
    });
    await controller.completeUpload(
      { sub: 'user-id', email: 'a@b.com' },
      'video-id',
      { parts: [{ partNumber: 1, etag: 'e1' }] },
    );
    expect(videosService.completeUpload).toHaveBeenCalledWith(
      'user-id',
      'video-id',
      {
        parts: [{ partNumber: 1, etag: 'e1' }],
      },
    );

    videosService.retryProcessing.mockResolvedValue({
      status: VideoStatus.PROCESSING,
    });
    await controller.retryProcessing(
      { sub: 'user-id', email: 'a@b.com' },
      'video-id',
    );
    expect(videosService.retryProcessing).toHaveBeenCalledWith(
      'user-id',
      'video-id',
    );
  });

  it('streams with 206 when a Range header is present', async () => {
    const video = {
      id: 'video-id',
      storage_key: 'videos/video-id/original.mp4',
      mime_type: 'video/mp4',
    };
    videosService.findReadyBySlug.mockResolvedValue(video);
    const stream = new Readable({ read() {} });
    stream.push(Buffer.from('0123456789'));
    stream.push(null);
    const pipeSpy = jest.spyOn(stream, 'pipe');
    storageService.getObjectStream.mockResolvedValue({
      stream,
      contentLength: 10,
      contentRange: 'bytes 0-9/100',
      contentType: 'video/mp4',
    });
    const res = makeResponse();
    const req = { headers: { range: 'bytes=0-9' } } as unknown as Parameters<
      typeof controller.streamVideo
    >[1];

    await controller.streamVideo('Ab3xK9mQ2zR', req, res);

    expect(storageService.getObjectStream).toHaveBeenCalledWith(
      'videos/video-id/original.mp4',
      'bytes=0-9',
    );
    expect(res.status).toHaveBeenCalledWith(206);
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Range',
      'bytes 0-9/100',
    );
    expect(pipeSpy).toHaveBeenCalledWith(res);
  });
});
