import { vi } from 'vitest';
import type {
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
  const state = {
    videos,
    heldLinks,
    picked: [] as PickedLink[],
    access: true,
    look: vi.fn(async (links: readonly string[]): Promise<LinkLook[]> =>
      links.map((link) => {
        const video = videos.get(link);
        if (!state.access) {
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
