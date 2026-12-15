/**
 * The URL of a climber's shared month (epic #8682):
 *
 *   /profile/{userId}/recap/{YYYY-MM}?tz={IANA zone}[&board={board}][&exp={unix}&sig={signature}]
 *
 * `tz` and `board` pick what the card shows. `exp` and `sig` are the owner's
 * 24-hour signature from `createProfileRecapShareLink`, which is the only thing
 * that opens a private profile's month, so `sig` is a capability like `?wall=`
 * and `?invite=`: `share-capability.ts` keeps it out of Sentry and PostHog.
 *
 * Pure and dependency-free, like the other capability modules, because
 * middleware, the observability configs and the page all read it.
 */

export const RECAP_SHARE_TIME_ZONE_PARAM = 'tz';
export const RECAP_SHARE_BOARD_PARAM = 'board';
export const RECAP_SHARE_EXPIRY_PARAM = 'exp';
export const RECAP_SHARE_SIGNATURE_PARAM = 'sig';

/** `/profile/{id}/recap/{period}`, locale prefix already stripped. */
const RECAP_SHARE_PATH = /^\/profile\/[^/]+\/recap\/[^/]+\/?$/;

/**
 * Whether a request is a shared month. Middleware marks every one `no-store` and
 * `no-referrer`: the answer changes the moment a profile turns private, and a
 * signed page's own requests must not repeat its signature.
 */
export function isProfileRecapSharePath(strippedPath: string): boolean {
  return RECAP_SHARE_PATH.test(strippedPath);
}
