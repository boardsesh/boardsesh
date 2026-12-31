// When to ask for a fresh signed link to a climb video. A link is good for one to two hours
// (`packages/backend/src/services/hosted-beta/playback-links.ts`), so a player open longer asks for
// another before the one it has ends. The browser app's player and www's player each keep their
// own hook and timer and read the timing from here.

/** A new link this long before the old one ends, so a seek near the end still has a good one. */
const REFRESH_LEAD_MS = 60_000;
/** Never sooner than this, so a link that is already out, or a clock that is off, cannot ask in a loop. */
const REFRESH_FLOOR_MS = 5_000;
/** The longest wait `setTimeout` takes. A link never lasts that long, but a wrong date could. */
const LONGEST_TIMEOUT_MS = 2_147_483_647;
/** The most a run of links that look ended on arrival backs off to. */
const BACKOFF_CEILING_MS = 5 * 60_000;

/** How long to wait before asking for a new link to a video that plays from one ending at `expiresAt`. */
export function refreshDelay(expiresAt: string, now: number): number {
  const endsAt = Date.parse(expiresAt);
  if (Number.isNaN(endsAt)) {
    return REFRESH_FLOOR_MS;
  }
  return Math.min(Math.max(endsAt - now - REFRESH_LEAD_MS, REFRESH_FLOOR_MS), LONGEST_TIMEOUT_MS);
}

/**
 * The wait before the next link, and how many links in a row have looked ended on arrival. A browser clock that runs
 * ahead of the server's by more than a link's life sees every link as ended: without this it would ask every five
 * seconds for as long as the page is open. Each such link in a row doubles the wait, up to five minutes, and the
 * first link with time left on it starts over.
 */
export function nextRefresh(
  expiresAt: string,
  now: number,
  floorsInARow: number,
): { delay: number; floorsInARow: number } {
  const delay = refreshDelay(expiresAt, now);
  if (delay > REFRESH_FLOOR_MS) {
    return { delay, floorsInARow: 0 };
  }
  const backedOff = Math.min(REFRESH_FLOOR_MS * 2 ** Math.min(floorsInARow, 16), BACKOFF_CEILING_MS);
  return { delay: backedOff, floorsInARow: floorsInARow + 1 };
}
