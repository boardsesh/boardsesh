// Pure shaping for the player's Climbers card and its Everyone list: other
// climbers' logs on one climb, one row per climber. No React and no I/O.
//
// Three rules hold it together:
//   1. Everybody is in the list. Following somebody, or sharing sends with them,
//      is a mark on their row, never a reason to be in it or above somebody else.
//   2. Nobody is listed twice, and the viewer's own log is never listed: it has
//      its own card above.
//   3. Counts come from the server, never from how many rows have loaded.
import type { ClimbLogsQueryItem } from '@boardsesh/graphql/operations';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { ClimbLogsPage } from '../../../lib/graphql/hooks/use-climb-logs';

export type ClimberLog = ClimbLogsQueryItem;

/** One climber's log with everything its row says about them. */
export type ClimberEntry = {
  log: ClimberLog;
  /** Their note, trimmed, or null. */
  note: string | null;
  /** The viewer follows them. */
  following: boolean;
  /** Climbs both have sent on this board, or null when not known or none. */
  sharedSends: number | null;
  /**
   * A spray-wall log whose climber asked not to be named. The author id on it is
   * made up for this answer: no profile, no follow, and no thread either, since
   * a reply from them would carry their real name.
   */
  anonymous: boolean;
  /** The server serves likes and replies for this log and it is safe to show them. */
  social: boolean;
};

export type EntryContext = {
  boardName: string;
  followedUserIds: ReadonlySet<string>;
  /** Shared sends per climber, from the "Climb like you" answer. */
  sharedSendsByUser: ReadonlyMap<string, number>;
};

export const CARD_NOTE_ROWS = 2;
/** One more when the viewer has not logged the climb: the Logbook card above is short, and beta is what they need. */
export const CARD_NOTE_ROWS_NOT_LOGGED = 3;
export const CARD_LIKE_YOU_CELLS = 2;
export const CARD_QUIET_CELLS = 4;

export function noteOf(log: ClimberLog): string | null {
  const note = log.comment.trim();
  return note.length > 0 ? note : null;
}

/**
 * No name on a spray-wall log is how the server says "anonymous". It cannot be
 * told apart from a climber who never set a name, so both are treated as
 * anonymous there: the cost is one row without a heart.
 */
export function isAnonymousLog(log: ClimberLog, boardName: string): boolean {
  return boardName === 'spray' && !log.userDisplayName;
}

/**
 * The entry last made for each log. A row is redrawn when its entry is a new
 * object, and one like rebuilds the whole list, so a log that says the same as
 * before keeps the entry it had.
 */
const entriesByLog = new WeakMap<ClimberLog, ClimberEntry>();

export function toClimberEntry(log: ClimberLog, context: EntryContext): ClimberEntry {
  const anonymous = isAnonymousLog(log, context.boardName);
  const sharedSends = anonymous ? null : (log.sharedSends ?? context.sharedSendsByUser.get(log.userId) ?? null);
  const entry: ClimberEntry = {
    log,
    note: noteOf(log),
    following: !anonymous && context.followedUserIds.has(log.userId),
    sharedSends: sharedSends !== null && sharedSends > 0 ? sharedSends : null,
    anonymous,
    // An older server leaves the counts out of the row altogether.
    social: !anonymous && log.upvotes !== undefined,
  };
  const earlier = entriesByLog.get(log);
  // The rest of an entry is read off the log itself.
  if (
    earlier &&
    earlier.following === entry.following &&
    earlier.sharedSends === entry.sharedSends &&
    earlier.anonymous === entry.anonymous
  ) {
    return earlier;
  }
  entriesByLog.set(log, entry);
  return entry;
}

/** Shared sends per climber, for the marks on rows that came from other reads. */
export function indexSharedSends(likeMe: readonly ClimberLog[] | undefined): Map<string, number> {
  const byUser = new Map<string, number>();
  for (const log of likeMe ?? []) {
    if (log.sharedSends != null && log.sharedSends > 0) {
      byUser.set(log.userId, log.sharedSends);
    }
  }
  return byUser;
}

/**
 * How many OTHER climbers logged this. The server counts everybody, the viewer
 * too when they have a log; nobody is their own company, and their row is never
 * in this list. Their log is on the first page unless 20 climbers have logged it
 * since, and there one more or less is not news. Null when the server gave no
 * count (it failed, or it is an older one).
 */
export function countOtherClimbers(firstPage: ClimbLogsPage | undefined, viewerId: string | undefined): number | null {
  if (firstPage?.climberCount == null) {
    return null;
  }
  const viewerListed = viewerId !== undefined && firstPage.items.some((log) => log.userId === viewerId);
  return Math.max(0, firstPage.climberCount - (viewerListed ? 1 : 0));
}

/** Drops the viewer and anybody already taken, and takes the rest. */
function takeNew(
  logs: readonly ClimberLog[],
  taken: Set<string>,
  limit: number,
  keep: (log: ClimberLog) => boolean = () => true,
): ClimberLog[] {
  const picked: ClimberLog[] = [];
  for (const log of logs) {
    if (picked.length >= limit) {
      break;
    }
    if (taken.has(log.userId) || !keep(log)) {
      continue;
    }
    taken.add(log.userId);
    picked.push(log);
  }
  return picked;
}

export type ClimbersCardPlan = {
  /** The newest notes. Empty on a quiet climb. */
  notes: ClimberEntry[];
  /** Climbers who share sends with the viewer, most shared first. */
  likeYou: ClimberEntry[];
  /** On a quiet climb, the newest few logs instead of notes. */
  quiet: ClimberEntry[];
};

export function planClimbersCard({
  everyone,
  withNotes,
  likeMe,
  viewerId,
  viewerHasLogged,
  context,
}: {
  /** The newest logs, whatever they say. */
  everyone: readonly ClimberLog[];
  /** The newest logs with a note: a note 30 logs back is not on the page above. */
  withNotes: readonly ClimberLog[];
  likeMe: readonly ClimberLog[];
  viewerId: string | undefined;
  viewerHasLogged: boolean;
  context: EntryContext;
}): ClimbersCardPlan {
  const taken = new Set<string>(viewerId ? [viewerId] : []);
  const entry = (log: ClimberLog) => toClimberEntry(log, context);
  const notes = takeNew(
    withNotes,
    taken,
    viewerHasLogged ? CARD_NOTE_ROWS : CARD_NOTE_ROWS_NOT_LOGGED,
    (log) => noteOf(log) !== null,
  );
  const quiet = notes.length > 0 ? [] : takeNew(everyone, taken, CARD_QUIET_CELLS);
  const likeYou = takeNew(likeMe, taken, CARD_LIKE_YOU_CELLS, (log) => (log.sharedSends ?? 0) > 0);
  return { notes: notes.map(entry), likeYou: likeYou.map(entry), quiet: quiet.map(entry) };
}

export type EveryoneFilters = { likeYou: boolean; withNotes: boolean; atAngle: boolean; sendsOnly: boolean };
export const NO_FILTERS: EveryoneFilters = { likeYou: false, withNotes: false, atAngle: false, sendsOnly: false };

export type EveryoneListItem =
  | { kind: 'heading'; key: string; section: 'notes' | 'everyoneElse' }
  | { kind: 'note'; key: string; entry: ClimberEntry }
  | { kind: 'cells'; key: string; entries: ClimberEntry[] };

/**
 * The Everyone list: climbers with a note, one row each, then everyone else two
 * to a line, and one with a video on a row of their own there too. A climber with
 * a note never shows up again below it, however the two reads page.
 */
export function buildEveryoneItems({
  noted,
  others,
  viewerId,
  columns,
  hasVideo = () => false,
  context,
}: {
  noted: readonly ClimberLog[];
  others: readonly ClimberLog[];
  viewerId: string | undefined;
  columns: 1 | 2;
  hasVideo?: (log: ClimberLog) => boolean;
  context: EntryContext;
}): EveryoneListItem[] {
  const taken = new Set<string>(viewerId ? [viewerId] : []);
  const items: EveryoneListItem[] = [];
  const notes = takeNew(noted, taken, Number.POSITIVE_INFINITY, (log) => noteOf(log) !== null);
  if (notes.length > 0) {
    items.push({ kind: 'heading', key: 'heading:notes', section: 'notes' });
    for (const log of notes) {
      items.push({ kind: 'note', key: log.uuid, entry: toClimberEntry(log, context) });
    }
  }
  const rest = takeNew(others, taken, Number.POSITIVE_INFINITY);
  if (rest.length > 0) {
    items.push({ kind: 'heading', key: 'heading:everyoneElse', section: 'everyoneElse' });
    let line: ClimberEntry[] = [];
    const endLine = () => {
      if (line.length > 0) {
        items.push({ kind: 'cells', key: `cells:${line[0].log.uuid}`, entries: line });
        line = [];
      }
    };
    for (const log of rest) {
      const entry = toClimberEntry(log, context);
      if (hasVideo(log)) {
        // Before a line that is still half full, so that line has no hole in it.
        items.push({ kind: 'note', key: log.uuid, entry });
        continue;
      }
      line.push(entry);
      if (line.length === columns) {
        endLine();
      }
    }
    endLine();
  }
  return items;
}

/** The viewer's own log, in the shape the thread draws every log in. */
export function ownLogAsClimberLog(
  entry: LogbookEntry,
  viewer: { id: string; displayName: string | null; avatarUrl: string | null },
): ClimberLog {
  return {
    uuid: entry.uuid,
    userId: viewer.id,
    userDisplayName: viewer.displayName,
    userAvatarUrl: viewer.avatarUrl,
    climbUuid: entry.climb_uuid,
    angle: entry.angle,
    isMirror: entry.is_mirror,
    status: entry.status ?? (entry.is_ascent ? 'send' : 'attempt'),
    attemptCount: entry.tries,
    quality: entry.quality,
    effectiveQuality: entry.effectiveQuality,
    difficulty: entry.difficulty,
    comment: entry.comment,
    climbedAt: entry.climbed_at,
    upvotes: entry.upvotes,
    commentCount: entry.commentCount,
  };
}
