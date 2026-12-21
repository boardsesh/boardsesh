import type { RejectedEvent, RejectionReason } from './state-types';
import { SCORE_EVENT_KINDS, type FoldScoreEvent, type ScoreEventKind } from './types';

/** An event whose kind is known and whose references resolve. */
export type ValidScoreEvent = FoldScoreEvent & { kind: ScoreEventKind };

export interface PreparedEvents {
  /** Valid events that still count (not voids, not voided), in seq order. */
  active: ValidScoreEvent[];
  /** Events cancelled by a void that still stands, in seq order. */
  voidedEventIds: string[];
  rejected: RejectedEvent[];
  lastSeq: number | null;
}

const KNOWN_KINDS: ReadonlySet<string> = new Set(SCORE_EVENT_KINDS);
const ENTRANT_KINDS: ReadonlySet<string> = new Set(['top', 'fall', 'withdraw']);

function isKnownKind(kind: string): kind is ScoreEventKind {
  return KNOWN_KINDS.has(kind);
}

/** Seq order; equal seqs (never stamped by the server) fall back to id so the order is stable. */
export function compareEventOrder(left: FoldScoreEvent, right: FoldScoreEvent): number {
  if (left.seq !== right.seq) {
    return left.seq - right.seq;
  }
  if (left.id === right.id) {
    return 0;
  }
  return left.id < right.id ? -1 : 1;
}

function referenceProblem(
  event: FoldScoreEvent & { kind: ScoreEventKind },
  knownEntrantIds: ReadonlySet<string>,
  knownRungIds: ReadonlySet<string>,
): RejectionReason | null {
  if (event.kind === 'void') {
    return event.targetEventId ? null : 'missing_target';
  }
  if (ENTRANT_KINDS.has(event.kind)) {
    if (!event.entrantId) {
      return 'missing_entrant';
    }
    if (!knownEntrantIds.has(event.entrantId)) {
      return 'unknown_entrant';
    }
  }
  if (!event.rungId) {
    return 'missing_rung';
  }
  if (!knownRungIds.has(event.rungId)) {
    return 'unknown_rung';
  }
  return null;
}

/**
 * Orders events by seq, drops duplicates and events that point at nothing, and
 * resolves voids. A void cancels its target while the void itself stands;
 * voiding a void restores the original. A void must come after its target,
 * which also rules out cycles.
 */
export function prepareEvents(
  categoryId: string,
  events: readonly FoldScoreEvent[],
  knownEntrantIds: ReadonlySet<string>,
  knownRungIds: ReadonlySet<string>,
): PreparedEvents {
  const rejected: RejectedEvent[] = [];
  const reject = (event: FoldScoreEvent, reason: RejectionReason) => {
    rejected.push({ eventId: event.id, seq: event.seq, reason });
  };

  const ordered = [...events].sort(compareEventOrder);
  const unique: FoldScoreEvent[] = [];
  const seenIds = new Set<string>();
  let lastSeq: number | null = null;
  for (const event of ordered) {
    if (event.categoryId !== categoryId) {
      reject(event, 'wrong_category');
      continue;
    }
    lastSeq = lastSeq === null ? event.seq : Math.max(lastSeq, event.seq);
    if (seenIds.has(event.id)) {
      reject(event, 'duplicate_id');
      continue;
    }
    seenIds.add(event.id);
    unique.push(event);
  }

  const orderIndexById = new Map(unique.map((event, index) => [event.id, index]));
  const valid: ValidScoreEvent[] = [];
  unique.forEach((event, index) => {
    const { kind } = event;
    if (!isKnownKind(kind)) {
      reject(event, 'unknown_kind');
      return;
    }
    const typedEvent: ValidScoreEvent = { ...event, kind };
    const problem = referenceProblem(typedEvent, knownEntrantIds, knownRungIds);
    if (problem) {
      reject(event, problem);
      return;
    }
    if (kind === 'void') {
      const targetIndex = orderIndexById.get(event.targetEventId ?? '');
      if (targetIndex === undefined) {
        reject(event, 'unknown_target');
        return;
      }
      if (targetIndex >= index) {
        reject(event, 'target_not_earlier');
        return;
      }
    }
    valid.push(typedEvent);
  });

  // Newest first: every void that could cancel a void comes later in seq order,
  // so its own standing is settled before it is used.
  const cancelledIds = new Set<string>();
  for (let index = valid.length - 1; index >= 0; index -= 1) {
    const event = valid[index];
    if (event.kind === 'void' && !cancelledIds.has(event.id) && event.targetEventId) {
      cancelledIds.add(event.targetEventId);
    }
  }

  return {
    active: valid.filter((event) => event.kind !== 'void' && !cancelledIds.has(event.id)),
    voidedEventIds: unique.filter((event) => cancelledIds.has(event.id)).map((event) => event.id),
    rejected,
    lastSeq,
  };
}
