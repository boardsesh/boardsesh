import { useSyncExternalStore } from 'react';

/**
 * What this phone has learned about the server's `climbLogs` query.
 *
 * GraphQL refuses a whole document over one unknown field, so an older server
 * answers the current document with an error on every climb. The first refusal is
 * remembered here and the reads that follow go straight to a document the server
 * does know, instead of failing once per swipe.
 *
 * - `social`: likes, replies, shared sends and the climber count.
 * - `basic`: the logs without any of those (before #9064).
 * - `none`: no `climbLogs` at all.
 */
export type ClimbLogsSupport = 'social' | 'basic' | 'none';

/** A deploy can catch up while the app stays open, so what was learned expires. */
const REMEMBER_FOR_MS = 15 * 60_000;

let learned: { support: ClimbLogsSupport; at: number } | null = null;
const listeners = new Set<() => void>();

export function climbLogsSupport(now: number = Date.now()): ClimbLogsSupport {
  if (!learned || now - learned.at >= REMEMBER_FOR_MS) {
    return 'social';
  }
  return learned.support;
}

export function rememberClimbLogsSupport(support: ClimbLogsSupport, now: number = Date.now()): void {
  learned = { support, at: now };
  for (const notify of listeners) {
    notify();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * False once the server has said it has no `climbLogs` at all. There is nothing
 * to list then, and "nobody has logged this" would be a guess.
 */
export function useClimbLogsServed(): boolean {
  return useSyncExternalStore(subscribe, () => climbLogsSupport() !== 'none');
}

export function resetClimbLogsSupportForTests(): void {
  learned = null;
}

/** What a refused document says about the server, or null when the error is about something else. */
export function supportFromClimbLogsError(error: unknown): Exclude<ClimbLogsSupport, 'social'> | null {
  if (!(error instanceof Error)) {
    return null;
  }
  // Checked first: a server without the query refuses the fields under it too.
  if (/Cannot query field \\?"climbLogs\\?"|Unknown type \\?"ClimbLogsInput\\?"/.test(error.message)) {
    return 'none';
  }
  if (
    /Cannot query field \\?"(?:upvotes|userVote|commentCount|sharedSends|climberCount)\\?"/.test(error.message) ||
    /Field \\?"likeMe\\?" is not defined/.test(error.message)
  ) {
    return 'basic';
  }
  return null;
}
