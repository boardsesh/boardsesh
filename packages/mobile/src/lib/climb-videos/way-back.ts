import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from '../auth-store';

/**
 * The video to go back to when the climb that they opened from it closes again. One at most, in memory, and only
 * until something else happens: a video they don't expect any more is worse than none.
 */
type WayBack = { token: string; open: () => void; stopListening: () => void };

let kept: WayBack | null = null;
let visits = 0;

/** Drops it. With a token only when it is still that one. */
export function forgetWayBack(token?: string): void {
  if (kept && (token === undefined || token === kept.token)) {
    kept.stopListening();
    kept = null;
  }
}

/**
 * Keeps the way back in place of any other. The token goes along with the climb, so only the drawer that opens for
 * this tap can use it. `generation` is the account that watched. Undefined when that one is gone by now.
 */
export function keepWayBack(generation: number, open: () => void): string | undefined {
  forgetWayBack();
  if (!isAuthCredentialGenerationCurrent(generation)) {
    return undefined;
  }
  visits += 1;
  const token = `way-back-${visits}`;
  kept = { token, open, stopListening: subscribeAuthCredentialGenerationChanges(() => forgetWayBack()) };
  return token;
}

/** Once. Null when it was dropped meanwhile. */
export function takeWayBack(token: string): (() => void) | null {
  const open = kept?.token === token ? kept.open : null;
  forgetWayBack(token);
  return open;
}

/** The same action, and it drops the way back: whoever queues or lights a climb goes on climbing. */
export const endsWayBack =
  <Args extends unknown[], Result>(action: (...args: Args) => Result) =>
  (...args: Args): Result => {
    forgetWayBack();
    return action(...args);
  };
