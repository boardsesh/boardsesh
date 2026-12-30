// Pure model + rules for the live crew rings (Home) and the "Climbing here
// now" block (board sheet). No React, no i18n, no theme: everything here is
// unit-tested in `__tests__/live-session-model.test.ts`, and the components only
// turn these decisions into views.

import type { LiveSession, LiveSessionReason } from '@boardsesh/shared-schema';

export type LiveCardPerson = {
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
};

/**
 * One live session, reduced to what a card draws. `lastActivity` is dropped on
 * purpose: it moves on every poll, and a field that always changes would defeat
 * React Query's structural sharing and every `React.memo` row downstream.
 */
export type LiveCardModel = {
  sessionId: string;
  startedAtMs: number;
  host: LiveCardPerson | null;
  participants: LiveCardPerson[];
  participantCount: number;
  followedParticipantIds: string[];
  viewerIsMember: boolean;
  /** Null when the viewer may not see the board. */
  boardUuid: string | null;
  boardName: string | null;
  boardType: string | null;
  gymName: string | null;
  angle: number | null;
  sendCount: number;
  hardestSendGrade: string | null;
  currentClimbName: string | null;
  currentClimbGrade: string | null;
  reasons: LiveSessionReason[];
};

function toPerson(user: LiveSession['host']): LiveCardPerson | null {
  if (!user) {
    return null;
  }
  return { userId: user.userId, displayName: user.displayName, avatarUrl: user.avatarUrl };
}

export function toLiveCardModel(session: LiveSession): LiveCardModel {
  const startedAtMs = Date.parse(session.startedAt);
  return {
    sessionId: session.sessionId,
    startedAtMs: Number.isNaN(startedAtMs) ? 0 : startedAtMs,
    host: toPerson(session.host),
    participants: session.participants.map((participant) => ({
      userId: participant.userId,
      displayName: participant.displayName,
      avatarUrl: participant.avatarUrl,
    })),
    participantCount: session.participantCount,
    followedParticipantIds: session.followedParticipantIds,
    viewerIsMember: session.viewerIsMember,
    boardUuid: session.board?.uuid ?? null,
    boardName: session.board?.name ?? null,
    boardType: session.board?.boardType ?? session.boardType,
    gymName: session.board?.gymName ?? null,
    angle: session.angle,
    sendCount: session.sendCount,
    hardestSendGrade: session.hardestSendGrade,
    currentClimbName: session.currentClimb?.name ?? null,
    currentClimbGrade: session.currentClimb?.grade ?? null,
    reasons: session.reasons,
  };
}

/**
 * Keeps cards where the climber last saw them. The backend sorts by roster size
 * and activity, so a straight render would shuffle cards under a thumb on every
 * poll. Known ids keep their previous position, new ids append in backend
 * order, and the viewer's own session always leads.
 */
export function orderLiveCards(previousOrder: readonly string[], cards: readonly LiveCardModel[]): LiveCardModel[] {
  const pending = new Map(cards.map((card) => [card.sessionId, card]));
  const ordered: LiveCardModel[] = [];
  for (const sessionId of previousOrder) {
    const card = pending.get(sessionId);
    if (!card) {
      continue;
    }
    ordered.push(card);
    pending.delete(sessionId);
  }
  for (const card of cards) {
    if (pending.has(card.sessionId)) {
      ordered.push(card);
    }
  }
  const own = ordered.filter((card) => card.viewerIsMember);
  if (own.length === 0) {
    return ordered;
  }
  return [...own, ...ordered.filter((card) => !card.viewerIsMember)];
}

/** "Priya Nair" → "Priya N."; a one-word name or handle stays as it is. */
export function shortPersonName(displayName: string | null | undefined): string | null {
  const trimmed = displayName?.trim();
  if (!trimmed) {
    return null;
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length < 2) {
    return parts[0] ?? null;
  }
  const last = parts[parts.length - 1] ?? '';
  return `${parts[0]} ${last.charAt(0).toUpperCase()}.`;
}

export type LiveNamesDescriptor =
  /** Viewer's own session with nobody else on it. */
  | { kind: 'justYou' }
  /** Viewer's own session with exactly one other, named climber. */
  | { kind: 'youAnd'; name: string }
  /** Viewer's own session with `others` more climbers. */
  | { kind: 'you'; others: number }
  /** Somebody else's session: one name, plus `others` more (0 = none). */
  | { kind: 'one'; name: string | null; others: number }
  /** Somebody else's session with exactly two named climbers. */
  | { kind: 'two'; first: string; second: string };

/**
 * Who a card names. Followed climbers first, then the rest of the roster; the
 * host is only a fallback for a roster with no named climber on it (the host
 * may have left, and naming them would misreport who is there).
 */
export function describeLiveNames(card: LiveCardModel, viewerUserId: string | null): LiveNamesDescriptor {
  const followed = new Set(card.followedParticipantIds);
  const roster = card.participants.filter((person) => person.userId !== viewerUserId);
  const named = [
    ...roster.filter((person) => followed.has(person.userId)),
    ...roster.filter((person) => !followed.has(person.userId)),
  ]
    .map((person) => shortPersonName(person.displayName))
    .filter((name): name is string => name !== null);
  const total = Math.max(card.participantCount, card.participants.length);

  if (card.viewerIsMember) {
    const others = total - 1;
    if (others <= 0) {
      return { kind: 'justYou' };
    }
    const [onlyOther] = named;
    if (others === 1 && onlyOther) {
      return { kind: 'youAnd', name: onlyOther };
    }
    return { kind: 'you', others };
  }

  const [first, second] = named;
  if (!first) {
    return { kind: 'one', name: shortPersonName(card.host?.displayName), others: Math.max(0, total - 1) };
  }
  if (total === 2 && second) {
    return { kind: 'two', first, second };
  }
  return { kind: 'one', name: first, others: Math.max(0, total - 1) };
}

/**
 * Nobody is connected right now. The backend keeps such a session listed for a
 * while after recent activity, but it is not live, so it must not pulse.
 */
export function isQuietSession(card: Pick<LiveCardModel, 'participantCount'>): boolean {
  return card.participantCount === 0;
}

/** Sessions with somebody connected: what the "N live" count and the pulse count. */
export function countLiveNow(cards: ReadonlyArray<Pick<LiveCardModel, 'participantCount'>>): number {
  return cards.filter((card) => !isQuietSession(card)).length;
}

export type ElapsedParts = { hours: number; minutes: number };

export function elapsedParts(startedAtMs: number, nowMs: number): ElapsedParts {
  const totalMinutes = Math.max(0, Math.floor((nowMs - startedAtMs) / 60_000));
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}
