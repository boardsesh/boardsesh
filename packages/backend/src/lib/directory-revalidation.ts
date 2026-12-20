import { afterCommit } from '../db/after-commit';
import { db } from '../db/client';
import { logger } from '../utils/logger';

type Directory = 'gyms' | 'spraywalls';
const queued = new WeakMap<object, Set<Directory>>();

/**
 * Only the public directory changes here. /boards is a compatibility guide
 * driven by board launch flags, not the registered walls edited by users.
 *
 * Pass a transactionWithAfterCommit handle when still in a write. Calls made
 * after a local commit still wait for an outer delegated write (e.g. gym MCP).
 * Deleting a gym can unlink hundreds of walls in one transaction. Queue just
 * one purge per affected directory and never wait on the network under lock.
 */
export function invalidateDirectory(group: Directory, executor: object = db): void {
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret) {
    return;
  }
  if (executor !== db) {
    const groups = queued.get(executor) ?? new Set<Directory>();
    if (groups.has(group)) {
      return;
    }
    groups.add(group);
    queued.set(executor, groups);
  }
  afterCommit(executor, () => {
    void notifyDirectory(group, secret);
  });
}

/** A gym can supply the name and location on a public spray wall card. */
export function invalidateGymAndWallDirectories(executor: object = db): void {
  invalidateDirectory('gyms', executor);
  invalidateDirectory('spraywalls', executor);
}

async function notifyDirectory(group: Directory, secret: string): Promise<void> {
  const webUrl = process.env.BOARDSESH_WEB_URL ?? 'https://www.boardsesh.com';
  try {
    const response = await fetch(`${webUrl}/api/internal/revalidate-marketing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ group }),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      logger.warn(`[web-revalidate] ${group} directory invalidation failed: HTTP ${response.status}`);
    }
    await response.body?.cancel();
  } catch {
    // The write is durable. Never report a failed save or log request headers.
    logger.warn(`[web-revalidate] ${group} directory invalidation network error`);
  }
}

/** The gym index carries board summaries. The spray index carries a wall's own details. */
export function invalidateBoardDirectories(
  executor: object,
  board: { boardType: string; gymId: number | null },
  linkChanged = false,
): void {
  if (board.boardType === 'spray') {
    // The gym cards deliberately exclude spray walls, even when linked.
    invalidateDirectory('spraywalls', executor);
  } else if (linkChanged || board.gymId != null) {
    invalidateDirectory('gyms', executor);
  }
}

const locationFields = ['name', 'latitude', 'longitude', 'isPublic', 'isUnlisted', 'hideLocation'];
const gymBoardFields = ['angle', 'layoutId', 'sizeId', 'isPublic', 'isUnlisted'];
const sprayFields = [...locationFields, 'locationName', 'angle', 'gymId', 'slug'];

export function invalidateBoardEdit(
  executor: object,
  edit: { board: { boardType: string; gymId: number | null }; mutation: string; fields?: readonly string[] },
): void {
  if (edit.board.boardType === 'spray') {
    // The direct wall and board editors inspect changes against their locked row.
    if (['updateSprayWall', 'updateBoard', 'adminUpdateBoard'].includes(edit.mutation)) {
      return;
    }
    if (
      edit.mutation === 'commitSprayWallVersion' ||
      edit.mutation === 'publishSprayWallVersion' ||
      edit.fields?.some((field) => sprayFields.includes(field))
    ) {
      invalidateDirectory('spraywalls', executor);
    }
  } else if (edit.board.gymId != null && edit.fields?.some((field) => gymBoardFields.includes(field))) {
    invalidateDirectory('gyms', executor);
  }
}

/** Owner edits can restore a deleted board without changing any submitted field. */
export function invalidateBoardWrite(
  executor: object,
  before: { boardType: string; gymId: number | string | null; deletedAt: Date | null; isPublic: boolean },
  changes: Record<string, unknown>,
): void {
  const restored = before.deletedAt != null && changes.deletedAt === null;
  if (before.boardType === 'spray') {
    if (restored) {
      invalidateDirectory('spraywalls', executor);
    } else {
      invalidateSprayWallEdit(executor, before, changes);
    }
  } else if (before.gymId != null && (restored || gymBoardFields.some((field) => field in changes))) {
    invalidateDirectory('gyms', executor);
  }
}

export function invalidateSprayWallEdit(
  executor: object,
  before: Record<string, unknown>,
  changes: Record<string, unknown>,
): void {
  if (!before.isPublic && !changes.isPublic) {
    return;
  }
  if (sprayFields.some((field) => field in changes && changes[field] !== before[field])) {
    invalidateDirectory('spraywalls', executor);
  }
}

export function invalidateGymEdit(
  executor: object,
  changes: Record<string, unknown>,
  before: Record<string, unknown> | undefined,
): void {
  const changed = (field: string) => field in changes && changes[field] !== before?.[field];
  if (['name', 'latitude', 'longitude', 'isListed', 'isPublic'].some(changed)) {
    invalidateGymAndWallDirectories(executor);
  } else if (changed('slug') || changed('address')) {
    invalidateDirectory('gyms', executor);
  }
}
