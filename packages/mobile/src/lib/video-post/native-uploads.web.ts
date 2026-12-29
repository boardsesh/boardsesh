// The browser app posts no videos (`video-posts.web.ts`), and a browser has no native uploader.

import type { NativeUploads } from './native-upload';

export const nativeUploads: NativeUploads = {
  isOn: () => false,
  isThere: () => false,
  read: () => null,
  handOver: () => Promise.reject(new Error('A browser has no native uploader')),
  cancel() {},
  onChange: () => () => {},
};

export function sweepNativeUploads(_isWanted: (postId: string) => boolean): void {}

export function stopNativeUploads(_keepOwner: string | null): void {}
