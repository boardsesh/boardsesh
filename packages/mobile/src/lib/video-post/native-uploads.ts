// The app's one way to the native uploader (`modules/background-work/src/part-upload.ts`).

import i18n from 'i18next';
import * as partUpload from '../../../modules/background-work/src/part-upload';
import { YOUR_VIDEOS_URL } from '../background-work/share-work';
import { keptVideo } from './kept-videos';
import type { NativeUploads } from './native-upload';
import { nativeUploadFlag } from './native-upload-flag';
import { NATIVE_RETRY_AFTER } from './retry-policy';

export const nativeUploads: NativeUploads = {
  isOn: () => partUpload.isAvailable() && nativeUploadFlag.isOn(),
  isThere: partUpload.isAvailable,
  read: ({ id, owner }) => partUpload.read(id, owner),
  handOver: ({ id, owner, file, bytes }, { partSize, parts, network, expiresAt }) =>
    partUpload.handOver({
      postId: id,
      owner,
      file: keptVideo(owner, file).uri,
      bytes,
      partSize,
      parts: parts.map(({ number, url, isLost }) => ({ number, url, isLost })),
      network,
      expiresAt,
      retryAfter: NATIVE_RETRY_AFTER,
      title: i18n.t('postingNow.cardTitle', { ns: 'video' }),
      subtitle: i18n.t('postingNow.one', { ns: 'video' }),
      channel: i18n.t('backgroundWork.channel', { ns: 'common' }),
      tapUrl: YOUR_VIDEOS_URL,
    }),
  cancel: partUpload.cancel,
  onChange: partUpload.onUpload,
};

/** Cancels every upload that is not wanted, such as one that was taken back. */
export function sweepNativeUploads(isWanted: (postId: string) => boolean): void {
  partUpload
    .posts()
    .filter((postId) => !isWanted(postId))
    .forEach(partUpload.cancel);
}

/** For every way an account leaves this phone: its uploads stop, and the links they had are deleted. */
export const stopNativeUploads: (keepOwner: string | null) => void = partUpload.clear;
