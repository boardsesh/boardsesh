import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import type { AttemptStorage } from '../../../modules/attempt-storage/src';
import type { Archive } from './archive';
import type { ClipRow } from './catalog';
import { movieName } from './manifests';
import { readClip } from './types';

export async function withTransferFile<Result>(archive: Archive, task: (file: File) => Promise<Result>) {
  const file = new File(archive.root, '.transfer-' + randomUUID());
  const original = file.uri;
  try {
    return await task(file);
  } finally {
    // File.move mutates file.uri. Never follow it to the final movie.
    const leftover = new File(original);
    if (leftover.exists) {
      leftover.delete();
    }
  }
}

export async function withVerifiedMovie(
  archive: Archive,
  provider: AttemptStorage,
  id: string,
  row: ClipRow,
  check: () => void,
  consume?: (file: File) => Promise<void>,
) {
  const clip = readClip(JSON.parse(row.payload));
  if (clip.id !== id || !row.digest) {
    throw new Error('Invalid recording');
  }
  if (Paths.availableDiskSpace < clip.bytes + 1024 * 1024) {
    throw Object.assign(new Error('Storage full'), { code: 'ERR_NO_SPACE' });
  }
  await withTransferFile(archive, async (file) => {
    check();
    await provider.get(archive.key, movieName(id), file.uri);
    if (!file.exists || file.size !== clip.bytes || (await provider.checksum(archive.key, file.uri)) !== row.digest) {
      throw new Error('Invalid copy');
    }
    check();
    await consume?.(file);
  });
}
