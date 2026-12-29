// modules/background-work/src/part-upload.ts reaches expo-modules-core at import, like its index. This is that file in a
// binary without the native uploader. `native-uploads.test.ts` imports the real one by a path the alias misses.
import type { UploadRequest, UploadState } from '../modules/background-work/src/part-upload';

export type { UploadRequest, UploadState } from '../modules/background-work/src/part-upload';

export const isAvailable = (): boolean => false;
export const handOver = (_request: UploadRequest): Promise<void> =>
  Promise.reject(new Error('This build has no native uploader'));
export const read = (_postId: string, _owner: string): UploadState | null => null;
export const posts = (): string[] => [];
export const cancel = (_postId: string): void => {};
export const clear = (_keepOwner: string | null): void => {};
export const onUpload =
  (_listener: (postId: string) => void): (() => void) =>
  () => {};
