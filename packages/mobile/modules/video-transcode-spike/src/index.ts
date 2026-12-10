import { requireOptionalNativeModule } from 'expo-modules-core';

export type VideoTranscodePreset = '720p' | '1080p';

export type VideoMetadata = {
  durationSeconds: number;
  bytes: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string | null;
};

export type VideoTranscodeResult = {
  preset: VideoTranscodePreset;
  /** Local preview only. Remove this field before sharing benchmark JSON. */
  outputUri: string;
  source: VideoMetadata;
  output: VideoMetadata;
  /** Includes metadata inspection before and after the export; excludes the picker. */
  elapsedSeconds: number;
  /** AVFoundation export wall time only. Neither timing measures device energy. */
  exportElapsedSeconds: number;
  simulator: boolean;
  deviceModel: string;
  osVersion: string;
  thermalStateBefore: string;
  thermalStateAfter: string;
};

export type VideoTranscodeProgress = {
  phase: 'idle' | 'preparing' | 'exporting' | 'cancelling';
  progress: number;
};

type VideoTranscodeNativeModule = {
  available?: boolean;
  transcodeVideo(sourceUri: string, preset: VideoTranscodePreset): Promise<VideoTranscodeResult>;
  getProgress(): Promise<VideoTranscodeProgress>;
  cancel(): Promise<void>;
  preview(outputUri: string): Promise<void>;
  cleanupOutputs(): Promise<void>;
};

// Release builds expose no operations. Older binaries and Android stay usable.
const nativeModule = __DEV__ ? requireOptionalNativeModule<VideoTranscodeNativeModule>('VideoTranscodeSpike') : null;

export function isVideoTranscodeAvailable(): boolean {
  return nativeModule?.available === true;
}

function requireVideoTranscodeModule(): VideoTranscodeNativeModule {
  if (!nativeModule?.available) {
    throw new Error('Video transcoding requires an iOS development build containing VideoTranscodeSpike.');
  }
  return nativeModule;
}

export async function transcodeVideo(sourceUri: string, preset: VideoTranscodePreset): Promise<VideoTranscodeResult> {
  return requireVideoTranscodeModule().transcodeVideo(sourceUri, preset);
}

export async function getVideoTranscodeProgress(): Promise<VideoTranscodeProgress> {
  return requireVideoTranscodeModule().getProgress();
}

export async function cancelVideoTranscode(): Promise<void> {
  return requireVideoTranscodeModule().cancel();
}

export async function previewTranscodedVideo(outputUri: string): Promise<void> {
  return requireVideoTranscodeModule().preview(outputUri);
}

export async function cleanupVideoTranscodeOutputs(): Promise<void> {
  return requireVideoTranscodeModule().cleanupOutputs();
}
