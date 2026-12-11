export interface VideoProcessingJobPayload {
  videoId: string;
  storageKey: string;
  mimeType: string;
}

export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const VIDEO_PROCESSING_JOB_NAME = 'video.processing';
