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
  /** The `video-import-wizard` flag and the pipeline behind it. */
  isWizardOn: false,
  run: null as unknown,
  listeners: new Set<() => void>(),
  start: vi.fn(async (_open: unknown, _options: unknown) => 'started' as string),
  stop: vi.fn(),
  answer: vi.fn(async (_reply: unknown) => {}),
  open: vi.fn(async (_opening: unknown) => null),
  gate: vi.fn(async () => ({ kind: 'link' }) as unknown),
  track: vi.fn(),
  reviewClips: vi.fn(async () => [] as unknown[]),
  byIds: vi.fn(async (_ids: readonly string[]) => [] as unknown[]),
  /** The dialogs a run's question is asked in. */
  askLink: vi.fn(async (_question: unknown) => 'leave' as string),
  askData: vi.fn(async (_count: unknown) => false),
  choose: vi.fn(async (_options: unknown) => 'leave' as string),
  query: vi.fn(),
  /** Pages that are still to come, when the library has more than `clips`. */
  pages: [] as unknown[][],
  next: vi.fn(async () => {}),
};
export const move = vi.fn(async () => {});
/** Every time the page that asks for a climb is drawn. */
export const chooser = vi.fn();
export const back = new Set<() => boolean>();
