import { VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
import type { Archive } from '../../lib/attempts/use-archive';

const lookFor = (id: string) => (id === 'one' ? Promise.resolve({}) : Promise.reject(new VideoLibraryError('cloud')));

/** All but the first are only in iCloud, and none of them ever arrives. */
export const cloudArchive = () =>
  ({
    uri: () => null,
    current: () => true,
    openVideo: (id: string, { network }: { network: boolean }) => ({
      opened: network ? new Promise(() => {}) : lookFor(id),
      onProgress: (hear: (fraction: number) => void) => (network ? hear(0.42) : undefined),
      release: () => {},
    }),
  }) as unknown as Archive;
