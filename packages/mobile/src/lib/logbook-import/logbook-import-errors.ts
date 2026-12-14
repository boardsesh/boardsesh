// How a failed sign-in reads on the "Bring your logbook" route. Errors sit
// inline under the fields, never as toasts, and a wait counts down on screen.
import { BoardAccountError } from '../aurora-credentials';
import { MoonBoardImportError, parseRetryAfterSeconds } from '../moonboard-import/moonboard-import-api';
import type { LogbookImportBrand } from './logbook-import-model';

export type SignInError =
  /** The board turned the login down. `username-not-email` when an Aurora board got an email. */
  | { kind: 'wrong-login'; hint: 'username-not-email' | null }
  /** Too many tries: the climber can try again at `retryAt` (epoch ms). */
  | { kind: 'rate-limited'; retryAt: number }
  /** MoonBoard could not be reached to check the login. */
  | { kind: 'unreachable'; retryAt: number }
  /** MoonBoard copying is not switched on yet. The login was not sent anywhere. */
  | { kind: 'not-open' }
  /** The Kilter app's sign-in is not open to this climber yet. */
  | { kind: 'kilter-not-allowed' }
  /** That board account is linked to another Boardsesh account. */
  | { kind: 'already-linked' }
  /** The Boardsesh session is gone. */
  | { kind: 'signed-out' }
  /** No answer came back. */
  | { kind: 'network' }
  /** Anything else. */
  | { kind: 'failed' };

type SignInErrorContext = {
  brand: LogbookImportBrand;
  /** What the climber typed as the email or username. */
  identifier: string;
  now: number;
};

function wrongLogin(brand: LogbookImportBrand, identifier: string): SignInError {
  // Aurora's own apps sign in with a username; an email there is the usual slip.
  const auroraUsername = brand !== 'kilter' && brand !== 'moonboard';
  return { kind: 'wrong-login', hint: auroraUsername && identifier.includes('@') ? 'username-not-email' : null };
}

/** The error a sign-in call threw, in the terms the page explains. Never echoes a server message. */
export function signInErrorFor(error: unknown, { brand, identifier, now }: SignInErrorContext): SignInError {
  if (error instanceof MoonBoardImportError) {
    const { failure } = error;
    switch (failure.kind) {
      case 'wrong-login':
        return wrongLogin(brand, identifier);
      case 'rate-limited':
        return { kind: 'rate-limited', retryAt: now + failure.retryAfterSeconds * 1000 };
      case 'moonboard-unavailable':
        return { kind: 'unreachable', retryAt: now + failure.retryAfterSeconds * 1000 };
      case 'not-open':
        return { kind: 'not-open' };
      case 'signed-out':
        return { kind: 'signed-out' };
      case 'network':
        return { kind: 'network' };
      case 'not-linked':
      case 'failed':
        return { kind: 'failed' };
    }
  }
  if (error instanceof BoardAccountError) {
    switch (error.code) {
      case 'invalid_credentials':
        return wrongLogin(brand, identifier);
      case 'rate_limited':
        // These endpoints send no Retry-After, so this is the same default wait
        // a MoonBoard answer without one gets.
        return { kind: 'rate-limited', retryAt: now + parseRetryAfterSeconds(null) * 1000 };
      case 'not_allowed':
        return brand === 'kilter' ? { kind: 'kilter-not-allowed' } : { kind: 'failed' };
      case 'account_already_linked':
        return { kind: 'already-linked' };
      case 'unauthorized':
        return { kind: 'signed-out' };
      case 'request_failed':
        return { kind: 'failed' };
    }
  }
  // React Native's fetch rejects with a TypeError when no answer comes back.
  if (error instanceof TypeError) {
    return { kind: 'network' };
  }
  return { kind: 'failed' };
}

/** When a waiting error lets the climber try again, or null when it does not hold them up. */
export function retryAtFor(error: SignInError | null): number | null {
  if (error?.kind === 'rate-limited' || error?.kind === 'unreachable') {
    return error.retryAt;
  }
  return null;
}

/** Whole seconds left before the climber may try again; 0 once the wait is over. */
export function secondsUntil(retryAt: number, now: number): number {
  return Math.max(0, Math.ceil((retryAt - now) / 1000));
}

/** `0:42`, `12:05`, `1:02:03`. */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/**
 * Whether the page offers "Use a file instead". Aurora boards always can; Kilter
 * only when its sign-in is closed to this climber (the old app's file is the
 * way in then); MoonBoard has no file path here.
 */
export function offersFileInstead(brand: LogbookImportBrand, error: SignInError | null): boolean {
  if (brand === 'moonboard') {
    return false;
  }
  if (brand === 'kilter') {
    return error?.kind === 'kilter-not-allowed';
  }
  return true;
}

export function canSubmitSignIn(input: {
  identifier: string;
  password: string;
  busy: boolean;
  error: SignInError | null;
  now: number;
}): boolean {
  if (input.busy || input.identifier.trim().length === 0 || input.password.length === 0) {
    return false;
  }
  if (input.error?.kind === 'not-open') {
    return false;
  }
  const retryAt = retryAtFor(input.error);
  return retryAt === null || retryAt <= input.now;
}
