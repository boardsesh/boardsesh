import type { VideoLayout } from '@boardsesh/video-edit';
import { vi } from 'vitest';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { ComparedWith } from '../../../lib/video-compare/comparison';
import type { PickedVideo } from '../../../lib/video-compare/new-comparison';

type Copying = { signal: AbortSignal; onProgress: (fraction: number) => void };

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
  canCompare: true,
  /** The climber's logs of whatever climb they ask about. */
  logs: [] as LogbookEntry[],
  /** What the sheet for a new log waits for before it is up. */
  climb: null as Promise<void> | null,
  /** Each move to another climb, and what stops the next one. */
  moved: [] as { ids: readonly string[]; to: AttemptProject }[],
  move: null as (() => Promise<void>) | null,
  /** Each change of log. */
  attached: [] as { ids: readonly string[]; log: string | null }[],
  /** The pairs that were kept to compare, and what stops the next one. */
  pairs: [] as { climb: string; videos: (string | undefined)[]; other: ComparedWith }[],
  pair: null as (() => Promise<void>) | null,
  /** What the phone's picker comes back with, one at a time, and the copies that nobody needed. */
  picks: [] as (PickedVideo | Promise<PickedVideo>)[],
  discarded: [] as string[],
  /** A copy of a video in their photos, for as long as the test takes. */
  copy: null as ((id: string, waiting: Copying) => Promise<void>) | null,
};
