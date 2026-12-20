import { describe, expect, it } from 'vitest';
import {
  createPlaylistSuggestionSource,
  withPlaylistTrackResume,
  type Climb,
  type ClimbQueueItem,
} from '@boardsesh/queue';
import type { ActiveBoardForCompatibility } from '@boardsesh/board-config';
import { selectNextQueueItemWithSuggestions } from '../queue-navigation';
import { projectUpNext, resolveThenFromListItems } from '../queue-sheet-walk';

const KILTER: ActiveBoardForCompatibility = { boardName: 'kilter', layoutId: 1 };

function climb(uuid: string, board: { boardType?: string; layoutId?: number } = {}): Climb {
  return { uuid, name: uuid, ...board } as Climb;
}

function entry(uuid: string, entryClimb: Climb): ClimbQueueItem {
  return { uuid, climb: entryClimb };
}

function walked(uuid: string, entryClimb: Climb): ClimbQueueItem {
  return { ...entry(uuid, entryClimb), suggested: true };
}

const LIST = ['s1', 's2', 's3', 's4', 's5', 's6'].map((uuid) => climb(uuid));
const [S1, S2, S3, S4, S5] = LIST;

function projects(activatedClimb: Climb, climbs = LIST) {
  return createPlaylistSuggestionSource({
    playlistUuid: 'projects',
    activatedClimb,
    climbs,
    boardKey: 'kilter:1:10:1',
    label: 'Projects',
  });
}

const climbUuids = (items: readonly ClimbQueueItem[]) => items.map((item) => item.climb.uuid);

describe('Up next before the list resumes', () => {
  it('keeps a legacy swipe or saved Play next editable, but counts the manual pick first (#7250)', () => {
    const current = walked('now', S1);
    const queue = [current, walked('legacy', S2), entry('manual', climb('x1'))];
    const source = projects(S1);
    expect(selectNextQueueItemWithSuggestions(queue, current, source).item).toBe(queue[2]);
    expect(projectUpNext(queue, current, source)).toEqual({ count: 1, skipped: new Map([[1, 'list']]) });
    expect(climbUuids(resolveThenFromListItems(queue, current, source))).toEqual(['s2', 's3', 's4', 's5', 's6']);
    expect(queue.map(({ uuid }) => uuid)).toEqual(['now', 'legacy', 'manual']);
  });

  it('skips only climbs that no wall here can light (#7237)', () => {
    const away = entry('away', climb('x1', { boardType: 'tension', layoutId: 9 }));
    const queue = [walked('history', S2), away, entry('manual', S1)];
    const board = { activeConfig: KILTER, historyCount: 1 };
    expect(projectUpNext(queue, null, null, board)).toEqual({ count: 1, skipped: new Map([[1, 'incompatible']]) });
    expect(projectUpNext(queue, null, null, { ...board, isReachable: () => true }).count).toBe(2);
  });

  it('starts skipping list entries only after reaching the list, even when reordered', () => {
    const current = entry('now', climb('x1'));
    const first = walked('first', S1);
    const second = walked('second', S2);
    const source = projects(S1);
    expect(projectUpNext([current, second, first], current, source).skipped).toEqual(new Map([[2, 'list']]));
    expect(projectUpNext([first, second], first, null).count).toBe(1);
  });
});

describe('reusing History from a mixed-board list', () => {
  const foreign = { boardType: 'tension', layoutId: 9 };
  const current = entry('now', { ...S2, ...foreign });
  const third = walked('third', S3);
  const fourth = walked('fourth', S4);
  const fifth = walked('fifth', S5);

  it.each([
    { history: [third], future: fourth },
    { history: [fourth, entry('third', { ...S3, ...foreign })], future: fifth },
    { history: [third], future: entry('manual', { ...S4, ...foreign }) },
  ])('counts the exact $future.uuid entry after stepping through History', ({ history, future }) => {
    const queue = [...history, current, future];
    const expectedSteps = [...history].reverse().concat(future);
    const source = projects(current.climb, [current.climb, ...expectedSteps.map((step) => step.climb)]);
    let from = current;
    for (const target of expectedSteps) {
      const { item } = selectNextQueueItemWithSuggestions(queue, from, source, KILTER);
      expect(item).toBe(target);
      from = target;
    }
    expect(projectUpNext(queue, current, source, { activeConfig: KILTER })).toEqual({ count: 1, skipped: new Map() });
  });

  it('stops at the first repeat when stepping back exposes a playable manual pick', () => {
    const pick = entry('manual', S3);
    const queue = [fourth, pick, current, fifth];
    const source = projects(current.climb, [current.climb, S3, S4, S5]);
    expect(selectNextQueueItemWithSuggestions(queue, current, source, KILTER).item).toBe(pick);
    expect(selectNextQueueItemWithSuggestions(queue, pick, source, KILTER).item).toBe(fourth);
    expect(selectNextQueueItemWithSuggestions(queue, fourth, source, KILTER).item).toBe(pick);
    expect(projectUpNext(queue, current, source, { activeConfig: KILTER })).toEqual({
      count: 0,
      skipped: new Map([[3, 'list']]),
    });
  });
});

describe('queued list neighbours', () => {
  const first = walked('first', S1);
  const second = walked('second', S2);
  const third = walked('third', S3);
  const manual = entry('manual', climb('x'));
  const away = entry('away', climb('away', { boardType: 'tension', layoutId: 9 }));
  const otherCopy = walked('old', S2);

  it('stops when a backward neighbour puts a previously played pick ahead again', () => {
    const fourth = walked('fourth', S4);
    const pick = entry('second-pick', S2);
    const queue = [first, fourth, third, pick];
    const source = projects(S1);
    expect(selectNextQueueItemWithSuggestions(queue, first, source).item).toBe(pick);
    expect(selectNextQueueItemWithSuggestions(queue, pick, source).item).toBe(third);
    expect(selectNextQueueItemWithSuggestions(queue, third, source).item).toBe(pick);
    expect(projectUpNext(queue, first, source)).toEqual({ count: 2, skipped: new Map([[1, 'list']]) });
  });

  it.each([
    { queue: [first, second, third], current: first, expected: ['second', 'third'] },
    { queue: [first, manual, second], current: first, expected: ['manual', 'second'] },
    { queue: [first, second], current: null, expected: ['first', 'second'] },
    { queue: [first, second, manual], current: first, expected: ['manual'] },
    { queue: [first, otherCopy, manual, second], current: first, expected: ['manual', 'second'] },
    { queue: [first, away, second], current: first, expected: ['second'] },
  ])('keeps only the queue entries Next actually reuses ($expected)', ({ queue, current, expected }) => {
    let from: ClimbQueueItem | null = current;
    let source = projects(S1);
    const projection = projectUpNext(queue, current, source, { activeConfig: KILTER });
    const played: string[] = [];
    for (let step = 0; step < queue.length; step += 1) {
      const { item, trackResume } = selectNextQueueItemWithSuggestions(queue, from, source, KILTER);
      if (!item || !queue.includes(item)) {
        break;
      }
      if (trackResume !== undefined) {
        source = withPlaylistTrackResume(source, trackResume, from?.uuid);
      }
      played.push(item.uuid);
      from = item;
    }
    expect(played).toEqual(expected);
    expect(projection.count).toBe(expected.length);
    expect(
      queue.filter((item, index) => item !== current && !projection.skipped.has(index)).map(({ uuid }) => uuid),
    ).toEqual(expected);
  });
});
