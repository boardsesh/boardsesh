import { describe, expect, it } from 'vite-plus/test';
import { deriveWorkoutStages, type SessionWorkoutPlan } from '@boardsesh/workout-summary';
import { englishSessionT } from '../export-workout';
import {
  buildCardWorkoutBlocks,
  describeCardBoardConfig,
  notableClimbKey,
  publicBoardIdentity,
  selectNotableAscent,
  workoutPlaceOfTick,
  type CardBoardRow,
  type NotableHistory,
  type NotableTickCandidate,
} from '../session-card-model';

let clock = 0;
function tick(overrides: Partial<NotableTickCandidate> & { climbUuid: string }): NotableTickCandidate {
  clock += 1;
  return {
    tickUuid: `tick-${clock}`,
    boardType: 'kilter',
    angle: 40,
    status: 'send',
    attemptCount: 1,
    difficulty: 16,
    climbedAt: `2026-12-05 10:${String(clock).padStart(2, '0')}:00`,
    featurable: true,
    ...overrides,
  };
}

const noHistory: NotableHistory = {
  priorBestDifficultyByBoardType: new Map(),
  earlierTriedClimbs: new Set(),
  earlierSentClimbs: new Set(),
  earlierTriesByClimb: new Map(),
};

describe('selectNotableAscent', () => {
  it('puts a new personal best ahead of a harder-looking project and the hardest send', () => {
    const personalBest = tick({ climbUuid: 'pb', difficulty: 20 });
    const project = tick({ climbUuid: 'project', difficulty: 18 });
    const history: NotableHistory = {
      priorBestDifficultyByBoardType: new Map([['kilter', 19]]),
      earlierTriedClimbs: new Set([notableClimbKey(project)]),
      earlierSentClimbs: new Set(),
      earlierTriesByClimb: new Map([[notableClimbKey(project), 4]]),
    };
    expect(selectNotableAscent([project, personalBest], history)).toMatchObject({
      reason: 'personalBest',
      tick: { climbUuid: 'pb' },
    });
  });

  it('never calls a first-ever send a new high point', () => {
    const only = tick({ climbUuid: 'first', difficulty: 20 });
    expect(selectNotableAscent([only], noHistory)?.reason).toBe('hardest');
  });

  it('compares personal bests per board type', () => {
    const tension = tick({ climbUuid: 'tension', boardType: 'tension', difficulty: 18 });
    const history: NotableHistory = {
      ...noHistory,
      priorBestDifficultyByBoardType: new Map([
        ['kilter', 15],
        ['tension', 22],
      ]),
    };
    expect(selectNotableAscent([tension], history)?.reason).toBe('hardest');
  });

  it('features a project sent, with every try it took across sessions, ahead of a harder repeat', () => {
    const fallOne = tick({ climbUuid: 'project', status: 'attempt', attemptCount: 5, difficulty: 18 });
    const projectSend = tick({ climbUuid: 'project', attemptCount: 3, difficulty: 18 });
    const repeat = tick({ climbUuid: 'repeat', difficulty: 21 });
    const history: NotableHistory = {
      priorBestDifficultyByBoardType: new Map([['kilter', 24]]),
      earlierTriedClimbs: new Set([notableClimbKey(projectSend), notableClimbKey(repeat)]),
      earlierSentClimbs: new Set([notableClimbKey(repeat)]),
      earlierTriesByClimb: new Map([
        [notableClimbKey(projectSend), 11],
        [notableClimbKey(repeat), 2],
      ]),
    };
    expect(selectNotableAscent([fallOne, projectSend, repeat], history)).toMatchObject({
      reason: 'projectSent',
      tick: { climbUuid: 'project' },
      tries: 19,
    });
  });

  it('breaks a hardest-send tie by flash, then by most tries', () => {
    const send = tick({ climbUuid: 'send', attemptCount: 6 });
    const flash = tick({ climbUuid: 'flash', status: 'flash' });
    expect(selectNotableAscent([send, flash], noHistory)).toMatchObject({
      reason: 'flash',
      tick: { climbUuid: 'flash' },
    });

    const fewTries = tick({ climbUuid: 'few', attemptCount: 2 });
    const manyTries = tick({ climbUuid: 'many', attemptCount: 7 });
    expect(selectNotableAscent([manyTries, fewTries], noHistory)).toMatchObject({
      reason: 'hardest',
      tick: { climbUuid: 'many' },
      tries: 7,
    });
  });

  it('features the most-tried climb when nothing was sent', () => {
    const hard = tick({ climbUuid: 'hard', status: 'attempt', attemptCount: 3, difficulty: 24 });
    const tried = tick({ climbUuid: 'tried', status: 'attempt', attemptCount: 4, difficulty: 18 });
    const triedAgain = tick({ climbUuid: 'tried', status: 'attempt', attemptCount: 2, difficulty: 18 });
    expect(selectNotableAscent([hard, tried, triedAgain], noHistory)).toMatchObject({
      reason: 'projecting',
      tick: { climbUuid: 'tried' },
      tries: 6,
    });
  });

  it('only draws published climbs, and features nothing when every send is private', () => {
    const draft = tick({ climbUuid: 'draft', difficulty: 25, featurable: false });
    const published = tick({ climbUuid: 'published', difficulty: 16 });
    expect(selectNotableAscent([draft, published], noHistory)?.tick.climbUuid).toBe('published');

    const privateOnly = tick({ climbUuid: 'private', difficulty: 25, featurable: false });
    const attempt = tick({ climbUuid: 'attempt', status: 'attempt', attemptCount: 9 });
    expect(selectNotableAscent([privateOnly, attempt], noHistory)).toBeNull();
  });

  it('ranks a send with no grade below a graded one', () => {
    const ungraded = tick({ climbUuid: 'ungraded', difficulty: null, attemptCount: 9 });
    const graded = tick({ climbUuid: 'graded', difficulty: 10 });
    expect(selectNotableAscent([ungraded, graded], noHistory)?.tick.climbUuid).toBe('graded');
  });
});

describe('publicBoardIdentity', () => {
  const gym = { name: 'Startup Climbing Gym', isPublic: true, isListed: true, deletedAt: null };
  const board: CardBoardRow = {
    name: 'Startup Kilter Board',
    ownerId: 'gym-owner',
    isPublic: true,
    isUnlisted: false,
    hideLocation: false,
    deletedAt: null,
    sprayWallHidden: false,
    gym,
  };

  it('names a public, listed board and its public gym', () => {
    expect(publicBoardIdentity(board, 'climber')).toEqual({
      boardName: 'Startup Kilter Board',
      gymName: 'Startup Climbing Gym',
    });
  });

  it("drops both for someone else's private, unlisted or deleted board", () => {
    for (const hidden of [{ isPublic: false }, { isUnlisted: true }, { deletedAt: new Date() }]) {
      expect(publicBoardIdentity({ ...board, ...hidden }, 'climber')).toEqual({ boardName: null, gymName: null });
    }
  });

  it("names the climber's own private board", () => {
    expect(publicBoardIdentity({ ...board, ownerId: 'climber', isPublic: false, gym: null }, 'climber')).toEqual({
      boardName: 'Startup Kilter Board',
      gymName: null,
    });
  });

  it('hides the gym when the board hides its location or the gym is private, unlisted or gone', () => {
    const variants: CardBoardRow[] = [
      { ...board, hideLocation: true },
      { ...board, gym: { ...gym, isPublic: false } },
      { ...board, gym: { ...gym, isListed: false } },
      { ...board, gym: { ...gym, deletedAt: new Date() } },
    ];
    for (const variant of variants) {
      expect(publicBoardIdentity(variant, 'climber')).toEqual({ boardName: 'Startup Kilter Board', gymName: null });
    }
  });

  it('says nothing for a spray wall an admin hid, even to its owner', () => {
    expect(publicBoardIdentity({ ...board, sprayWallHidden: true }, 'climber')).toEqual({
      boardName: null,
      gymName: null,
    });
    expect(publicBoardIdentity({ ...board, ownerId: 'climber', sprayWallHidden: true }, 'climber')).toEqual({
      boardName: null,
      gymName: null,
    });
  });

  it('says nothing without a board row', () => {
    expect(publicBoardIdentity(null, 'climber')).toEqual({ boardName: null, gymName: null });
  });
});

describe('describeCardBoardConfig', () => {
  it('leads with the brand, then the layout model and a compact size', () => {
    expect(describeCardBoardConfig('kilter', { layoutId: 1, sizeId: 10, setIds: [1, 20] }, 40)).toBe(
      'Kilter · Original 12×12 · 40°',
    );
  });

  it('keeps a layout that names a model number whole', () => {
    expect(describeCardBoardConfig('moonboard', { layoutId: 2, sizeId: 1, setIds: [1] }, 40)).toBe(
      'MoonBoard 2016 · 40°',
    );
  });

  it('falls back to the brand for a board the catalogue does not hold', () => {
    expect(describeCardBoardConfig('spray', { layoutId: 999_999, sizeId: 1, setIds: [] }, 30)).toBe('Spray wall · 30°');
    expect(describeCardBoardConfig('kilter', null, null)).toBe('Kilter');
  });
});

describe('workout blocks', () => {
  const plan: SessionWorkoutPlan = {
    version: 1,
    stages: [
      { id: 'w', kind: 'warmUp', items: [{ queueItemUuid: 'q-w1', climbUuid: 'w1', angle: 40 }] },
      {
        id: 'f',
        kind: 'fourByFour',
        targetGrade: 18,
        pacing: { mode: 'afterTick', restSeconds: 60, repsPerSet: 4 },
        items: [
          { queueItemUuid: 'q-f1', climbUuid: 'f1', angle: 40 },
          { queueItemUuid: 'q-f2', climbUuid: 'f2', angle: 40 },
        ],
      },
    ],
  };
  const ticks = [
    { uuid: 't1', climbUuid: 'w1', angle: 40, status: 'flash' as const, climbedAt: '2026-12-05 10:00:00' },
    { uuid: 't2', climbUuid: 'f1', angle: 40, status: 'send' as const, climbedAt: '2026-12-05 10:01:00' },
    { uuid: 't3', climbUuid: 'f1', angle: 40, status: 'attempt' as const, climbedAt: '2026-12-05 10:02:00' },
    { uuid: 't4', climbUuid: 'f1', angle: 40, status: 'send' as const, climbedAt: '2026-12-05 10:03:00' },
  ];
  const derived = deriveWorkoutStages(plan, [], ticks);
  const difficulties = new Map<string, number | null>([
    ['t1', 12],
    ['t2', 18],
    ['t3', 18],
    ['t4', 18],
  ]);
  const blocks = buildCardWorkoutBlocks(derived, (difficulty) => `V${difficulty - 14}`, difficulties, englishSessionT);

  it('marks each rep, then pads a set with the reps nobody logged', () => {
    expect(blocks[0]).toMatchObject({ kind: 'warmUp', isWarmUp: true, repsPerSet: null, title: 'Warm-up' });
    expect(blocks[0].climbs).toEqual([{ grade: 'V-2', difficulty: 12, reps: ['flash'] }]);
    expect(blocks[1]).toMatchObject({ kind: 'fourByFour', title: '4x4 at V4', repsPerSet: 4, targetGrade: 'V4' });
    expect(blocks[1].climbs).toEqual([
      { grade: 'V4', difficulty: 18, reps: ['send', 'attempt', 'send', 'unlogged'] },
      { grade: null, difficulty: null, reps: ['unlogged', 'unlogged', 'unlogged', 'unlogged'] },
    ]);
  });

  it('keeps at most 24 reps of a set that planned more, and still says the planned count', () => {
    const longPlan: SessionWorkoutPlan = {
      version: 1,
      stages: [
        {
          id: 'long',
          kind: 'fourByFour',
          targetGrade: 18,
          pacing: { mode: 'afterTick', restSeconds: 60, repsPerSet: 30 },
          items: [{ queueItemUuid: 'q-l1', climbUuid: 'l1', angle: 40 }],
        },
      ],
    };
    const longTicks = Array.from({ length: 28 }, (_unused, index) => ({
      uuid: `l-${index}`,
      climbUuid: 'l1',
      angle: 40,
      status: 'send' as const,
      climbedAt: `2026-12-05 10:${String(index).padStart(2, '0')}:00`,
    }));
    const longDerived = deriveWorkoutStages(longPlan, [], longTicks);
    const [longBlock] = buildCardWorkoutBlocks(longDerived, () => 'V4', new Map(), englishSessionT);
    expect(longBlock.repsPerSet).toBe(24);
    for (const climb of longBlock.climbs) {
      expect(climb.reps.length).toBeLessThanOrEqual(24);
    }
    expect(workoutPlaceOfTick(longDerived, [longBlock], 'l-3')).toMatch(/of 30 reps$/);
  });

  it('says where a tick sits in the workout', () => {
    expect(workoutPlaceOfTick(derived, blocks, 't4')).toBe('4x4 set 1, 2 of 4 reps');
    expect(workoutPlaceOfTick(derived, blocks, 't1')).toBe('warm-up climb 1 of 1');
    expect(workoutPlaceOfTick(derived, blocks, 'off-plan')).toBeNull();
  });
});
