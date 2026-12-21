// Pure session-leaderboard ranking over a board's presence history.

import type { BoardPresenceClimb } from '@boardsesh/shared-schema';

export type RankedSessionClimber = {
  /** Null for anonymous senders, which group by display name — same-name guests merge into one row. */
  userId: string | null;
  /** Null when the sender had no display name; the UI supplies a localized fallback. */
  displayName: string | null;
  avatarUrl: string | null;
  sendCount: number;
  lastSentAt: string;
};

export type SessionRankingOptions = {
  /** How far back a send still counts toward the current session. Default 180. */
  windowMinutes?: number;
  /** Reference "now" the window is measured against. Default `new Date()`. */
  now?: Date;
  /**
   * Climbs that must not count toward anyone's session. Gym comps (epic #8916)
   * pass a predicate that recognises the lights of the comp's own lighting
   * device, so the host never tops the session rail. Omitted, every climb counts.
   */
  excludeClimb?: (climb: BoardPresenceClimb) => boolean;
};

const DEFAULT_WINDOW_MINUTES = 180;

type ClimberAccumulator = {
  userId: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  distinctClimbUuids: Set<string>;
  lastSentAt: string;
  lastSentAtMs: number;
};

// Ranks distinct-climb counts per climber within the session window, tie-broken by most recent send.
export function rankSessionClimbers(
  history: BoardPresenceClimb[],
  options: SessionRankingOptions = {},
): RankedSessionClimber[] {
  const windowMinutes = options.windowMinutes ?? DEFAULT_WINDOW_MINUTES;
  const now = options.now ?? new Date();
  const windowStartMs = now.getTime() - windowMinutes * 60_000;
  const excludeClimb = options.excludeClimb;

  const climbersByKey = new Map<string, ClimberAccumulator>();

  for (const climb of history) {
    const sentAtMs = new Date(climb.sentAt).getTime();
    if (!Number.isFinite(sentAtMs) || sentAtMs < windowStartMs) {
      continue;
    }
    if (excludeClimb?.(climb)) {
      continue;
    }

    const userId = climb.sentByUserId || null;
    const displayName = climb.sentByDisplayName || null;
    if (!userId && !displayName) {
      continue;
    }

    const key = userId ? `user:${userId}` : `name:${displayName}`;
    const existing = climbersByKey.get(key);
    // Empty/whitespace climbUuid can't identify a distinct climb — never add it to the Set.
    const hasClimbUuid = climb.climbUuid.trim().length > 0;

    if (!existing) {
      climbersByKey.set(key, {
        userId,
        displayName,
        avatarUrl: climb.sentByAvatarUrl ?? null,
        distinctClimbUuids: new Set(hasClimbUuid ? [climb.climbUuid] : []),
        lastSentAt: climb.sentAt,
        lastSentAtMs: sentAtMs,
      });
      continue;
    }

    if (hasClimbUuid) {
      existing.distinctClimbUuids.add(climb.climbUuid);
    }
    if (sentAtMs > existing.lastSentAtMs) {
      existing.lastSentAtMs = sentAtMs;
      existing.lastSentAt = climb.sentAt;
      // The newest send's identity wins outright — a null name/avatar means it no longer resolves.
      existing.displayName = displayName;
      existing.avatarUrl = climb.sentByAvatarUrl ?? null;
    }
  }

  return Array.from(climbersByKey.values())
    .sort((first, second) => {
      const firstSendCount = first.distinctClimbUuids.size;
      const secondSendCount = second.distinctClimbUuids.size;
      if (secondSendCount !== firstSendCount) {
        return secondSendCount - firstSendCount;
      }
      return second.lastSentAtMs - first.lastSentAtMs;
    })
    .map((climber) => ({
      userId: climber.userId,
      displayName: climber.displayName,
      avatarUrl: climber.avatarUrl,
      sendCount: climber.distinctClimbUuids.size,
      lastSentAt: climber.lastSentAt,
    }));
}
