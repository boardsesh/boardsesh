import { describe, it, expect, vi } from 'vitest';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import {
  boardTypesFromSummaries,
  buildGymListRows,
  filterBoardsByChips,
  findRowIndex,
  gymMapMarkers,
  type FinderGym,
  type GymListLabels,
  type GymListRow,
} from '../gym-list-rows';

// ── Factory helpers (only the fields the builder reads) ──────────────────

function makeGym(uuid: string, overrides: Partial<FinderGym> = {}): FinderGym {
  return {
    uuid,
    slug: uuid,
    name: `Gym ${uuid}`,
    address: null,
    latitude: 1,
    longitude: 2,
    boardSummaries: [],
    boardTypes: [],
    ...overrides,
  } as FinderGym;
}

function makeBoard(uuid: string, overrides: Partial<UserBoard> = {}): UserBoard {
  return { uuid, name: `Board ${uuid}`, boardType: 'kilter', gymUuid: 'g1', ...overrides } as unknown as UserBoard;
}

const labels: GymListLabels = {
  gymsSection: 'GYMS',
  empty: 'No gyms nearby yet',
  loadFailed: 'Couldn’t load gyms',
  loadFailedDetail: 'Check your connection and try again.',
  retry: 'Try again',
  truncated: (shown, total) => `Showing the ${shown} closest of ${total}`,
};

function build(overrides: Partial<Parameters<typeof buildGymListRows>[0]> = {}): GymListRow[] {
  return buildGymListRows({
    gyms: [],
    expandedGymUuid: null,
    selectedId: null,
    gymsLoading: false,
    distanceFor: () => null,
    labels,
    ...overrides,
  });
}

const kinds = (rows: GymListRow[]) => rows.map((row) => row.kind);
const gymRows = (rows: GymListRow[]) => rows.flatMap((row) => (row.kind === 'gym' ? [row] : []));

describe('buildGymListRows', () => {
  it('always leads with the gyms section header', () => {
    expect(build()[0]).toEqual({ kind: 'sectionHeader', key: 'sh:gyms', label: 'GYMS' });
  });

  it('shows a loading row only while loading with no gyms yet', () => {
    expect(kinds(build({ gymsLoading: true }))).toEqual(['sectionHeader', 'loading']);
    // Once gyms have loaded, no spinner even if a refetch is in flight.
    expect(kinds(build({ gymsLoading: true, gyms: [makeGym('a')] }))).toEqual(['sectionHeader', 'gym']);
  });

  it('says "no gyms" only when the lookup worked and found none', () => {
    expect(build()[1]).toEqual({ kind: 'empty', key: 'empty', label: 'No gyms nearby yet' });
  });

  it('shows a failed lookup as an error with Try again, never as "no gyms"', () => {
    const onRetry = vi.fn();
    const rows = build({ loadFailed: true, onRetry });
    expect(kinds(rows)).toEqual(['sectionHeader', 'error']);
    const error = rows[1];
    expect(error).toMatchObject({ title: 'Couldn’t load gyms', retryLabel: 'Try again' });
    if (error.kind === 'error') {
      error.onRetry();
    }
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps the gyms on screen when a refresh fails (the status pill says so)', () => {
    expect(kinds(build({ loadFailed: true, gyms: [makeGym('a')] }))).toEqual(['sectionHeader', 'gym']);
  });

  it('uses the address as the subtitle, or leaves the line out', () => {
    const [withAddress, without] = gymRows(
      build({ gyms: [makeGym('withAddr', { address: ' 12 Crag St ' }), makeGym('noAddr')] }),
    );
    expect(withAddress.subtitle).toBe('12 Crag St');
    expect(without.subtitle).toBeNull();
  });

  it('puts each gym’s distance on its row', () => {
    const distanceFor = (gym: FinderGym) => (gym.uuid === 'near' ? '800 m' : null);
    const [near, noOrigin] = gymRows(build({ gyms: [makeGym('near'), makeGym('far')], distanceFor }));
    expect(near.distance).toBe('800 m');
    expect(noOrigin.distance).toBeNull();
  });

  it('gives the expanded gym its roster and record, and a folded gym neither', () => {
    const roster = [makeBoard('b1')];
    const detail = { uuid: 'g1', canClaim: true } as unknown as Gym;
    const [expanded, folded] = gymRows(
      build({
        gyms: [makeGym('g1'), makeGym('g2')],
        expandedGymUuid: 'g1',
        expandedGymBoards: roster,
        expandedGymDetail: detail,
        selectedId: 'g1',
      }),
    );
    expect(expanded).toMatchObject({ expanded: true, selected: true, boards: roster, detail });
    expect(folded).toMatchObject({ expanded: false, selected: false, boards: [], detail: null });
  });

  it('flags only the expanded gym as pending while its roster has not settled', () => {
    const rows = build({ gyms: [makeGym('g1'), makeGym('g2')], expandedGymUuid: 'g1', expandedGymBoardsPending: true });
    expect(gymRows(rows).map((row) => row.boardsPending)).toEqual([true, false]);
  });

  it('says when the page holds only the closest of more gyms', () => {
    const gyms = [makeGym('a'), makeGym('b')];
    expect(build({ gyms, truncatedTotal: 112 }).at(-1)).toEqual({
      kind: 'notice',
      key: 'truncated',
      label: 'Showing the 2 closest of 112',
    });
    expect(kinds(build({ gyms, truncatedTotal: null }))).not.toContain('notice');
    expect(kinds(build({ gyms, truncatedTotal: 2 }))).not.toContain('notice');
    expect(kinds(build({ truncatedTotal: 112 }))).not.toContain('notice');
  });

  it('keys every row uniquely so FlashList can track them', () => {
    const keys = build({ gyms: [makeGym('g1'), makeGym('g2')], truncatedTotal: 80 }).map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('findRowIndex', () => {
  it('locates a row by key and returns -1 when absent', () => {
    const rows = build({ gyms: [makeGym('g1')] });
    expect(rows[findRowIndex(rows, 'gym:g1')].key).toBe('gym:g1');
    expect(findRowIndex(rows, 'gym:missing')).toBe(-1);
  });
});

describe('gymMapMarkers', () => {
  it('pins every gym with coordinates, in list order, and skips the rest', () => {
    const noPin = makeGym('nopin', { latitude: null, longitude: null });
    expect(gymMapMarkers([makeGym('a'), noPin, makeGym('b', { latitude: 3, longitude: 4 })])).toEqual([
      { id: 'a', latitude: 1, longitude: 2, name: 'Gym a' },
      { id: 'b', latitude: 3, longitude: 4, name: 'Gym b' },
    ]);
  });
});

describe('boardTypesFromSummaries', () => {
  it('lists each type once, in summary order', () => {
    const gym = makeGym('g', {
      boardSummaries: [
        { boardType: 'kilter', angle: 40 },
        { boardType: 'kilter', angle: 45 },
        { boardType: 'moonboard', angle: 40 },
      ],
    });
    expect(boardTypesFromSummaries(gym)).toEqual(['kilter', 'moonboard']);
  });
});

describe('filterBoardsByChips', () => {
  const kilter = makeBoard('k', { boardType: 'kilter', layoutId: 1, sizeId: 10 });
  const tension = makeBoard('t', { boardType: 'tension', layoutId: 2, sizeId: 20 });

  it('keeps everything for an empty filter', () => {
    expect(filterBoardsByChips([kilter, tension], {})).toEqual([kilter, tension]);
  });

  it('narrows by board type, layout and size', () => {
    expect(filterBoardsByChips([kilter, tension], { boardTypes: ['kilter'] })).toEqual([kilter]);
    expect(filterBoardsByChips([kilter, tension], { layoutIds: [2] })).toEqual([tension]);
    expect(filterBoardsByChips([kilter, tension], { sizeIds: [10, 20], boardTypes: ['tension'] })).toEqual([tension]);
  });
});
