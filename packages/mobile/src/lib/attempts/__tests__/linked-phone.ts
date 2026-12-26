import { vi } from 'vitest';
import type {
  LibraryAccess,
  LinkedVideo,
  LinkLook,
  PickedLink,
  VideoLink,
  VideoVersion,
} from '../../../../modules/video-intake/src/library-contract';

/** The phone's own library, and what it lets the app hold. */
export function fakeLibrary() {
  const videos = new Map<string, LinkedVideo>();
  const heldLinks = new Set<string>();
  const settled = new Map<string, number>();
  const state = {
    videos,
    heldLinks,
    picked: [] as PickedLink[],
    /** What the climber allows. */
    allows: 'all' as LibraryAccess,
    access: vi.fn(async () => state.allows),
    look: vi.fn(async (links: readonly string[]): Promise<LinkLook[]> =>
      links.map((link) => {
        const video = videos.get(link);
        if (state.allows !== 'all' && state.allows !== 'limited') {
          return { state: 'access' };
        }
        return video ? { state: 'here', video } : { state: 'gone' };
      }),
    ),
    link: vi.fn(async () => {
      state.picked.forEach((one) => 'video' in one && heldLinks.add(one.video.link));
      return state.picked;
    }),
    held: vi.fn(async () => [...heldLinks]),
    forget: vi.fn(async (_holder: string, links: readonly string[]) => links.forEach((link) => heldLinks.delete(link))),
    still: vi.fn(async (_link: string, _options: { atMs: number | null }): Promise<{ uri: string }> => {
      throw new Error('no picture');
    }),
    sharedIds: vi.fn(async (links: readonly string[]): Promise<(string | null)[]> => links.map(() => null)),
    fromSharedIds: vi.fn(async (_ids: readonly string[]): Promise<(string | null)[] | null> => null),
    open: vi.fn(),
    /** Goes by the key, like the phone, so a second try gives the same video. After `saved` it makes another one. */
    save: vi.fn(async ({ key, takenMs }: { key: string; uri: string; takenMs: number; holder: string }) => {
      const times = settled.get(key) ?? 0;
      const video = linked('film-' + key + (times ? `-${times + 1}` : ''), {}, takenMs);
      videos.set(video.link, video);
      heldLinks.add(video.link);
      return video;
    }),
    saved: vi.fn(async (key: string) => void settled.set(key, (settled.get(key) ?? 0) + 1)),
    /** Null once they deleted it. */
    album: null as Set<string> | null,
    makeAlbum: vi.fn(async (_title: string) => {
      state.album = new Set();
      return 'album-1';
    }),
    fillAlbum: vi.fn(async (_album: string, { add, remove }: { add: readonly string[]; remove: readonly string[] }) => {
      if (state.allows !== 'all') {
        throw new Error('access');
      }
      add.forEach((link) => state.album?.add(link));
      remove.forEach((link) => state.album?.delete(link));
      return state.album !== null;
    }),
  };
  return state;
}

const version = (overrides: Partial<VideoVersion> = {}): VideoVersion => ({
  durationMs: 12_000,
  width: 720,
  height: 1280,
  edited: false,
  editedAtMs: null,
  bytes: null,
  ...overrides,
});
/** What an attempt says about the version of its video. */
export const versionText = (overrides: Partial<VideoVersion> = {}) => JSON.stringify(version(overrides));
export const linked = (
  name: string,
  overrides: Partial<VideoVersion> = {},
  takenMs: number | null = 1_700_000_000_000,
) => ({ link: `ph://${name}` as VideoLink, takenMs, version: version(overrides) }) satisfies LinkedVideo;
