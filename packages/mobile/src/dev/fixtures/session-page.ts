import type { SessionDetail, SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import type { SessionBetaItem } from '../../lib/climb-videos/session-page-videos';
import {
  STORY_USER_ID,
  STORY_WORKOUT,
  storyDetailTicks,
} from '../../components/session/workout/workout-story-fixtures';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';
import { theirVideo } from './videos';

// Sessions for the page of one: with a crew and videos, and without either.

const START = Date.parse('2026-10-26T17:30:00.000Z');
const GRADES = {
  V1: { name: '5/V1', id: 13 },
  V2: { name: '5+/V2', id: 15 },
  V3: { name: '6a/V3', id: 16 },
  V4: { name: '6b/V4', id: 18 },
  V5: { name: '6c/V5', id: 20 },
  V6: { name: '7a/V6', id: 22 },
  V7: { name: '7a+/V7', id: 23 },
} as const;

type Log = {
  who?: number;
  climb: number;
  name: string;
  grade: keyof typeof GRADES;
  status?: 'flash' | 'send' | 'attempt';
  tries?: number;
  comment?: string;
  isMirror?: boolean;
  marks?: Pick<SessionDetailTick, 'isBenchmark' | 'characteristics'>;
};

const person = (displayName: string | null, index: number) => ({
  userId: `story-climber-${index}`,
  displayName,
  avatarUrl: null,
});
type Person = ReturnType<typeof person>;
const CREW = ['Sam', 'Robin', 'Kim'].map(person);

function tickOf(people: readonly Person[], log: Log, index: number): SessionDetailTick {
  const { frames } = STORY_CLIMBS[log.climb % STORY_CLIMBS.length];
  return {
    uuid: `story-log-${index}`,
    userId: people[log.who ?? 0].userId,
    climbUuid: `story-climb-${log.climb}`,
    climbName: log.name,
    boardType: STORY_BOARD.boardType,
    layoutId: STORY_BOARD.layoutId,
    renderBoard: {
      layoutId: STORY_BOARD.layoutId,
      sizeId: STORY_BOARD.sizeId,
      setIds: STORY_BOARD.setIds.split(',').map(Number),
    },
    angle: STORY_BOARD.angle,
    status: log.status ?? 'send',
    attemptCount: log.tries ?? 1,
    difficulty: GRADES[log.grade].id,
    difficultyName: GRADES[log.grade].name,
    quality: null,
    isMirror: log.isMirror ?? false,
    isBenchmark: false,
    isNoMatch: false,
    comment: log.comment ?? null,
    frames,
    setterUsername: null,
    climbedAt: new Date(START + index * 7 * 60_000).toISOString(),
    upvotes: 0,
    ...log.marks,
  };
}

const sessionOf = (people: readonly Person[], logs: readonly Log[], changes?: Partial<SessionDetail>) =>
  sessionOfTicks(
    people,
    logs.map((log, index) => tickOf(people, log, index)),
    changes,
  );

/** `ticks` are in the order climbed. */
function sessionOfTicks(
  people: readonly Person[],
  ticks: readonly SessionDetailTick[],
  changes: Partial<SessionDetail> = {},
) {
  const count = (of: readonly SessionDetailTick[], status: string) =>
    of.filter((tick) => tick.status === status).length;
  const numbers = (of: readonly SessionDetailTick[]) => ({
    sends: count(of, 'send') + count(of, 'flash'),
    flashes: count(of, 'flash'),
    attempts: of.reduce((total, { attemptCount }) => total + attemptCount, 0),
  });
  const participants: SessionFeedParticipant[] = people.map((climber) => ({
    ...climber,
    ...numbers(ticks.filter(({ userId }) => userId === climber.userId)),
  }));
  const all = numbers(ticks);
  const sent = ticks.filter(({ status }) => status !== 'attempt');
  const names = Object.values(GRADES).map(({ name }) => name);
  const session: SessionDetail = {
    sessionId: 'story-session',
    sessionType: 'party',
    sessionName: null,
    ownerUserId: people[0].userId,
    participants,
    totalSends: all.sends,
    totalFlashes: all.flashes,
    totalAttempts: all.attempts,
    tickCount: ticks.length,
    gradeDistribution: names.flatMap((grade) => {
      const of = ticks.filter(({ difficultyName }) => difficultyName === grade);
      return of.length > 0
        ? { grade, flash: count(of, 'flash'), send: count(of, 'send'), attempt: count(of, 'attempt') }
        : [];
    }),
    boardTypes: [STORY_BOARD.boardType],
    hardestGrade: names.filter((name) => sent.some(({ difficultyName }) => difficultyName === name)).at(-1) ?? null,
    firstTickAt: new Date(START).toISOString(),
    lastTickAt: new Date(START + 102 * 60_000).toISOString(),
    durationMinutes: 102,
    goal: null,
    notes: null,
    gymName: null,
    // Newest first, as the server lists them.
    ticks: [...ticks].reverse(),
    upvotes: 0,
    downvotes: 0,
    voteScore: 0,
    commentCount: 0,
    ...changes,
  };
  return session;
}

/** The video of a send, by the name of its climb. */
function videoOf(session: SessionDetail, name: string, seconds: number, likes = 0): SessionBetaItem {
  const tick = session.ticks.find(({ climbName, status }) => climbName === name && status !== 'attempt');
  const climber = session.participants.find(({ userId }) => userId === tick?.userId);
  if (!tick || !climber) {
    throw new Error(`No log of ${name}`);
  }
  const video = theirVideo({
    id: tick.uuid,
    logUuid: tick.uuid,
    climb: { ...theirVideo().climb, name, difficulty: tick.difficultyName ?? null },
    climber: { id: climber.userId, displayName: climber.displayName ?? '', avatarUrl: null },
    seconds,
    like: { liked: false, count: likes },
  });
  return { kind: 'video', key: tick.uuid, video, largePosterUrl: null, tick };
}

const CREW_LOGS: readonly Log[] = [
  { who: 1, climb: 0, name: 'Warm Hands', grade: 'V2', status: 'flash' },
  { who: 0, climb: 0, name: 'Warm Hands', grade: 'V2', status: 'flash' },
  { who: 2, climb: 1, name: 'Slab Dog', grade: 'V3', tries: 3 },
  { who: 0, climb: 2, name: 'Left Hand First', grade: 'V6', tries: 5, comment: 'Toe hook at last' },
  { who: 1, climb: 2, name: 'Left Hand First', grade: 'V6', status: 'attempt', tries: 4 },
  {
    who: 1,
    climb: 3,
    name: 'Pocket Change',
    grade: 'V4',
    tries: 2,
    marks: { isBenchmark: true, characteristics: ['no_match'] },
  },
  { who: 2, climb: 4, name: 'Night Shift', grade: 'V5', tries: 6, isMirror: true },
  { who: 0, climb: 4, name: 'Night Shift', grade: 'V5', status: 'flash' },
];
export const CREW_SESSION = sessionOf(CREW, CREW_LOGS, {
  sessionName: 'Monday night',
  gymName: 'The Boulder Barn',
  goal: 'One V6 each',
  notes: 'Robin almost had it. Back on Thursday, earlier this time.',
  upvotes: 4,
  commentCount: 2,
});
export const CREW_BETA = [
  videoOf(CREW_SESSION, 'Left Hand First', 24, 12),
  videoOf(CREW_SESSION, 'Slab Dog', 31),
  videoOf(CREW_SESSION, 'Pocket Change', 71, 3),
];

const OWN_LOGS: readonly Log[] = [
  { climb: 0, name: 'Warm Hands', grade: 'V2', status: 'flash' },
  { climb: 1, name: 'Slab Dog', grade: 'V3', tries: 2 },
  { climb: 2, name: 'Left Hand First', grade: 'V5', tries: 4, comment: 'Toe hook at last' },
  { climb: 3, name: 'Pocket Change', grade: 'V6', status: 'attempt', tries: 7 },
];
export const OWN_SESSION = sessionOf(CREW.slice(0, 1), OWN_LOGS, { gymName: 'The Boulder Barn' });
export const OWN_BETA = [videoOf(OWN_SESSION, 'Left Hand First', 24, 2)];

/** The hardest send on the other side of the board, by someone who is left unnamed. */
export const MIRRORED_SESSION = sessionOf(
  [CREW[0], person(null, 1)],
  [
    { who: 0, climb: 1, name: 'Slab Dog', grade: 'V3' },
    { who: 1, climb: 4, name: 'The long way round to the very top hold', grade: 'V7', tries: 9, isMirror: true },
  ],
);

export const NO_SEND_SESSION = sessionOf(CREW.slice(0, 1), [
  { climb: 3, name: 'Pocket Change', grade: 'V6', status: 'attempt', tries: 7 },
  { climb: 2, name: 'Left Hand First', grade: 'V5', status: 'attempt', tries: 4 },
]);

const BIG_CREW = Array.from({ length: 20 }, (_, index) =>
  person(index === 4 ? 'Maximiliana Featherstonehaugh' : `Climber ${index + 1}`, index),
);
export const BIG_SESSION = sessionOf(
  BIG_CREW,
  Array.from({ length: 60 }, (_, index) => ({
    who: index % BIG_CREW.length,
    climb: index % STORY_CLIMBS.length,
    name: `Climb ${(index % STORY_CLIMBS.length) + 1}`,
    grade: (['V2', 'V3', 'V4', 'V5', 'V6', 'V7'] as const)[index % 6],
    tries: 1 + (index % 4),
  })),
  {
    sessionName: 'Opening night of the new board, with everyone who helped to build it',
    upvotes: 128,
    commentCount: 41,
  },
);

/** A workout, and a friend who climbed beside it. */
const WORKOUT_CREW = [{ ...CREW[0], userId: STORY_USER_ID }, CREW[1]];
const WORKOUT_TICKS = storyDetailTicks().map((tick) => ({
  ...tick,
  difficultyName: Object.values(GRADES).find(({ id }) => id === tick.difficulty)?.name ?? null,
}));
export { STORY_WORKOUT };
export const WORKOUT_SESSION = sessionOfTicks(
  WORKOUT_CREW,
  [
    ...WORKOUT_TICKS,
    tickOf(WORKOUT_CREW, { who: 1, climb: 2, name: 'Left Hand First', grade: 'V5', tries: 3 }, 30),
    tickOf(WORKOUT_CREW, { who: 1, climb: 3, name: 'Pocket Change', grade: 'V4', status: 'flash' }, 31),
  ],
  { sessionName: 'Tuesday 4x4s', gymName: 'The Boulder Barn', durationMinutes: 74 },
);
export const WORKOUT_BETA = [
  videoOf(WORKOUT_SESSION, 'Heel Yeah', 38, 3),
  videoOf(WORKOUT_SESSION, 'Left Hand First', 24),
];
