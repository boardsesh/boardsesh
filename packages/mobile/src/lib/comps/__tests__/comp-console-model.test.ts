import { describe, expect, it, vi } from 'vitest';
import {
  ADVANCE_COMP_RUNG,
  type CompControlMutationVariables,
  type CompControlResult,
  type CompLiveSnapshot,
} from '@boardsesh/graphql/operations';
import {
  confirmsFirst,
  consoleControls,
  consoleRows,
  hasSpareLeft,
  runCompControl,
  suggestedMove,
  type CompControlMove,
  type ConsoleControlsInput,
} from '../comp-console-model';
import { CATEGORY_UUID, ServerLog, ladder, rungId, snapshotOf } from './comp-live-test-snapshot';

const RUNG = { hasNextRung: true };

function controls(overrides: Partial<ConsoleControlsInput>): CompControlMove[] {
  return consoleControls({
    status: 'live',
    liveRung: RUNG,
    anotherCategoryRunning: false,
    compIsDraft: false,
    spareAvailable: false,
    ...overrides,
  });
}

describe('consoleControls', () => {
  it('offers Start on a ready category only when the comp is scheduled and nothing else runs', () => {
    expect(controls({ status: 'ready' })).toEqual(['startCompCategory']);
    expect(controls({ status: 'ready', anotherCategoryRunning: true })).toEqual([]);
    expect(controls({ status: 'ready', compIsDraft: true })).toEqual([]);
  });

  it('offers every live move, Swap only with a spare left', () => {
    expect(controls({ spareAvailable: true })).toEqual([
      'advanceCompRung',
      'pauseCompCategory',
      'swapCompRung',
      'skipCompRung',
      'endCompCategory',
    ]);
    expect(controls({})).not.toContain('swapCompRung');
  });

  it('drops Next climb on the last climb, and brings it back after a skip', () => {
    expect(controls({ liveRung: { hasNextRung: false } })).toEqual([
      'pauseCompCategory',
      'skipCompRung',
      'endCompCategory',
    ]);
    expect(controls({ liveRung: null })).toEqual(['advanceCompRung', 'pauseCompCategory', 'endCompCategory']);
  });

  it('offers Resume on a break, with Swap, Skip and End', () => {
    expect(controls({ status: 'paused', spareAvailable: true })).toEqual([
      'resumeCompCategory',
      'swapCompRung',
      'skipCompRung',
      'endCompCategory',
    ]);
  });

  it('offers Reopen only while the board is free, Publish always, once finished', () => {
    expect(controls({ status: 'finished' })).toEqual(['reopenCompCategory', 'publishCompCategory']);
    expect(controls({ status: 'finished', anotherCategoryRunning: true })).toEqual(['publishCompCategory']);
  });

  it('offers nothing on a draft or published category', () => {
    expect(controls({ status: 'draft' })).toEqual([]);
    expect(controls({ status: 'published' })).toEqual([]);
  });
});

describe('suggestedMove', () => {
  it('follows the host prompt while live', () => {
    expect(suggestedMove({ status: 'live', hostPrompt: 'next_rung' })).toBe('advanceCompRung');
    expect(suggestedMove({ status: 'live', hostPrompt: 'end_category' })).toBe('endCompCategory');
    expect(suggestedMove({ status: 'live', hostPrompt: null })).toBeNull();
    expect(suggestedMove({ status: 'paused', hostPrompt: 'next_rung' })).toBeNull();
  });
});

describe('confirmsFirst', () => {
  const liveRung = (inCount: number) => ({
    liveRung: { rungUuid: 'r1', position: 1, inCount, throughCount: 0, complete: inCount === 0, hasNextRung: true },
  });

  it('asks before Next climb only while someone is still on the climb', () => {
    expect(confirmsFirst('advanceCompRung', liveRung(0))).toBe(false);
    expect(confirmsFirst('advanceCompRung', liveRung(2))).toBe(true);
    expect(confirmsFirst('advanceCompRung', { liveRung: null })).toBe(false);
  });

  it('asks before Swap, Skip, End and Publish, never before the rest', () => {
    for (const move of ['swapCompRung', 'skipCompRung', 'endCompCategory', 'publishCompCategory'] as const) {
      expect(confirmsFirst(move, liveRung(0))).toBe(true);
    }
    for (const move of [
      'startCompCategory',
      'pauseCompCategory',
      'resumeCompCategory',
      'reopenCompCategory',
    ] as const) {
      expect(confirmsFirst(move, liveRung(3))).toBe(false);
    }
  });
});

describe('hasSpareLeft', () => {
  const main = { uuid: 'r2', spareOfRungUuid: null, state: 'live' as const };
  const spare = (uuid: string, state: 'pending' | 'live' | 'done') => ({ uuid, spareOfRungUuid: 'r2', state });

  it('finds an unused spare of the live climb', () => {
    expect(hasSpareLeft([main, spare('s1', 'pending')], 'r2')).toBe(true);
    expect(hasSpareLeft([main], 'r2')).toBe(false);
  });

  it('after a swap, looks for another spare of the same main climb', () => {
    const swapped = { ...main, state: 'done' as const };
    expect(hasSpareLeft([swapped, spare('s1', 'live')], 's1')).toBe(false);
    expect(hasSpareLeft([swapped, spare('s1', 'live'), spare('s2', 'pending')], 's1')).toBe(true);
  });

  it('follows a spare of a spare, from the main climb or from a used spare', () => {
    const chained = { uuid: 's2', spareOfRungUuid: 's1', state: 'pending' as const };
    expect(hasSpareLeft([main, spare('s1', 'pending'), chained], 'r2')).toBe(true);
    expect(hasSpareLeft([{ ...main, state: 'done' as const }, spare('s1', 'live'), chained], 's1')).toBe(true);
    const used = { ...chained, state: 'live' as const };
    expect(hasSpareLeft([{ ...main, state: 'done' as const }, spare('s1', 'done'), used], 's2')).toBe(false);
  });

  it('says no for a climb it does not know', () => {
    expect(hasSpareLeft([main, spare('s1', 'pending')], 'nope')).toBe(false);
  });
});

/** The test comp with a second category, ready, after the first. */
function withYouth(snapshot: CompLiveSnapshot): CompLiveSnapshot {
  const [open] = snapshot.comp.categories;
  return {
    ...snapshot,
    comp: {
      ...snapshot.comp,
      categories: [
        ...snapshot.comp.categories,
        { ...open, uuid: 'youth', name: 'Youth', status: 'ready', position: 2 },
      ],
    },
    categories: [
      ...snapshot.categories,
      { ...snapshot.categories[0], categoryUuid: 'youth', status: 'ready', liveRung: null, upNow: null },
    ],
  };
}

describe('consoleRows', () => {
  const log = new ServerLog();
  log.add('fall', 'sam', rungId(2));
  const rungs = ladder(2);
  const snapshot = withYouth(snapshotOf(rungs, log.events));
  const setup = {
    categories: [
      {
        uuid: CATEGORY_UUID,
        rungs: rungs.map((rung) => ({ uuid: rung.id, spareOfRungUuid: rung.spareOfRungId, state: rung.state })),
      },
    ],
  };

  it('lists every category in order with its climb, counts and who is up', () => {
    const rows = consoleRows(snapshot, setup);
    expect(rows.map((row) => row.name)).toEqual(['Open', 'Youth']);
    const [open] = rows;
    expect(open.climb).toEqual({ position: 2, name: 'Climb r2' });
    expect(open.climbing).toBe(snapshot.categories[0].liveRung?.inCount);
    expect(open.upNow?.name).not.toBeNull();
    expect(open.live).toBe(snapshot.categories[0]);
  });

  it('offers Swap from the setup spares, and not without the setup view', () => {
    expect(consoleRows(snapshot, setup)[0].moves).toContain('swapCompRung');
    expect(consoleRows(snapshot, null)[0].moves).not.toContain('swapCompRung');
  });

  it('offers no Start on a ready category while another runs', () => {
    expect(consoleRows(snapshot, setup)[1].moves).toEqual([]);
  });
});

describe('runCompControl', () => {
  const log = new ServerLog();
  const category = { categoryUuid: CATEGORY_UUID, revision: 4 };

  function deps(result: CompControlResult | Error) {
    const request = vi.fn(async (_document: string, _variables: CompControlMutationVariables) => {
      if (result instanceof Error) {
        throw result;
      }
      return { advanceCompRung: result };
    });
    const applySnapshot = vi.fn();
    return {
      request,
      applySnapshot,
      deps: { request: request as unknown as Parameters<typeof runCompControl>[0]['request'], applySnapshot },
    };
  }

  it('sends the revision on screen once and shows the answer', async () => {
    const after = snapshotOf(ladder(2), log.events, 'live', 5);
    const harness = deps({ status: 'applied', revision: 5, snapshot: after });
    await expect(runCompControl(harness.deps, 'advanceCompRung', category)).resolves.toBe('applied');
    expect(harness.request).toHaveBeenCalledTimes(1);
    expect(harness.request).toHaveBeenCalledWith(ADVANCE_COMP_RUNG, {
      input: { categoryUuid: CATEGORY_UUID, expectedRevision: 4 },
    });
    expect(harness.applySnapshot).toHaveBeenCalledWith(after);
  });

  it('on a conflict shows the state that won and never sends again', async () => {
    const won = snapshotOf(ladder(3), log.events, 'live', 6);
    const harness = deps({ status: 'conflict', revision: 6, snapshot: won });
    await expect(runCompControl(harness.deps, 'advanceCompRung', category)).resolves.toBe('conflict');
    expect(harness.request).toHaveBeenCalledTimes(1);
    expect(harness.applySnapshot).toHaveBeenCalledTimes(1);
    expect(harness.applySnapshot).toHaveBeenCalledWith(won);
  });

  it('throws a failed move for the caller to show, applying nothing', async () => {
    const harness = deps(new Error('Start the category first.'));
    await expect(runCompControl(harness.deps, 'advanceCompRung', category)).rejects.toThrow(
      'Start the category first.',
    );
    expect(harness.applySnapshot).not.toHaveBeenCalled();
  });
});
