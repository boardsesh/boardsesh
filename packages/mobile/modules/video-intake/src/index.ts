import { requireOptionalNativeModule } from 'expo-modules-core';
import type { SharedRef } from 'expo-modules-core/types';
import {
  VideoIntakeError,
  type ReopenedVideos,
  type VideoIntake,
  type VideoIntakeProgress,
  type VideoLoadErrorCode,
  type VideoPick,
  type VideoPickErrorCode,
} from './contract';

export * from './contract';

type VideoIntakeNativeModule = {
  readFrameWords?: (still: SharedRef<'image'>) => Promise<string[]>;
  pick(owner: string, limit: number): Promise<VideoPick | null>;
  load(job: string, index: number): Promise<{ uri: string; bytes: number }>;
  cancel(job: string, index: number | null): Promise<void>;
  release(job: string): Promise<void>;
  pending(owner: string): Promise<VideoPick | null>;
  /** Missing on Android, and in binaries from before it. */
  reopen?(assetIds: readonly string[]): Promise<ReopenedVideos>;
  addListener(event: 'onVideoIntakeProgress', listener: (progress: VideoIntakeProgress) => void): { remove(): void };
};

const LOAD_CODES: readonly VideoLoadErrorCode[] = ['offline', 'full', 'unreadable', 'cancelled', 'lost'];
const PICK_CODES: readonly VideoPickErrorCode[] = ['busy', 'unavailable'];

/** Expo puts the text of the native error into the message. A new error leaves all of that behind. */
async function withCodesOnly<Answer, Code extends string>(
  answer: Promise<Answer>,
  codes: readonly Code[],
  otherwise: Code,
): Promise<Answer> {
  try {
    return await answer;
  } catch (failure) {
    const { code } = (failure ?? {}) as { code?: unknown };
    throw new VideoIntakeError(codes.find((known) => known === code) ?? otherwise);
  }
}

function overNative(native: VideoIntakeNativeModule): VideoIntake {
  const reopen = native.reopen?.bind(native);
  return {
    pick: ({ owner, limit }) => withCodesOnly(native.pick(owner, limit), PICK_CODES, 'unavailable'),
    load: (job, index) => withCodesOnly(native.load(job, index), LOAD_CODES, 'unreadable'),
    cancel: (job, index) => withCodesOnly(native.cancel(job, index ?? null), PICK_CODES, 'unavailable'),
    release: (job) => withCodesOnly(native.release(job), PICK_CODES, 'unavailable'),
    pending: (owner) => withCodesOnly(native.pending(owner), PICK_CODES, 'unavailable'),
    reopen: reopen ? (assetIds) => withCodesOnly(reopen(assetIds), PICK_CODES, 'unavailable') : null,
    addProgressListener: (listener) => native.addListener('onVideoIntakeProgress', listener),
  };
}

// Null in a browser, in Expo Go and in every binary built before this module.
const nativeModule = requireOptionalNativeModule<VideoIntakeNativeModule>('BoardseshVideoIntake');

export const videoIntake: VideoIntake | null = nativeModule ? overNative(nativeModule) : null;

// The Post reminder is optional on builds that shipped only the picker.
export const readFrameWords = nativeModule?.readFrameWords?.bind(nativeModule);
