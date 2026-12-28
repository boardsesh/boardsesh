// The QR landing param contract shared by every scan event (gym, board, climb,
// list, setter, playlist, home): the `?src=qr&medium=…` vocabulary, its strict
// parser, the href builder a printed code encodes, and the address-bar cleanup.
//
// Split out of the gym funnel module (gym-funnel.ts), which re-exports all of it,
// so existing imports keep working. Write-up:
// docs/analytics/gym-funnel-analytics.md, "QR landing param contract".

/**
 * Physical medium the scanned QR code was printed on or displayed by.
 *
 * PRODUCER REALITY: only `poster` reaches a gym page, so only `poster` fires
 * `Gym QR Scanned`, whose tracker mounts on `/gym/[gym_slug]` and nowhere else.
 * The kiosk's per-board QR (`components/kiosk/board-slot/board-install-qr.tsx`)
 * and the per-board poster (#4415) encode `/b/{slug}`, which the `/b/{slug}`
 * page carries through `gymQrAttributionQuery` onto `/b/{slug}/{angle}/list`.
 * That page counts them as `Board QR Scanned` (board-qr-events.ts), which names
 * no board and so has no `gymSlug`.
 *
 * `desktop` is not printed: it is the code a climb page shows beside its
 * "Open in your browser" button on a laptop, so a climber can carry the climb
 * to their phone. It encodes the climb page itself, which counts the scan as
 * `Climb QR Scanned` (climb-qr-events.ts). A board's climb list, a setter's
 * page and a public playlist show the same code, each encoding itself, which
 * count it as `List QR Scanned`, `Setter QR Scanned` and `Playlist QR Scanned`.
 *
 * One vocabulary and one parser for every event: a code printed today has to
 * keep parsing whichever page it is pointed at later.
 */
export const GYM_QR_MEDIUMS = ['poster', 'kiosk', 'board', 'desktop'] as const;
export type GymQrMedium = (typeof GYM_QR_MEDIUMS)[number];

// ---------------------------------------------------------------------------
// QR landing param contract
// ---------------------------------------------------------------------------
//
// Printed QR codes point at a normal Boardsesh URL with two extra params:
// `?src=qr&medium=<poster|kiosk|board|desktop>`. The landing surface reads them,
// fires its scan event once (`Gym QR Scanned` on a gym page, `Board QR Scanned`
// on a board page, `Climb QR Scanned` on a climb page, and `List QR Scanned`,
// `Setter QR Scanned` or `Playlist QR Scanned` for the desktop code on a board
// list, a setter page or a playlist), then rewrites the URL
// without them so a shared or bookmarked link doesn't re-attribute someone
// else's visit to a poster.

export const GYM_QR_SRC_PARAM = 'src';
export const GYM_QR_MEDIUM_PARAM = 'medium';
export const GYM_QR_SRC_VALUE = 'qr';

/** Shape of Next.js' `searchParams`: a repeated param arrives as an array. */
export type GymQrSearchParams = Record<string, string | string[] | undefined>;

export type GymQrLanding = {
  medium: GymQrMedium;
};

/**
 * The mediums that may land on a GYM page: a gym poster, and the kiosk and
 * board codes that once pointed there. `desktop` is a climb page's own code and
 * never names a gym, so `parseGymQrLanding` refuses it and `Gym QR Scanned`
 * cannot carry it.
 */
export const GYM_PAGE_QR_MEDIUMS = ['poster', 'kiosk', 'board'] as const satisfies readonly GymQrMedium[];
export type GymPageQrMedium = (typeof GYM_PAGE_QR_MEDIUMS)[number];

export type GymPageQrLanding = {
  medium: GymPageQrMedium;
};

function isGymQrMedium(candidate: string): candidate is GymQrMedium {
  return (GYM_QR_MEDIUMS as readonly string[]).includes(candidate);
}

function isGymPageQrMedium(medium: GymQrMedium): medium is GymPageQrMedium {
  return (GYM_PAGE_QR_MEDIUMS as readonly GymQrMedium[]).includes(medium);
}

/**
 * Recognise a QR landing with any medium in the shared vocabulary, or return
 * `null`. The landing pages narrow it to the mediums their codes print:
 * `parseGymQrLanding`, `parseBoardQrLanding`, `parseClimbQrLanding`.
 *
 * Deliberately strict — this decides whether an acquisition event fires, so
 * every ambiguity resolves to "not a QR scan":
 *  - `src` must equal `'qr'` exactly (no trimming, no case folding).
 *  - `medium` must be a known member of `GYM_QR_MEDIUMS`.
 *  - An array-valued `src` or `medium` (`?medium=kiosk&medium=poster`) is
 *    rejected outright rather than picking one, because a duplicated param is a
 *    hand-edited or crawler-mangled URL, not a scan.
 */
export function parseQrLanding(searchParams: GymQrSearchParams): GymQrLanding | null {
  // Own properties only. Next's searchParams is a plain object so this is not
  // reachable today, but the function gates an acquisition event and callers
  // will hand it whatever object they have; a `medium` inherited from a
  // prototype must never count as a scan.
  if (!Object.hasOwn(searchParams, GYM_QR_SRC_PARAM)) {
    return null;
  }
  if (!Object.hasOwn(searchParams, GYM_QR_MEDIUM_PARAM)) {
    return null;
  }
  const source = searchParams[GYM_QR_SRC_PARAM];
  const medium = searchParams[GYM_QR_MEDIUM_PARAM];
  if (typeof source !== 'string' || source !== GYM_QR_SRC_VALUE) {
    return null;
  }
  if (typeof medium !== 'string' || !isGymQrMedium(medium)) {
    return null;
  }
  return { medium };
}

/**
 * Recognise a QR landing on a gym page, or return `null`: `parseQrLanding`'s
 * strict rules, narrowed to `GYM_PAGE_QR_MEDIUMS`. `?src=qr&medium=desktop` on a
 * gym page is a hand-edited link, not a scan of anything we made.
 */
export function parseGymQrLanding(searchParams: GymQrSearchParams): GymPageQrLanding | null {
  const landing = parseQrLanding(searchParams);
  if (!landing || !isGymPageQrMedium(landing.medium)) {
    return null;
  }
  return { medium: landing.medium };
}

/**
 * Build the URL a QR code encodes.
 *
 * This output gets printed on laminated posters and stuck to gym walls, where a
 * wrong href cannot be patched afterwards. Two input shapes broke a naive
 * "append with `?` or `&`" version, so both are handled explicitly:
 *
 *  - A FRAGMENT. `/gym/x#boards` + `?src=qr` appended at the end puts the params
 *    INSIDE the fragment (`/gym/x#boards?src=qr&...`), which never leaves the
 *    browser, so the server sees no params and nothing ever fires. The fragment
 *    is split off first and re-attached last.
 *  - An EXISTING `src` OR `medium`. `/gym/x?src=email` would become
 *    `?src=email&src=qr`, which Next surfaces as a `string[]` — and
 *    `parseGymQrLanding` correctly rejects arrays, so again nothing fires. Any
 *    pre-existing copy of either param is dropped so ours always wins.
 *
 * Every other param is preserved.
 */
export function buildGymQrHref(path: string, medium: GymQrMedium): string {
  const fragmentStart = path.indexOf('#');
  const fragment = fragmentStart === -1 ? '' : path.slice(fragmentStart);
  const pathAndQuery = fragmentStart === -1 ? path : path.slice(0, fragmentStart);

  const queryStart = pathAndQuery.indexOf('?');
  const pathname = queryStart === -1 ? pathAndQuery : pathAndQuery.slice(0, queryStart);
  const params = new URLSearchParams(queryStart === -1 ? '' : pathAndQuery.slice(queryStart + 1));

  params.delete(GYM_QR_SRC_PARAM);
  params.delete(GYM_QR_MEDIUM_PARAM);
  params.append(GYM_QR_SRC_PARAM, GYM_QR_SRC_VALUE);
  params.append(GYM_QR_MEDIUM_PARAM, medium);

  return `${pathname}?${params.toString()}${fragment}`;
}

/** Decode a param NAME for comparison; a malformed `%` escape is left as-is. */
function decodeParamName(rawName: string): string {
  try {
    return decodeURIComponent(rawName.replace(/\+/g, ' '));
  } catch {
    return rawName;
  }
}

/**
 * Drop the two QR params from a search string, keeping every other param, its
 * order, AND its exact original spelling. Accepts the string with or without a
 * leading `?`; returns `''` when nothing is left, otherwise a `?`-prefixed
 * search string ready to hand to `history.replaceState`.
 *
 * Filters the raw `&`-separated pairs rather than round-tripping through
 * `URLSearchParams`, because that round-trip silently re-encodes what it keeps:
 * `?q=hello%20world` comes back as `?q=hello+world`, and a valueless `?embed`
 * comes back as `?embed=`. This result is written straight into the address bar
 * after a QR landing, so an unrelated param must not visibly change shape.
 */
export function stripGymQrParams(search: string): string {
  const query = search.startsWith('?') ? search.slice(1) : search;
  if (query === '') {
    return '';
  }

  const keptPairs = query.split('&').filter((pair) => {
    if (pair === '') {
      return false;
    }
    const rawName = pair.split('=')[0] ?? pair;
    const name = decodeParamName(rawName);
    return name !== GYM_QR_SRC_PARAM && name !== GYM_QR_MEDIUM_PARAM;
  });

  return keptPairs.length === 0 ? '' : `?${keptPairs.join('&')}`;
}
