import type { TaskKind } from '@boardsesh/long-tasks';

/**
 * The kinds that may belong to nobody, because their work has nothing to do with an account. A row of nobody's shows
 * to whoever holds the phone and outlives a sign-out, so everything else needs an owner. Not `board-download`: the
 * sync only starts for a signed-in account that has claimed the database (`OfflineSyncBridge`).
 */
export const OWNERLESS_KINDS: ReadonlySet<TaskKind> = new Set<TaskKind>(['wled-install']);
