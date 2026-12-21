// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { BoardUpcomingComp } from '@boardsesh/graphql/operations/comp-climber';
import { STORY_COMP_FINISHED, STORY_COMP_LIVE, storyUpcomingComp } from '../../../dev/fixtures/comp-live';
import { boardCompQueryKey } from '../comp-query-keys';
import type { CompSnapshotEntry } from '../comp-live-snapshot';

// When the board's live stream is open, and when the watch has an answer
// (slice 7 of #8916).

const reads = vi.hoisted(() => ({
  upcoming: null as BoardUpcomingComp | null,
  upcomingSettled: true,
  snapshot: null as unknown,
  streamLoading: false,
  streamFresh: true,
  streamEnabled: [] as boolean[],
}));

vi.mock('../use-board-upcoming-comp', () => ({
  useBoardUpcomingCompState: () => ({ upcoming: reads.upcoming, settled: reads.upcomingSettled }),
}));
vi.mock('../use-comp-snapshots', () => ({
  useBoardComp: (_board: string | null | undefined, options: { enabled: boolean }) => {
    reads.streamEnabled.push(options.enabled);
    return {
      snapshot: reads.snapshot,
      serverNow: () => 0,
      isLoading: options.enabled && reads.streamLoading,
      fresh: options.enabled && reads.streamFresh,
    };
  },
}));

import { useBoardCompWatch } from '../use-board-comp-watch';

function watch(seed?: CompSnapshotEntry, enabled = true) {
  const queryClient = new QueryClient();
  if (seed) {
    queryClient.setQueryData(boardCompQueryKey('board-1'), seed);
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useBoardCompWatch('board-1', { enabled }), { wrapper }).result.current;
}

beforeEach(() => {
  reads.upcoming = null;
  reads.upcomingSettled = true;
  reads.snapshot = null;
  reads.streamLoading = false;
  reads.streamFresh = true;
  reads.streamEnabled = [];
});

describe('useBoardCompWatch', () => {
  it('opens no stream without a comp, and has its answer', () => {
    const result = watch();
    expect(reads.streamEnabled.every((enabled) => !enabled)).toBe(true);
    expect(result).toMatchObject({ snapshot: null, settled: true });
  });

  it('streams a live comp and has no answer until the stream does', () => {
    reads.upcoming = storyUpcomingComp('2027-01-16T18:00:00.000Z', 'live');
    reads.streamLoading = true;
    expect(watch().settled).toBe(false);
    reads.streamLoading = false;
    reads.snapshot = STORY_COMP_LIVE;
    expect(watch()).toMatchObject({ snapshot: STORY_COMP_LIVE, settled: true });
  });

  it('keeps the stream open on a finished snapshot the upcoming read no longer names', () => {
    reads.snapshot = STORY_COMP_FINISHED;
    const result = watch({ snapshot: STORY_COMP_FINISHED, serverClockOffsetMs: 0 });
    expect(reads.streamEnabled.at(-1)).toBe(true);
    expect(result.snapshot).toBe(STORY_COMP_FINISHED);
  });

  it('never reads a cached live copy once the stream is shut', () => {
    reads.snapshot = STORY_COMP_LIVE;
    const result = watch({ snapshot: STORY_COMP_LIVE, serverClockOffsetMs: 0 });
    expect(reads.streamEnabled.at(-1)).toBe(false);
    expect(result.snapshot).toBeNull();
  });

  it('is fresh only while its own stream has answered since it last reopened', () => {
    reads.upcoming = storyUpcomingComp('2027-01-16T18:00:00.000Z', 'live');
    reads.snapshot = STORY_COMP_LIVE;
    expect(watch().fresh).toBe(true);
    reads.streamFresh = false;
    expect(watch()).toMatchObject({ snapshot: STORY_COMP_LIVE, fresh: false });
  });

  it('is never fresh with no stream open', () => {
    expect(watch().fresh).toBe(false);
  });

  it('is not settled while the upcoming read has no answer', () => {
    reads.upcomingSettled = false;
    expect(watch().settled).toBe(false);
  });

  it('streams nothing with the flag off, even on a cached finished snapshot', () => {
    reads.snapshot = STORY_COMP_FINISHED;
    const result = watch({ snapshot: STORY_COMP_FINISHED, serverClockOffsetMs: 0 }, false);
    expect(reads.streamEnabled.every((enabled) => !enabled)).toBe(true);
    expect(result.snapshot).toBeNull();
  });
});
