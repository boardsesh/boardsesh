import type { ProfilePeriod } from '@boardsesh/profile-stats';
import { useCallback, useSyncExternalStore } from 'react';

// What a Profile summary is asked to cover (#8682): one scope drives every
// number on the page. In memory only, so each launch opens on this month.
//
// One entry per profile: the climber's own and each profile they visit, keyed
// by mode and account, so picking 2025 on someone else's profile leaves your
// own on this month, and a second account on the same phone starts fresh.
//
// The store holds what the climber ASKED for. What the server resolved (a
// month with no sends falls back to all time) is shown from the response and
// never written back here, so the response cannot trigger another request.

export type ProfileScopeRequest = {
  period: ProfilePeriod;
  /** `YYYY-MM`. Null means the viewer's current local month. Read only for `month`. */
  month: string | null;
  /** Null means the viewer's current local year. Read only for `year`. */
  year: number | null;
  /** Null means every board. */
  boardType: string | null;
  /** One layout of `boardType`. Null means all of them. */
  layoutId: number | null;
};

export type ProfileScopeMode = 'self' | 'other';

export const DEFAULT_PROFILE_SCOPE: ProfileScopeRequest = Object.freeze({
  period: 'month',
  month: null,
  year: null,
  boardType: null,
  layoutId: null,
});

/** Visited profiles kept in memory before the oldest is forgotten. */
export const PROFILE_SCOPE_ENTRY_LIMIT = 30;

/** This month on every board: the only scope whose result may be kept offline. */
export function isDefaultProfileScope(scope: ProfileScopeRequest): boolean {
  return scope.period === 'month' && scope.month === null && scope.boardType === null && scope.layoutId === null;
}

/** Drops fields the period does not read, so one scope has one key. */
export function normaliseProfileScope(scope: ProfileScopeRequest): ProfileScopeRequest {
  const boardType = scope.boardType ?? null;
  const normalised: ProfileScopeRequest = {
    period: scope.period,
    month: scope.period === 'month' ? (scope.month ?? null) : null,
    year: scope.period === 'year' ? (scope.year ?? null) : null,
    boardType,
    layoutId: boardType === null ? null : (scope.layoutId ?? null),
  };
  return isDefaultProfileScope(normalised) ? DEFAULT_PROFILE_SCOPE : normalised;
}

export function profileScopeKey(mode: ProfileScopeMode, userId: string): string {
  return `${mode}:${userId}`;
}

export function isSameProfileScope(left: ProfileScopeRequest, right: ProfileScopeRequest): boolean {
  return (
    left.period === right.period &&
    left.month === right.month &&
    left.year === right.year &&
    left.boardType === right.boardType &&
    left.layoutId === right.layoutId
  );
}

const scopes = new Map<string, ProfileScopeRequest>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getProfileScope(key: string): ProfileScopeRequest {
  return scopes.get(key) ?? DEFAULT_PROFILE_SCOPE;
}

export function setProfileScope(key: string, scope: ProfileScopeRequest): void {
  const next = normaliseProfileScope(scope);
  if (isSameProfileScope(getProfileScope(key), next)) {
    return;
  }
  scopes.delete(key);
  if (next !== DEFAULT_PROFILE_SCOPE) {
    scopes.set(key, next);
    // Map order is insertion order, so the first key is the profile left longest ago.
    while (scopes.size > PROFILE_SCOPE_ENTRY_LIMIT) {
      const oldest = scopes.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      scopes.delete(oldest);
    }
  }
  emit();
}

export function subscribeProfileScopes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Forget every scope. For tests; a launch starts empty anyway. */
export function resetProfileScopes(): void {
  scopes.clear();
  emit();
}

/** The scope asked for on one profile, and a setter for it. */
export function useProfileScope(key: string): [ProfileScopeRequest, (scope: ProfileScopeRequest) => void] {
  const scope = useSyncExternalStore(
    subscribeProfileScopes,
    () => getProfileScope(key),
    () => getProfileScope(key),
  );
  const setScope = useCallback((next: ProfileScopeRequest) => setProfileScope(key, next), [key]);
  return [scope, setScope];
}
