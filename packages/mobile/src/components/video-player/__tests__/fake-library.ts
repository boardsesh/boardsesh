import type { VideoLayout } from '@boardsesh/video-edit';
import { vi } from 'vitest';

/** What the tests of private attempts set on the phone, and read back from it. */
export const library = {
  archive: null as unknown,
  revision: 0,
  network: { type: 'wifi', details: null } as { type: string; details: null },
  /** For a phone that takes its time to say which network it is on. */
  fetchNetwork: null as (() => Promise<object>) | null,
  access: { access: 'all', refresh: async () => 'all' },
  rulesAccepted: true,
  reviewed: [] as unknown[],
  plan: vi.fn(),
  remove: vi.fn(),
  /** The trim they pick in the editor, and the crop. Null leaves what is there. */
  trim: null as { startMs: number; endMs: number } | null,
  layout: null as VideoLayout | null,
  /** What was saved about an attempt, and what stops the next one. */
  updated: [] as unknown[],
  update: null as (() => Promise<void>) | null,
  /** What went to the Instagram screen. */
  shared: [] as string[],
  download: null as (() => Promise<string>) | null,
  /** What this build can do with a video. */
  canCrop: true,
};
