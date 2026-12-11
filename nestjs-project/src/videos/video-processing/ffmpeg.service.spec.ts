import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { readFile, unlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import { FfmpegService } from './ffmpeg.service';

const execFileAsync = promisify(execFile);

describe('FfmpegService', () => {
  const service = new FfmpegService();
  const videoPath = join(tmpdir(), 'streamtube-ffmpeg-test.mp4');
  const thumbnailPath = join(tmpdir(), 'streamtube-ffmpeg-test.jpg');

  beforeAll(async () => {
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=2:size=320x240:rate=10',
      '-c:v',
      'mpeg4',
      videoPath,
    ]);
  }, 60000);

  afterAll(async () => {
    await unlink(videoPath).catch(() => undefined);
    await unlink(thumbnailPath).catch(() => undefined);
  });

  it('probes duration, dimensions and codec of a real video', async () => {
    const probe = await service.probe(videoPath);
    expect(probe.durationSeconds).toBeCloseTo(2, 0);
    expect(probe.width).toBe(320);
    expect(probe.height).toBe(240);
    expect(probe.videoCodec).toBe('mpeg4');
    expect(probe.format).toContain('mp4');
  });

  it('generates a valid JPEG thumbnail', async () => {
    await service.generateThumbnail(videoPath, thumbnailPath, 1);
    expect(existsSync(thumbnailPath)).toBe(true);
    const bytes = await readFile(thumbnailPath);
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
    expect(bytes.length).toBeGreaterThan(100);
  });

  it('throws on a non-video file', async () => {
    const textPath = join(tmpdir(), 'streamtube-ffmpeg-test.txt');
    await writeFile(textPath, 'not a video');
    await expect(service.probe(textPath)).rejects.toThrow();
    await unlink(textPath).catch(() => undefined);
  });

  it('uses 10% of the duration as thumbnail seek, with a 1s floor', () => {
    expect(service.thumbnailSeekSeconds(100)).toBe(10);
    expect(service.thumbnailSeekSeconds(5)).toBe(1);
    expect(service.thumbnailSeekSeconds(null)).toBe(1);
  });
});
