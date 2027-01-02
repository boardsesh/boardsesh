import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { hardestOf, hardestSendOf, type GradedTick } from '../page/session-standing';

/** What one climber did on a climb, over all of their logs of it. */
export type ClimberResult = {
  userId: string;
  status: 'flash' | 'send' | 'attempt';
  /** Up to their first send, or all of them without one. */
  attemptCount: number;
  sends: number;
  /** Their own words, the oldest first. */
  notes: string[];
};

/** A climb with everyone's logs of it. The same climb mirrored, or at another angle, is another one. */
export type SessionClimbEntry = {
  key: string;
  /** The log that stands for the climb: its grade is the hardest that anyone sent it at. */
  lead: GradedTick;
  ticks: readonly SessionDetailTick[];
  /** A line per climber: flashes, sends, then the ones still to go. */
  results: readonly ClimberResult[];
};

const RANK = { flash: 0, send: 1, attempt: 2 } as const;
const statusOf = ({ status }: SessionDetailTick): ClimberResult['status'] =>
  status === 'flash' || status === 'send' ? status : 'attempt';

function groupBy<Item>(items: readonly Item[], keyOf: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) {
      group.push(item);
    } else {
      groups.set(key, [item]);
    }
  }
  return groups;
}

function resultOf(userId: string, logs: readonly SessionDetailTick[]): ClimberResult {
  const inOrder = [...logs].sort((one, two) => one.climbedAt.localeCompare(two.climbedAt));
  const firstSend = inOrder.findIndex((tick) => statusOf(tick) !== 'attempt');
  const counted = firstSend === -1 ? inOrder : inOrder.slice(0, firstSend + 1);
  return {
    userId,
    status: statusOf(counted[counted.length - 1]),
    attemptCount: counted.reduce((total, { attemptCount }) => total + Math.max(1, attemptCount), 0),
    sends: inOrder.filter((tick) => statusOf(tick) !== 'attempt').length,
    notes: inOrder.flatMap(({ comment }) => comment?.trim() || []),
  };
}

/** The log that a video of the climb is most likely of: the last send, or the last try without one. */
export function lastLogOf(logs: readonly SessionDetailTick[]): SessionDetailTick | undefined {
  const sends = logs.filter((tick) => statusOf(tick) !== 'attempt');
  return [...(sends.length > 0 ? sends : logs)].sort((one, two) => one.climbedAt.localeCompare(two.climbedAt)).at(-1);
}

/** One entry out of logs of the same climb. Null without any. */
export function climbEntryOf(ticks: readonly SessionDetailTick[], boardseshActive: boolean): SessionClimbEntry | null {
  const lead = hardestSendOf(ticks, boardseshActive) ?? hardestOf(ticks, boardseshActive);
  if (!lead) {
    return null;
  }
  return {
    key: keyOfClimb(lead.tick),
    lead,
    ticks,
    results: [...groupBy(ticks, ({ userId }) => userId)]
      .map(([userId, logs]) => resultOf(userId, logs))
      .sort((one, two) => RANK[one.status] - RANK[two.status]),
  };
}

/** The same climb mirrored, or at another angle, is another one. */
const keyOfClimb = ({ boardType, climbUuid, angle, isMirror }: SessionDetailTick) =>
  [boardType, climbUuid, angle, isMirror ? 'mirrored' : ''].join(':');

/** Everybody's logs of each climb, by the key of its entry, wherever on the page they stand. */
export const logsByClimb = (ticks: readonly SessionDetailTick[]): ReadonlyMap<string, readonly SessionDetailTick[]> =>
  groupBy(ticks, keyOfClimb);

/** Every climb once, the hardest first. Of two as hard, the one that somebody sent. */
export function sessionClimbEntries(
  ticks: readonly SessionDetailTick[],
  boardseshActive: boolean,
): SessionClimbEntry[] {
  return [...groupBy(ticks, keyOfClimb).values()]
    .flatMap((logs) => climbEntryOf(logs, boardseshActive) ?? [])
    .sort(
      (one, two) =>
        two.lead.difficulty - one.lead.difficulty || RANK[one.results[0].status] - RANK[two.results[0].status],
    );
}
