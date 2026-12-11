import { spawn } from 'child_process';
import { Injectable } from '@nestjs/common';

export interface VideoProbeResult {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  format: string | null;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; format_name?: string };
}

const PROCESS_TIMEOUT_MS = 10 * 60 * 1000;

function runCommand(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { timeout: timeoutMs });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      reject(new Error(`${command} failed to start: ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(
          new Error(
            `${command} exited with code ${code}: ${stderr.slice(-500)}`,
          ),
        );
      }
    });
  });
}

@Injectable()
export class FfmpegService {
  async probe(filePath: string): Promise<VideoProbeResult> {
    const { stdout } = await runCommand(
      'ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      PROCESS_TIMEOUT_MS,
    );
    let parsed: FfprobeOutput;
    try {
      parsed = JSON.parse(stdout) as FfprobeOutput;
    } catch {
      throw new Error('ffprobe returned invalid JSON');
    }
    const videoStream = (parsed.streams ?? []).find(
      (stream) => stream.codec_type === 'video',
    );
    const duration = parsed.format?.duration
      ? Number(parsed.format.duration)
      : NaN;
    return {
      durationSeconds: Number.isFinite(duration) ? duration : null,
      width: videoStream?.width ?? null,
      height: videoStream?.height ?? null,
      videoCodec: videoStream?.codec_name ?? null,
      format: parsed.format?.format_name ?? null,
    };
  }

  async generateThumbnail(
    inputPath: string,
    outputPath: string,
    seekSeconds: number,
  ): Promise<void> {
    const seek = Math.max(seekSeconds, 0).toFixed(3);
    await runCommand(
      'ffmpeg',
      [
        '-y',
        '-ss',
        seek,
        '-i',
        inputPath,
        '-vframes',
        '1',
        '-q:v',
        '2',
        outputPath,
      ],
      PROCESS_TIMEOUT_MS,
    );
  }

  thumbnailSeekSeconds(durationSeconds: number | null): number {
    if (durationSeconds === null || durationSeconds <= 0) return 1;
    if (durationSeconds < 10) return 1;
    return durationSeconds * 0.1;
  }
}
