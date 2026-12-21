import { buildCompClaimLink, readCompClaimLifetimeMs } from './comp-claim-link';

// The claim code staff show a walk-in (epic #8916): a QR of the claim link that
// links the entry a host typed in to the climber's account. A code lasts about
// 15 minutes (`createCompEntryClaimToken`); staff make a new one when it runs
// out. Pure: the hook in `use-comp-claim-code.ts` brings the clock and the
// request.

const MINUTE_MS = 60_000;

/** What the server gives a code (`COMP_ENTRY_CLAIM_LIFETIME_SECONDS`), for an answer that says nothing usable. */
const FALLBACK_LIFETIME_MS = 15 * MINUTE_MS;

export type CompClaimCode = {
  /** The link the QR holds. */
  link: string;
  /** When the code stops working, on this phone's clock. */
  expiresAtMs: number;
};

/**
 * A code as the sheet shows it. Its lifetime is read from the code itself (both
 * ends on the server's clock) and counted from when the request left, so a
 * phone with a wrong clock still counts down right and never shows a code as
 * working after the server stopped taking it.
 */
export function compClaimCode(
  minted: { token: string; expiresAt: string },
  compUuid: string | null | undefined,
  requestedAtMs: number,
): CompClaimCode {
  const lifetimeMs = readCompClaimLifetimeMs(minted.token);
  const serverExpiresAtMs = Date.parse(minted.expiresAt);
  let expiresAtMs = requestedAtMs + FALLBACK_LIFETIME_MS;
  if (lifetimeMs !== null) {
    expiresAtMs = requestedAtMs + lifetimeMs;
  } else if (Number.isFinite(serverExpiresAtMs)) {
    expiresAtMs = serverExpiresAtMs;
  }
  return { link: buildCompClaimLink(minted.token, compUuid), expiresAtMs };
}

export type CompClaimCodeClock =
  | {
      expired: false;
      /** Whole minutes left, rounded up: "1 more minute" in the last 60 seconds. */
      minutesLeft: number;
      /** When `minutesLeft` next changes, or the code runs out. */
      nextChangeInMs: number;
    }
  | { expired: true };

export function compClaimCodeClock(expiresAtMs: number, nowMs: number): CompClaimCodeClock {
  const remainingMs = expiresAtMs - nowMs;
  if (remainingMs <= 0) {
    return { expired: true };
  }
  return {
    expired: false,
    minutesLeft: Math.ceil(remainingMs / MINUTE_MS),
    nextChangeInMs: remainingMs % MINUTE_MS || MINUTE_MS,
  };
}

export type CompClaimCodeState =
  /** Asking the server for a code. */
  | { kind: 'making' }
  | { kind: 'ready'; link: string; minutesLeft: number }
  /** The code ran out: staff make a new one. */
  | { kind: 'expired' }
  /** The entry has an account now, so there is nothing to claim. */
  | { kind: 'linked' }
  /** No code: the request failed. Staff try again. */
  | { kind: 'failed' };

export type CompClaimCodeInput = {
  hasAccount: boolean;
  pending: boolean;
  /** The last request's refusal: `linked` when the server said the entry has an account. */
  failure: 'linked' | 'failed' | null;
  code: CompClaimCode | null;
  nowMs: number;
};

/** What the sheet shows. An account on the entry wins over everything else. */
export function compClaimCodeState({
  hasAccount,
  pending,
  failure,
  code,
  nowMs,
}: CompClaimCodeInput): CompClaimCodeState {
  if (hasAccount || failure === 'linked') {
    return { kind: 'linked' };
  }
  if (pending) {
    return { kind: 'making' };
  }
  if (failure === 'failed') {
    return { kind: 'failed' };
  }
  if (!code) {
    return { kind: 'making' };
  }
  const clock = compClaimCodeClock(code.expiresAtMs, nowMs);
  return clock.expired ? { kind: 'expired' } : { kind: 'ready', link: code.link, minutesLeft: clock.minutesLeft };
}
