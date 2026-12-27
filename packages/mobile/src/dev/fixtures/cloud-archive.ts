import { VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
import type { Archive } from '../../lib/attempts/use-archive';

type Options = {
  /** They come in once somebody gets them. Otherwise they stay on their way. */
  arrives?: boolean;
  /** The stored picture of each of them. */
  still?: string | null;
};

/** All but the video called `one` are only in iCloud. */
export function cloudArchive({ arrives = false, still = null }: Options = {}) {
  const here = new Set(['one']);
  const lookFor = async (id: string) => {
    if (!here.has(id)) {
      throw new VideoLibraryError('cloud');
    }
    return { uri: `story://${id}` };
  };
  const get = (id: string) => {
    if (!arrives) {
      return new Promise<never>(() => {});
    }
    here.add(id);
    return lookFor(id);
  };
  return {
    uri: () => null,
    current: () => true,
    links: { stills: { get: async () => still } },
    openVideo: (id: string, { network }: { network: boolean }) => ({
      opened: network ? get(id) : lookFor(id),
      onProgress: (hear: (fraction: number) => void) => (network ? hear(0.42) : undefined),
      release: () => {},
    }),
  } as unknown as Archive;
}
