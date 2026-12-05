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
import { loadExportWorkout, type ExportWorkout } from './export-workout';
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
};

/** An immutable, JSON-safe export. No names, notes or identifiers from the crew. */
export type PersonalSessionExportSnapshot = {
  activity: SessionActivityInput;
  summary: PersonalSessionExportSummary;
};

/** Validation/access failures are terminal; database/workout failures can retry before dispatch. */
export class PersonalSessionExportError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable = false) {
    super(message);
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
  }),
});

/** Fail closed on an old or malformed stored snapshot; never substitute today's changing totals. */
export function parsePersonalSessionExportSnapshot(snapshot: unknown): PersonalSessionExportSnapshot {
  const parsed = personalSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) throw new PersonalSessionExportError('Saved session export is unavailable');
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
  if (types.size > 1) return 'Mixed boards';
  const boardType = record.laps[0]?.boardType ?? record.boardType;
  return boardType && boardType !== 'unknown' ? formatBoardDisplayName(boardType) : 'Board';
}

/** Shared personal Health facts become the text and card together, never a group summary. */
export function buildPersonalSessionExport(
  record: SessionHealthExportRecord,
  timezone: string | null,
  workout: ExportWorkout | null,
): PersonalSessionExportSnapshot {
  if (!record.startedAt || !record.endedAt) throw new PersonalSessionExportError('Session timestamps are unavailable');
  const startedAtMs = new Date(record.startedAt).getTime();
  const endedAtMs = new Date(record.endedAt).getTime();
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs) || endedAtMs < startedAtMs) {
    throw new PersonalSessionExportError('Session timestamps are invalid');
  }
  const durationSeconds = Math.max(1, Math.round((endedAtMs - startedAtMs) / 1000));
  const gradeCounts = new Map<string, { grade: string; count: number; difficulty: number }>();
  let flashes = 0;
  for (const lap of record.laps) {
    if (lap.status === 'flash') flashes += 1;
    if ((lap.status !== 'send' && lap.status !== 'flash') || !lap.grade) continue;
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
  const hardestClimb = record.hardestClimb
    ? { name: exportText(record.hardestClimb.climbName), grade: exportText(record.hardestClimb.grade, 32) }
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
  };
  const description = [
    safeWorkout?.line,
    hardestClimb ? `Hardest: ${hardestClimb.name} (${hardestClimb.grade})` : null,
    gradeDistribution.length ? gradeDistribution.map(({ grade, count }) => `${grade} ×${count}`).join(', ') : null,
    `${summary.sends} ${summary.sends === 1 ? 'send' : 'sends'} · ${summary.flashes} ${summary.flashes === 1 ? 'flash' : 'flashes'} · ${summary.attempts} total ${summary.attempts === 1 ? 'try' : 'tries'}`,
    'Logged with Boardsesh',
  ].filter((line): line is string => line !== null && line !== undefined);
  return {
    activity: {
      name: `${safeWorkout?.title ?? `${boardLabel} session`} — ${summary.sends} ${summary.sends === 1 ? 'send' : 'sends'}`,
      description: description.join('\n'),
      startDateLocal: utcIsoToLocalWallClock(record.startedAt, timezone),
      elapsedSeconds: durationSeconds,
    },
    summary,
  };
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
  if (session.origin !== 'explicit') throw new PersonalSessionExportError('Only recorded sessions can be exported');
  if (session.status !== 'ended') throw new PersonalSessionExportError('Session has not ended yet', true);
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
  if (!record) throw new PersonalSessionExportError('Session not found or access denied');
  if (record.laps.length === 0) throw new PersonalSessionExportError('No exportable climbs in this session');
  // A workout is part of the exported result. If its read fails, retry before
  // creating the immutable snapshot rather than permanently losing its blocks.
  const workout = await loadExportWorkout(sessionId, userId);
  return buildPersonalSessionExport(record, session.timezone, workout);
}
