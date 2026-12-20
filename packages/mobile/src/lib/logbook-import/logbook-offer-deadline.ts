// How long each opener of the "bring your logbook" page waits for the offer
// read. The read can be slow (it may scan the climber's ticks) and the request
// deadline has a kill switch, so each opener bounds its own wait: the first
// board pick must always land somewhere, and the MoonBoard invite waits for
// the launch gate's verdict, so that verdict must always come.

/** A new account before its first pick: after this it goes on to the board picker. */
export const FIRST_BOARD_OFFER_TIMEOUT_MS = 4000;

/** The launch gate: after this the page skips the launch, and the invite stops waiting. */
export const LAUNCH_OFFER_TIMEOUT_MS = 8000;

/**
 * Resolves with `work`'s answer, or with `fallback` once `timeoutMs` passes or
 * `work` rejects. Never rejects. `work` is not cancelled; a late answer is dropped.
 */
export function withOfferDeadline<Value>(work: Promise<Value>, timeoutMs: number, fallback: Value): Promise<Value> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), timeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}
