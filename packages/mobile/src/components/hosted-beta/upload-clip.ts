import { File, FileMode } from 'expo-file-system';
import type { ImagePickerAsset } from 'expo-image-picker';
import { fetch } from 'expo/fetch';
import {
  BEGIN_HOSTED_BETA_UPLOAD,
  FINISH_HOSTED_BETA_UPLOAD,
  RESUME_HOSTED_BETA_UPLOAD,
  type HostedBetaTarget,
  type HostedBetaUpload,
} from '@boardsesh/graphql/operations/hosted-beta';
import { getHttpClient } from '../../lib/graphql/client';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';

const MAX_BYTES = 250 * 1024 * 1024;
const PART_SIZE = 8 * 1024 * 1024;

// Both native pickers report display dimensions after rotation. The encoder
// also validates the actual media. Picker fileSize may reflect the original.
export function isSupportedClip(asset: ImagePickerAsset, bytes: number) {
  return (
    asset.width > 0 &&
    asset.height > asset.width &&
    asset.duration != null &&
    asset.duration > 0 &&
    asset.duration <= 60_000 &&
    bytes > 0 &&
    bytes <= MAX_BYTES
  );
}

// Only the current sheet owns this checkpoint. A retry reopens the exact same
// staged file and requests new URLs without persisting any bearer grants.
export type ClipCheckpoint = {
  uri: string;
  bytes: number;
  release: (retainForReceiver: boolean) => void;
  id?: string;
  etags: string[];
};

async function requestParts(target: HostedBetaTarget, clip: ClipCheckpoint) {
  const client = getHttpClient();
  if (clip.id) {
    const { resumeHostedBetaUpload } = await client.request<{ resumeHostedBetaUpload: HostedBetaUpload }>(
      RESUME_HOSTED_BETA_UPLOAD,
      { id: clip.id },
    );
    if (resumeHostedBetaUpload.id !== clip.id) {
      throw new Error('Unexpected upload id');
    }
    return resumeHostedBetaUpload;
  }
  const { beginHostedBetaUpload } = await client.request<{ beginHostedBetaUpload: HostedBetaUpload }>(
    BEGIN_HOSTED_BETA_UPLOAD,
    { input: { ...target, bytes: clip.bytes } },
  );
  clip.id = beginHostedBetaUpload.id;
  return beginHostedBetaUpload;
}

async function uploadParts(
  target: HostedBetaTarget,
  clip: ClipCheckpoint,
  checkActive: () => void,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
) {
  const { id, partSize, urls } = await requestParts(target, clip);
  checkActive();
  if (partSize !== PART_SIZE || urls.length !== Math.ceil(clip.bytes / partSize)) {
    throw new Error('Unexpected part layout');
  }
  const handle = new File(clip.uri).open(FileMode.ReadOnly);
  try {
    // File.slice() loads the entire video before slicing it. Read bounded
    // chunks directly from the file descriptor instead.
    handle.offset = clip.etags.length * partSize;
    for (let index = clip.etags.length; index < urls.length; index += 1) {
      const length = Math.min(partSize, clip.bytes - index * partSize);
      const part = await handle.readBytes(length);
      checkActive();
      if (part.byteLength !== length || !urls[index].startsWith('https://')) {
        throw new Error('Invalid upload part');
      }
      const response = await fetch(urls[index], {
        method: 'PUT',
        body: part,
        headers: { 'Content-Type': 'application/octet-stream' },
        signal,
      });
      checkActive();
      const etag = response.headers.get('ETag')?.replace(/^"(.+)"$/, '$1');
      if (!response.ok || !etag) {
        throw new Error('Part upload failed');
      }
      clip.etags.push(etag);
      onProgress(Math.floor((Math.min(clip.bytes, (index + 1) * partSize) / clip.bytes) * 100));
    }
  } finally {
    handle.close();
  }
  return id;
}

export async function uploadClip(
  target: HostedBetaTarget,
  clip: ClipCheckpoint,
  generation: number,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
) {
  const checkActive = () => {
    if (signal.aborted || !isAuthCredentialGenerationCurrent(generation)) {
      throw new Error('Upload cancelled');
    }
  };
  checkActive();
  // If the finish response was lost, retry that idempotent mutation directly.
  let id = clip.id;
  if (id && clip.etags.length === Math.ceil(clip.bytes / PART_SIZE)) {
    onProgress(100);
  } else {
    id = await uploadParts(target, clip, checkActive, signal, onProgress);
  }
  checkActive();
  const { finishHostedBetaUpload } = await getHttpClient().request<{ finishHostedBetaUpload: boolean }>(
    FINISH_HOSTED_BETA_UPLOAD,
    { id, etags: clip.etags },
  );
  if (!finishHostedBetaUpload) {
    throw new Error('Upload confirmation failed');
  }
}
