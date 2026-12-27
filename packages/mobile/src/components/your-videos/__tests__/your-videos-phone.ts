import { vi } from 'vitest';

/** What the tests of the whole screen set on the phone, and read back from it. */
export const phone = {
  clips: [] as unknown[],
  extent: null as null | { count: number; angles: number[] },
  focused: true,
  toSort: 0,
  canPost: true,
  player: vi.fn(),
  /** Of one session, while the page is about one. */
  sessionVideos: vi.fn(async () => ({ waiting: 0, saved: 0 })),
  review: vi.fn(),
  post: vi.fn(),
  instagram: vi.fn(),
  postingSheet: vi.fn(),
  pick: vi.fn(),
  query: vi.fn(),
  /** Pages that are still to come, when the library has more than `clips`. */
  pages: [] as unknown[][],
  next: vi.fn(async () => {}),
};
export const move = vi.fn(async () => {});
/** Every time the page that asks for a climb is drawn. */
export const chooser = vi.fn();
export const back = new Set<() => boolean>();
