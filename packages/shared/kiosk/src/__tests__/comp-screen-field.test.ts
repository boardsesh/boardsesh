import { describe, expect, it } from 'vitest';
import {
  buildCompScreenModel,
  compRowCapacity,
  compRowFitsWidth,
  pickCompNameSize,
  type CompFieldLayout,
  type CompNameSizeVh,
  type CompScreenModel,
} from '../comp-screen';
import { fixtureUuid, simulateFixtureCategory, type FixtureCategory } from '../comp-screen/fixtures';
import type { CompLiveSnapshot } from '../comp-screen/snapshot-types';

describe('pickCompNameSize', () => {
  it.each<[string, CompFieldLayout, number, number, number, CompNameSizeVh]>([
    ['final four, short names', 'final', 4, 6, 3, 10],
    ['final four, 16-character name', 'final', 4, 16, 3, 8],
    ['final three, five lives', 'final', 3, 8, 5, 10],
    ['three per column: crowd size needs the wide final column', 'columns', 3, 4, 3, 8],
    ['four per column of "Mia R." names', 'columns', 4, 6, 3, 6],
    ['six per column', 'columns', 6, 9, 3, 6],
    ['seven per column, stand-in name', 'columns', 7, 11, 3, 5],
    ['nine per column', 'columns', 9, 6, 3, 4],
    ['a full division of twelve still gets the smallest size', 'columns', 12, 6, 3, 4],
    ['few rows but a 16-character name', 'columns', 4, 16, 3, 4],
  ])('%s → %ivh', (_label, layout, rows, longest, lives, expected) => {
    expect(pickCompNameSize(layout, rows, longest, lives)).toBe(expected);
  });

  it.each<[CompFieldLayout, CompNameSizeVh, number]>([
    ['columns', 10, 3],
    ['columns', 8, 4],
    ['columns', 6, 6],
    ['columns', 5, 7],
    ['columns', 4, 9],
    ['final', 10, 4],
    ['final', 8, 5],
  ])('%s at %ivh holds %i rows', (layout, sizeVh, rows) => {
    expect(compRowCapacity(layout, sizeVh)).toBe(rows);
  });

  it('counts lives in the row width', () => {
    expect(compRowFitsWidth('columns', 4, 16, 3)).toBe(true);
    expect(compRowFitsWidth('columns', 4, 16, 5)).toBe(false);
  });
});

/** One division of `count` climbers starting at climb 1, three lives, climb 1 live. */
function bigDivision(count: number, goes: Record<number, string>): CompLiveSnapshot {
  const division = fixtureUuid(2, 901);
  const category: FixtureCategory = {
    uuid: fixtureUuid(1, 901),
    name: 'Open',
    angle: 40,
    lives: 3,
    position: 1,
    plannedStartAt: '2026-12-12T04:00:00.000Z',
    divisions: [{ uuid: division, name: 'Open', startRungPosition: 1 }],
    rungs: [1, 2].map((position) => ({
      uuid: fixtureUuid(3, 900 + position),
      gradeLabel: `V${position}`,
      climbName: `Climb ${position}`,
      frames: 'p1r1',
      mirrored: false,
    })),
    entrants: Array.from({ length: count }, (_, index) => ({
      uuid: fixtureUuid(4, 900 + index + 1),
      divisionUuid: division,
      screenName: `Climber ${String.fromCharCode(65 + index)}.`,
      status: 'checked_in' as const,
    })),
  };
  const byUuid = Object.fromEntries(
    Object.entries(goes).map(([runningOrder, script]) => [category.entrants[Number(runningOrder) - 1].uuid, script]),
  );
  const { publicCategory, live, lastSeq } = simulateFixtureCategory(category, {
    status: 'live',
    reachedPosition: 1,
    reachedIsLive: true,
    goes: byUuid,
    estimatedStartAt: null,
  });
  return {
    comp: {
      uuid: fixtureUuid(0, 900),
      gymUuid: fixtureUuid(9, 900),
      boardUuid: fixtureUuid(9, 901),
      boardName: 'Board',
      name: 'Comp',
      description: null,
      registrationUrl: null,
      startsAt: null,
      status: 'live',
      categories: [publicCategory],
    },
    phase: 'live',
    liveCategoryUuid: category.uuid,
    revision: 1,
    lastSeq,
    serverTime: '2026-12-12T05:00:00.000Z',
    categories: [live],
    lastCall: null,
  };
}

function liveField(snapshot: CompLiveSnapshot) {
  const model = buildCompScreenModel(snapshot, Date.parse(snapshot.serverTime));
  expect(model?.kind).toBe('climb_live');
  return (model as Extract<CompScreenModel, { kind: 'climb_live' }>).field;
}

describe('buildCompField', () => {
  it('hides the tail behind "+ N more" but keeps the climber on the mat and the next two', () => {
    // Everyone has had one go except the last three, so they are up next.
    const goes = Object.fromEntries(Array.from({ length: 11 }, (_, index) => [index + 1, 'F']));
    const field = liveField(bigDivision(14, goes));
    const [column] = field.columns;
    expect(field.nameSizeVh).toBe(4);
    expect(column.stillInCount).toBe(14);
    expect(column.rows).toHaveLength(8);
    expect(column.hiddenRowCount).toBe(6);
    const shown = column.rows.map((row) => row.entrant.runningOrder);
    expect(shown).toEqual(expect.arrayContaining([12, 13, 14]));
    expect(column.rows.find((row) => row.onMat)?.entrant.runningOrder).toBe(12);
  });

  it('holds the name size for the whole climb when someone goes out on it', () => {
    const before = liveField(bigDivision(6, { 1: 'F' }));
    const after = liveField(bigDivision(6, { 1: 'FFF' }));
    expect(after.columns[0].stillInCount).toBe(5);
    expect(after.nameSizeVh).toBe(before.nameSizeVh);
    expect(after.columns[0].out[0].entrant.runningOrder).toBe(1);
    expect(after.columns[0].out[0].gradeReached).toBeNull();
  });

  it('goes to the final layout once four or fewer started the climb', () => {
    expect(liveField(bigDivision(4, {})).layout).toBe('final');
    expect(liveField(bigDivision(5, {})).layout).toBe('columns');
  });
});
