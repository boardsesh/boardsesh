import { and, eq, exists, or } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { getSessionHealthExport, type SessionHealthExportRecord } from '@boardsesh/db/queries';
import { boardSessions, boardseshTicks } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { sessionTickVisibleCondition } from '../graphql/resolvers/shared/activity-privacy';
import { canAccessResource } from '../services/privacy';
import { utcIsoToLocalWallClock } from '../utils/timezone';
import { loadExportWorkout, type ExportWorkout, type LoadedExportWorkout } from './export-workout';
import {
  loadCardBoardRow,
  loadCardTickFacts,
  loadNotableHistory,
  loadSessionBoardId,
  resolveCardRenderBoard,
  type CardTickFacts,
} from './session-card-facts';
import {
  MAX_CARD_BLOCK_CLIMBS,
  MAX_CARD_CLIMB_REPS,
  MAX_CARD_WORKOUT_BLOCKS,
  describeCardBoardConfig,
  publicBoardIdentity,
  selectNotableAscent,
  type CardWorkoutBlock,
  type FeaturedReason,
  type NotableAscent,
  type NotableHistory,
  type NotableTickCandidate,
} from './session-card-model';
import type { SessionActivityInput } from './types';

export { renderPersonalSessionCard } from './session-card';

export type PersonalSessionExportSummary = {
  sessionId: string;
  boardLabel: string;
  startedAt: string;
  durationSeconds: number;
  sends: number;
  flashes: number;
  /** All logged tries, including tries that ended in a send. */
  attempts: number;
  hardestClimb: { name: string; grade: string } | null;
  gradeDistribution: { grade: string; count: number }[];
  workout: ExportWorkout | null;
  /**
   * Card v2 fields. Optional so a snapshot stored before them still parses and
   * still draws the first card layout: nothing is ever backfilled from the
   * live session.
   */
  board?: SessionCardBoard | null;
  featured?: SessionCardFeatured | null;
  workoutBlocks?: CardWorkoutBlock[] | null;
  /** Every send, easy to hard, as grade dots (no names). At most `MAX_CARD_SEND_DOTS`. */
  sendDots?: SessionCardSendDot[];
  /** Sends logged outside the workout, easy to hard, at most `MAX_CARD_SEND_DOTS`. */
  freeSends?: SessionCardSendDot[];
  /** How many sends were outside the workout, even past the dots kept. */
  freeSendCount?: number;
};

/** The board the featured climb was on, in the words a public post may carry. */
export type SessionCardBoard = {
  boardType: string;
  /** "Kilter · Original 12×12 · 40°". */
  configLine: string;
  /** `user_boards.name`, only under `publicBoardIdentity`'s rule. */
  boardName: string | null;
  gymName: string | null;
  /** Other boards the climber logged on in this session. */
  otherBoardCount: number;
};

/** The one climb the card draws: one board, one climb's holds. */
export type SessionCardFeatured = {
  reason: FeaturedReason;
  name: string;
  /** The logged grade label ("6b/V4"), or null when it has none. */
  grade: string | null;
  tries: number;
  /** "4x4 set 3, 3 of 4 reps" when the climb was part of the workout. */
  workoutPlace: string | null;
  /** Ids, not pixels: re-rendered at preview time. Null draws no board. */
  art: SessionCardArt | null;
};

export type SessionCardArt = {
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: number[];
  angle: number;
  frames: string;
  mirrored: boolean;
};

export type SessionCardSendDot = { grade: string | null; flash: boolean };

export const MAX_CARD_SEND_DOTS = 30;

/** An immutable, JSON-safe export. No names, notes or identifiers from the crew. */
export type PersonalSessionExportSnapshot = {
  activity: SessionActivityInput;
  summary: PersonalSessionExportSummary;
};

/** Validation/access failures are terminal; database/workout failures can retry before dispatch. */
export class PersonalSessionExportError extends Error {
  readonly retryable: boolean;

  /** `message` reaches the client: keep it fixed, and put the underlying failure in `cause`. */
  constructor(message: string, retryable = false, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PersonalSessionExportError';
    this.retryable = retryable;
  }
}

const nonNegativeCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Match exportText's code-point limits without rejecting astral characters as two letters. */
const boundedUnicodeText = (maximum: number) =>
  z
    .string()
    .max(maximum * 2)
    .refine((text) => Array.from(text).length <= maximum);
const repMarkSchema = z.enum(['send', 'flash', 'attempt', 'unlogged']);
const sendDotSchema = z.object({ grade: boundedUnicodeText(32).nullable(), flash: z.boolean() });
const cardBoardSchema = z.object({
  boardType: z.string().min(1).max(32),
  configLine: boundedUnicodeText(160),
  boardName: boundedUnicodeText(120).nullable(),
  gymName: boundedUnicodeText(160).nullable(),
  otherBoardCount: nonNegativeCount.max(1000),
});
const cardFeaturedSchema = z.object({
  reason: z.enum(['personalBest', 'projectSent', 'flash', 'hardest', 'projecting']),
  name: boundedUnicodeText(160),
  grade: boundedUnicodeText(32).nullable(),
  tries: nonNegativeCount.max(100_000),
  workoutPlace: boundedUnicodeText(120).nullable(),
  art: z
    .object({
      boardName: z.string().min(1).max(32),
      layoutId: z.number().int().nonnegative().max(1_000_000),
      sizeId: z.number().int().nonnegative().max(1_000_000),
      setIds: z.array(z.number().int().nonnegative().max(1_000_000)).max(16),
      angle: z.number().int().min(-90).max(90),
      frames: z
        .string()
        .max(4000)
        .regex(/^(p\d+r\d+)*$/),
      mirrored: z.boolean(),
    })
    .nullable(),
});
const cardWorkoutBlockSchema = z.object({
  kind: z.string().min(1).max(64),
  title: boundedUnicodeText(120),
  kindName: boundedUnicodeText(64),
  targetGrade: boundedUnicodeText(32).nullable(),
  isWarmUp: z.boolean(),
  isCoolDown: z.boolean(),
  repsPerSet: z.number().int().positive().max(MAX_CARD_CLIMB_REPS).nullable(),
  climbs: z
    .array(
      z.object({
        grade: boundedUnicodeText(32).nullable(),
        difficulty: z.number().int().nullable(),
        reps: z.array(repMarkSchema).max(MAX_CARD_CLIMB_REPS),
      }),
    )
    .max(MAX_CARD_BLOCK_CLIMBS),
});
const personalSnapshotSchema = z.object({
  activity: z.object({
    name: boundedUnicodeText(240).min(1),
    description: boundedUnicodeText(10_000),
    startDateLocal: z.string().min(10).max(64),
    elapsedSeconds: nonNegativeCount.positive(),
  }),
  summary: z.object({
    sessionId: z.string().min(1).max(256),
    boardLabel: boundedUnicodeText(160),
    startedAt: z.string().min(10).max(64),
    durationSeconds: nonNegativeCount.positive(),
    sends: nonNegativeCount,
    flashes: nonNegativeCount,
    attempts: nonNegativeCount,
    hardestClimb: z.object({ name: boundedUnicodeText(160), grade: boundedUnicodeText(32) }).nullable(),
    gradeDistribution: z.array(z.object({ grade: boundedUnicodeText(32), count: nonNegativeCount })).max(128),
    workout: z.object({ title: boundedUnicodeText(120), line: boundedUnicodeText(1200) }).nullable(),
    board: cardBoardSchema.nullable().optional(),
    featured: cardFeaturedSchema.nullable().optional(),
    workoutBlocks: z.array(cardWorkoutBlockSchema).max(MAX_CARD_WORKOUT_BLOCKS).nullable().optional(),
    sendDots: z.array(sendDotSchema).max(MAX_CARD_SEND_DOTS).optional(),
    freeSends: z.array(sendDotSchema).max(MAX_CARD_SEND_DOTS).optional(),
    freeSendCount: nonNegativeCount.optional(),
  }),
});

/** Fail closed on an old or malformed stored snapshot; never substitute today's changing totals. */
export function parsePersonalSessionExportSnapshot(snapshot: unknown): PersonalSessionExportSnapshot {
  const parsed = personalSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    throw new PersonalSessionExportError('Saved session export is unavailable');
  }
  return parsed.data;
}

/** Keep user-provided climb names on one bounded line, in the activity and image. */
export function exportText(input: string, maximum = 160): string {
  const normalized = input
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = Array.from(normalized);
  return characters.length > maximum ? `${characters.slice(0, maximum - 1).join('')}…` : normalized;
}

function boardLabelFor(record: SessionHealthExportRecord): string {
  const types = new Set(record.laps.map((lap) => lap.boardType));
  if (types.size > 1) {
    return 'Mixed boards';
  }
  const boardType = record.laps[0]?.boardType ?? record.boardType;
  return boardType && boardType !== 'unknown' ? formatBoardDisplayName(boardType) : 'Board';
}

/** The card v2 fields of a summary, as `composeSessionCard` returns them. */
export type SessionCardFields = Pick<
  PersonalSessionExportSummary,
  'board' | 'featured' | 'workoutBlocks' | 'sendDots' | 'freeSends' | 'freeSendCount'
>;

/** What `buildPersonalSessionExport` needs from the card reads: the v2 fields and the public hardest send. */
export type SessionCardBuild = {
  fields: SessionCardFields;
  /** The hardest send a public post may name (`publicHardestClimb`); null when none may be named. */
  hardestClimb: { climbName: string; grade: string } | null;
};

const isSendStatus = (status: string) => status === 'send' || status === 'flash';

function sendDotsOf(laps: readonly SessionHealthExportRecord['laps'][number][]): SessionCardSendDot[] {
  return laps
    .filter((lap) => isSendStatus(lap.status))
    .map((lap, order) => ({ lap, order }))
    .sort((first, second) => (first.lap.difficulty ?? -1) - (second.lap.difficulty ?? -1) || first.order - second.order)
    .slice(0, MAX_CARD_SEND_DOTS)
    .map(({ lap }) => ({ grade: lap.grade ? exportText(lap.grade, 32) : null, flash: lap.status === 'flash' }));
}

/**
 * Everything the v2 card adds, from facts already read. Pure: the loader does
 * the reads, this decides. The featured climb comes from `selectNotableAscent`
 * over featurable ticks only, and the board words from `publicBoardIdentity`.
 */
export function selectSessionNotable(
  record: SessionHealthExportRecord,
  facts: ReadonlyMap<string, CardTickFacts>,
  history: NotableHistory,
): NotableAscent | null {
  const candidates: NotableTickCandidate[] = record.laps.map((lap) => ({
    tickUuid: lap.tickUuid,
    // Canonical, so a climb logged under an alias meets its own history.
    climbUuid: facts.get(lap.tickUuid)?.canonicalClimbUuid ?? lap.climbUuid,
    boardType: lap.boardType,
    angle: lap.angle ?? 0,
    status: lap.status,
    attemptCount: lap.attemptCount,
    difficulty: lap.difficulty ?? null,
    climbedAt: lap.climbedAt,
    featurable: facts.get(lap.tickUuid)?.featurable === true,
  }));
  return selectNotableAscent(candidates, history);
}

/**
 * The hardest send the activity text may name, from featurable ticks only: the
 * same rule as the board, because the description is as public as the card.
 * The climber's own draft or unlisted climb still counts in every total.
 */
export function publicHardestClimb(
  record: SessionHealthExportRecord,
  facts: ReadonlyMap<string, CardTickFacts>,
): { climbName: string; grade: string } | null {
  let hardest: SessionHealthExportRecord['laps'][number] | null = null;
  for (const lap of record.laps) {
    if (!isSendStatus(lap.status) || !lap.grade || facts.get(lap.tickUuid)?.featurable !== true) {
      continue;
    }
    if (hardest === null || (lap.difficulty ?? -Infinity) > (hardest.difficulty ?? -Infinity)) {
      hardest = lap;
    }
  }
  return hardest && hardest.grade ? { climbName: hardest.climbName || 'Unknown climb', grade: hardest.grade } : null;
}

/** Holds are drawn whole or not at all: a frames string past the stored cap draws no board rather than part of a climb. */
const MAX_CARD_FRAMES_LENGTH = 4000;

export function composeSessionCard(params: {
  record: SessionHealthExportRecord;
  climberId: string;
  facts: ReadonlyMap<string, CardTickFacts>;
  notable: NotableAscent | null;
  workout: LoadedExportWorkout | null;
  /** Where the featured climb is drawn (`resolveCardRenderBoard`); null draws no board. */
  renderBoard: { layoutId: number; sizeId: number; setIds: number[] } | null;
  /** The session's own board, for a featured tick that carries none. */
  sessionBoard: CardTickFacts['board'];
}): SessionCardFields {
  const { record, climberId, facts, notable, workout, renderBoard, sessionBoard } = params;
  const featuredLap = notable ? record.laps.find((lap) => lap.tickUuid === notable.tick.tickUuid) : undefined;
  const featuredFacts = featuredLap ? facts.get(featuredLap.tickUuid) : undefined;
  const lapForBoard = featuredLap ?? record.laps[0];
  const boardType = lapForBoard?.boardType ?? record.boardType;
  const tickBoard = lapForBoard ? facts.get(lapForBoard.tickUuid)?.board : null;
  const boardRow = tickBoard ?? (sessionBoard && sessionBoard.boardType === boardType ? sessionBoard : null);
  const identity = publicBoardIdentity(boardRow, climberId);
  // The words name the board the climber actually climbed; the art may sit on
  // a bigger size of the same layout when that board can't draw the climb.
  const configSource = boardRow
    ? { layoutId: boardRow.layoutId, sizeId: boardRow.sizeId, setIds: parseSetIds(boardRow.setIds) }
    : renderBoard;
  const boardKeys = new Set(
    record.laps.map((lap) => {
      const boardId = facts.get(lap.tickUuid)?.boardId;
      return boardId !== null && boardId !== undefined ? `board:${boardId}` : `type:${lap.boardType}`;
    }),
  );

  const resolveArt = () => {
    if (
      featuredLap &&
      featuredFacts?.frames &&
      renderBoard &&
      featuredFacts.frames.length <= MAX_CARD_FRAMES_LENGTH &&
      /^(p\d+r\d+)+$/.test(featuredFacts.frames)
    ) {
      return {
        boardName: featuredLap.boardType,
        layoutId: renderBoard.layoutId,
        sizeId: renderBoard.sizeId,
        setIds: renderBoard.setIds.slice(0, 16),
        angle: featuredLap.angle ?? 0,
        frames: featuredFacts.frames,
        mirrored: featuredFacts.isMirror,
      };
    }
    return null;
  };
  const art = resolveArt();

  const workoutTickUuids = workout ? new Set(workout.tickPlaces.keys()) : new Set<string>();
  const freeSendLaps = record.laps.filter((lap) => isSendStatus(lap.status) && !workoutTickUuids.has(lap.tickUuid));

  return {
    board:
      boardType && boardType !== 'unknown'
        ? {
            boardType,
            configLine: exportText(describeCardBoardConfig(boardType, configSource, lapForBoard?.angle ?? null), 160),
            boardName: identity.boardName ? exportText(identity.boardName, 120) : null,
            gymName: identity.gymName ? exportText(identity.gymName, 160) : null,
            otherBoardCount: Math.min(1000, Math.max(0, boardKeys.size - 1)),
          }
        : null,
    featured:
      notable && featuredLap
        ? {
            reason: notable.reason,
            name: exportText(featuredLap.climbName || 'Unknown climb'),
            grade: featuredLap.grade ? exportText(featuredLap.grade, 32) : null,
            tries: notable.tries,
            workoutPlace: workout?.tickPlaces.get(featuredLap.tickUuid)
              ? exportText(workout.tickPlaces.get(featuredLap.tickUuid)!, 120)
              : null,
            art,
          }
        : null,
    workoutBlocks: workout ? workout.blocks : null,
    sendDots: sendDotsOf(record.laps),
    freeSends: workout ? sendDotsOf(freeSendLaps) : [],
    freeSendCount: workout ? freeSendLaps.length : 0,
  };
}

function parseSetIds(csv: string): number[] {
  return csv
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((setId) => Number.isInteger(setId) && setId > 0);
}

/** Shared personal Health facts become the text and card together, never a group summary. */
export function buildPersonalSessionExport(
  record: SessionHealthExportRecord,
  timezone: string | null,
  workout: ExportWorkout | null,
  card: SessionCardBuild | null = null,
): PersonalSessionExportSnapshot {
  if (!record.startedAt || !record.endedAt) {
    throw new PersonalSessionExportError('Session timestamps are unavailable');
  }
  const startedAtMs = new Date(record.startedAt).getTime();
  const endedAtMs = new Date(record.endedAt).getTime();
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs) || endedAtMs < startedAtMs) {
    throw new PersonalSessionExportError('Session timestamps are invalid');
  }
  const durationSeconds = Math.max(1, Math.round((endedAtMs - startedAtMs) / 1000));
  const gradeCounts = new Map<string, { grade: string; count: number; difficulty: number }>();
  let flashes = 0;
  for (const lap of record.laps) {
    if (lap.status === 'flash') {
      flashes += 1;
    }
    if ((lap.status !== 'send' && lap.status !== 'flash') || !lap.grade) {
      continue;
    }
    const grade = exportText(lap.grade, 32);
    const existing = gradeCounts.get(grade);
    gradeCounts.set(grade, {
      grade,
      count: (existing?.count ?? 0) + 1,
      difficulty: lap.difficulty ?? existing?.difficulty ?? 0,
    });
  }
  const gradeDistribution = [...gradeCounts.values()]
    .sort((first, second) => first.difficulty - second.difficulty || first.grade.localeCompare(second.grade))
    .map(({ grade, count }) => ({ grade, count }));
  // Never `record.hardestClimb`: it can be the climber's own draft or unlisted
  // climb, and this text is public. Without the card reads, name nothing.
  const publicHardest = card?.hardestClimb ?? null;
  const hardestClimb = publicHardest
    ? { name: exportText(publicHardest.climbName), grade: exportText(publicHardest.grade, 32) }
    : null;
  const boardLabel = boardLabelFor(record);
  const safeWorkout = workout ? { title: exportText(workout.title, 120), line: exportText(workout.line, 1200) } : null;
  const summary: PersonalSessionExportSummary = {
    sessionId: record.sessionId,
    boardLabel,
    startedAt: record.startedAt,
    durationSeconds,
    sends: record.totalSends,
    flashes,
    attempts: record.totalAttempts,
    hardestClimb,
    gradeDistribution,
    workout: safeWorkout,
    ...card?.fields,
  };
  // No "Logged with Boardsesh" line until Strava answers whether it may stay
  // (owner decision 2026-12-07; docs/integrations/strava-launch.md).
  const description = [
    safeWorkout?.line,
    hardestClimb ? `Hardest: ${hardestClimb.name} (${hardestClimb.grade})` : null,
    gradeDistribution.length ? gradeDistribution.map(({ grade, count }) => `${grade} ×${count}`).join(', ') : null,
    `${summary.sends} ${summary.sends === 1 ? 'send' : 'sends'} · ${summary.flashes} ${summary.flashes === 1 ? 'flash' : 'flashes'} · ${summary.attempts} total ${summary.attempts === 1 ? 'try' : 'tries'}`,
  ].filter((line): line is string => line !== null && line !== undefined);
  const snapshot: PersonalSessionExportSnapshot = {
    activity: {
      name: `${safeWorkout?.title ?? `${boardLabel} session`} — ${summary.sends} ${summary.sends === 1 ? 'send' : 'sends'}`,
      description: description.join('\n'),
      startDateLocal: utcIsoToLocalWallClock(record.startedAt, timezone),
      elapsedSeconds: durationSeconds,
    },
    summary,
  };
  // The stored snapshot must load again: check it against the same schema the
  // read uses, here, where a failure can still retry, instead of on every read.
  const parsed = personalSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    throw new PersonalSessionExportError('Session export could not be prepared', true, { cause: parsed.error });
  }
  return parsed.data;
}

/**
 * A participant may export their own facts after a recording ends. Session
 * membership is checked independently of the visibility-filtered tick read;
 * another participant's privacy can never turn into permission to export them.
 */
export async function requirePersonalSessionExportAccess(
  sessionId: string,
  userId: string,
  executor: Pick<typeof db, 'select'> = db,
): Promise<{ timezone: string | null }> {
  const queryBuilder = new QueryBuilder();
  const [session] = await executor
    .select({ origin: boardSessions.origin, status: boardSessions.status, timezone: boardSessions.timezone })
    .from(boardSessions)
    .where(
      and(
        eq(boardSessions.id, sessionId),
        or(
          eq(boardSessions.createdByUserId, userId),
          exists(
            queryBuilder
              .select({ uuid: boardseshTicks.uuid })
              .from(boardseshTicks)
              .where(and(eq(boardseshTicks.sessionId, boardSessions.id), eq(boardseshTicks.userId, userId))),
          ),
        ),
      ),
    )
    .limit(1);
  if (!session || !(await canAccessResource('session', sessionId, userId, executor))) {
    throw new PersonalSessionExportError('Session not found or access denied');
  }
  if (session.origin !== 'explicit') {
    throw new PersonalSessionExportError('Only recorded sessions can be exported');
  }
  if (session.status !== 'ended') {
    throw new PersonalSessionExportError('Session has not ended yet', true);
  }
  return { timezone: session.timezone };
}

export async function loadPersonalSessionExport(
  sessionId: string,
  userId: string,
): Promise<PersonalSessionExportSnapshot> {
  const session = await requirePersonalSessionExportAccess(sessionId, userId);
  const record = await getSessionHealthExport(db, {
    sessionId,
    viewerUserId: userId,
    tickVisibility: sessionTickVisibleCondition(userId),
  });
  if (!record) {
    throw new PersonalSessionExportError('Session not found or access denied');
  }
  if (record.laps.length === 0) {
    throw new PersonalSessionExportError('No exportable climbs in this session');
  }
  // A workout is part of the exported result. If its read fails, retry before
  // creating the immutable snapshot rather than permanently losing its blocks.
  const workout = await loadExportWorkout(sessionId, userId);
  const card = await loadSessionCardFields(record, userId, workout);
  return buildPersonalSessionExport(record, session.timezone, workout, card);
}

/** The reads behind `composeSessionCard`. A read failure retries the export like the workout's does. */
async function loadSessionCardFields(
  record: SessionHealthExportRecord,
  userId: string,
  workout: LoadedExportWorkout | null,
): Promise<SessionCardBuild> {
  try {
    const facts = await loadCardTickFacts(record.laps.map((lap) => lap.tickUuid));
    const history: NotableHistory = record.startedAt
      ? await loadNotableHistory({
          userId,
          sessionId: record.sessionId,
          startedAt: record.startedAt,
          boardTypes: [...new Set(record.laps.map((lap) => lap.boardType))],
          climbUuids: [
            ...new Set(record.laps.map((lap) => facts.get(lap.tickUuid)?.canonicalClimbUuid ?? lap.climbUuid)),
          ],
        })
      : {
          priorBestDifficultyByBoardType: new Map<string, number>(),
          earlierTriedClimbs: new Set<string>(),
          earlierSentClimbs: new Set<string>(),
          earlierTriesByClimb: new Map<string, number>(),
        };
    const sessionBoardId = await loadSessionBoardId(record.sessionId);
    const sessionBoard = sessionBoardId === null ? null : await loadCardBoardRow(sessionBoardId);
    const notable = selectSessionNotable(record, facts, history);
    const featuredFacts = notable ? facts.get(notable.tick.tickUuid) : undefined;
    const renderBoard =
      notable && featuredFacts ? await resolveCardRenderBoard(userId, notable.tick.boardType, featuredFacts) : null;
    return {
      fields: composeSessionCard({ record, climberId: userId, facts, notable, workout, renderBoard, sessionBoard }),
      hardestClimb: publicHardestClimb(record, facts),
    };
  } catch (error) {
    // A fixed message: the database's own text (SQL, column names) never reaches the client.
    throw new PersonalSessionExportError('Session card facts are unavailable', true, { cause: error });
  }
}
