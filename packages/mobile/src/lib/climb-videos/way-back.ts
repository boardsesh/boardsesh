import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from '../auth-store';

/**
 * The video that stays under the drawer: which one, where the page knows, and the climb whose videos they swipe
 * through there, if any.
 */
export type VideoUnder = { videoId: string | null; climbUuid: string | null };

/**
 * The video to go back to when the climb that they opened from it closes again. One at most, in memory, and only
 * until something else happens: a video they don't expect any more is worse than none.
 *
 * Either the video closed and opens again (`open`), or it stays under the drawer (`under`), and closing the drawer
 * is enough. Once the way back is gone, a drawer that lies on its video takes it along when it closes
 * (`use-way-back-to-video.ts`).
 */
type WayBack = { token: string; open: (() => void) | null; under: VideoUnder | null; stopListening: () => void };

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
 * Drops it when it opens the video again, and leaves a video that stays under the drawer. Time away or a page over
 * the drawer means they no longer expect a video to come back, but one that never went is still theirs to see: only
 * queueing, lighting or logging the climb (`forgetWayBack`) takes it along.
 */
export function forgetVideoToOpen(token: string): void {
  if (kept?.token === token && kept.open !== null) {
    forgetWayBack(token);
  }
}

function keep(generation: number, way: Pick<WayBack, 'open' | 'under'>): string | undefined {
  forgetWayBack();
  if (!isAuthCredentialGenerationCurrent(generation)) {
    return undefined;
  }
  visits += 1;
  const token = `way-back-${visits}`;
  kept = { token, ...way, stopListening: subscribeAuthCredentialGenerationChanges(() => forgetWayBack()) };
  return token;
}

/**
 * Keeps the way back in place of any other. The token goes along with the climb, so only the drawer that opens for
 * this tap can use it. `generation` is the account that watched. Undefined when that one is gone by now.
 */
export function keepWayBack(generation: number, open: () => void): string | undefined {
  return keep(generation, { open, under: null });
}

/** The same for a video that stays where it is, under the drawer. */
export function keepVideoUnder(generation: number, under: VideoUnder): string | undefined {
  return keep(generation, { open: null, under });
}

/** Whether nothing has ended it yet. */
export function isWayBackKept(token: string): boolean {
  return kept?.token === token;
}

/** The video under the drawer, while the way back to it lasts. */
export function videoUnder(): VideoUnder | null {
  return kept?.under ?? null;
}

/** Once. Null when it was dropped meanwhile, or when the video never went. */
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
