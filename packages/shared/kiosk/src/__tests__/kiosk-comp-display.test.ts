import { describe, expect, it } from 'vitest';
import { buildCompLeadUpCard, compBoardWindow, decideKioskCompDisplay, type KioskCompBoardFeed } from '../comp-screen';
import { buildCompScreenFixture, type CompScreenFixtureName } from '../comp-screen/fixtures';
import type { CompLiveSnapshot } from '../comp-screen/snapshot-types';

const snapshotOf = (name: CompScreenFixtureName): CompLiveSnapshot => buildCompScreenFixture(name).snapshot;
const feed = (boardUuid: string, snapshot: CompLiveSnapshot | null): KioskCompBoardFeed => ({ boardUuid, snapshot });
const withStatus = (snapshot: CompLiveSnapshot, status: CompLiveSnapshot['comp']['status']): CompLiveSnapshot => ({
  ...snapshot,
  comp: { ...snapshot.comp, status },
});

describe('decideKioskCompDisplay', () => {
  it.each<[string, KioskCompBoardFeed[], string, string | null]>([
    ['no boards', [], 'normal', null],
    ['a board with no comp', [feed('wall-a', null)], 'normal', null],
    ['a comp that has not started', [feed('wall-a', snapshotOf('lead-up'))], 'lead_up', 'wall-a'],
    ['doors open but no category started', [feed('wall-a', snapshotOf('doors-open'))], 'lead_up', 'wall-a'],
    ['a category live', [feed('wall-a', snapshotOf('climb-live'))], 'takeover', 'wall-a'],
    ['a category paused', [feed('wall-a', snapshotOf('break'))], 'takeover', 'wall-a'],
    ['between categories', [feed('wall-a', snapshotOf('category-finished'))], 'takeover', 'wall-a'],
    ['the comp finished', [feed('wall-a', snapshotOf('comp-finished'))], 'takeover', 'wall-a'],
    ['a cancelled comp', [feed('wall-a', withStatus(snapshotOf('climb-live'), 'cancelled'))], 'normal', null],
    [
      'a live comp beats an upcoming one on another board',
      [feed('wall-a', snapshotOf('lead-up')), feed('wall-b', snapshotOf('climb-live'))],
      'takeover',
      'wall-b',
    ],
    [
      'a running comp beats a finished one',
      [feed('wall-a', snapshotOf('comp-finished')), feed('wall-b', snapshotOf('break'))],
      'takeover',
      'wall-b',
    ],
    [
      'equal phases keep slot order',
      [feed('wall-a', snapshotOf('climb-live')), feed('wall-b', snapshotOf('climb-live'))],
      'takeover',
      'wall-a',
    ],
  ])('%s', (_label, feeds, mode, boardUuid) => {
    const display = decideKioskCompDisplay(feeds, { hideComps: false });
    expect(display.mode).toBe(mode);
    expect(display.mode === 'normal' ? null : display.boardUuid).toBe(boardUuid);
  });

  it('shows the comp that starts first when two boards have one coming', () => {
    const later = snapshotOf('lead-up');
    const sooner = {
      ...later,
      comp: { ...later.comp, startsAt: new Date(Date.parse(later.comp.startsAt ?? '') - 3_600_000).toISOString() },
    };
    const display = decideKioskCompDisplay([feed('wall-a', later), feed('wall-b', sooner)], { hideComps: false });
    expect(display).toMatchObject({ mode: 'lead_up', boardUuid: 'wall-b' });
  });

  it.each<CompScreenFixtureName>(['lead-up', 'climb-live', 'comp-finished'])(
    'hideComps keeps %s off the kiosk',
    (name) => {
      expect(decideKioskCompDisplay([feed('wall-a', snapshotOf(name))], { hideComps: true })).toEqual({
        mode: 'normal',
      });
    },
  );
});

describe('buildCompLeadUpCard', () => {
  it('builds the card even once doors are open, with the live estimates', () => {
    const card = buildCompLeadUpCard(snapshotOf('doors-open'));
    expect(card.kind).toBe('lead_up');
    expect(card.schedule.map((row) => row.name)).toEqual(['Open C', 'Open B', 'Open A']);
    expect(card.doorsAt).not.toBeNull();
  });
});

describe('compBoardWindow', () => {
  it('is closed before the first category starts', () => {
    expect(compBoardWindow(snapshotOf('lead-up'))).toBeNull();
    expect(compBoardWindow(snapshotOf('doors-open'))).toBeNull();
  });

  it('opens at the first start and stays open while the comp runs', () => {
    const snapshot = snapshotOf('climb-live');
    const firstStart = Date.parse(snapshot.categories[0].estimatedStartAt ?? '');
    expect(compBoardWindow(snapshot)).toEqual({ startMs: firstStart, endMs: Number.POSITIVE_INFINITY });
    expect(compBoardWindow(snapshotOf('break'))?.endMs).toBe(Number.POSITIVE_INFINITY);
  });

  it('closes at the last counted go once the comp is finished', () => {
    const snapshot = snapshotOf('comp-finished');
    const lastGo = Date.parse('2026-12-12T21:40:00.000Z');
    const window = compBoardWindow({
      ...snapshot,
      lastCall: { kind: 'winner', entrantUuid: 'any', rungUuid: 'any', at: new Date(lastGo).toISOString() },
    });
    expect(window?.endMs).toBe(lastGo);
    expect(window?.startMs).toBeLessThan(lastGo);
  });
});
