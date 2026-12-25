// Compare tries (mobile, docs/product/compare-tries.md): two videos of one
// climb, side by side or as a ghost. Everything stays on the phone, so these
// five events are all we ever learn about it: do climbers open it, do they line
// up a move, do they come back, and can their phone play two videos at once.
//
// Kept out of SHARED_EVENTS: www has no Compare. Nothing here names a climb, a
// climber, a file or a length. Every property is a closed union or a small count.

export const COMPARE_EVENTS = {
  // Compare was opened from one of our buttons. `source: 'new'` is two videos
  // that were only just picked, `restored` the same with the moves of an earlier
  // visit found again, `saved` a pair that was still on the phone.
  Opened: 'Compare Opened',
  // The "Compare with this reel" sheet was opened: from the ⋯ on a reel, or from
  // "Pick other videos" on a pair that has one. Set the first against `Compare Opened`
  // from the `reel` surface with source `new` or `restored`, to see how many get through
  // saving it in Instagram. `saved` never opened the sheet, so leave that out.
  ReelStarted: 'Compare Reel Started',
  // A move was lined up and saved.
  MoveLinedUp: 'Compare Move Lined Up',
  // A video could not be read or fetched, or a pair not saved. Once per attempt, and a
  // reel and a try are picked one at a time, so one visit can send several.
  PickFailed: 'Compare Pick Failed',
  // This phone could not play both, so Compare shows one climber at a time.
  FellBack: 'Compare Fell Back',
} as const;

export type CompareEventName = (typeof COMPARE_EVENTS)[keyof typeof COMPARE_EVENTS];

export const COMPARE_SURFACES = ['logbook', 'reel', 'compare', 'settings', 'share'] as const;
export type CompareSurface = (typeof COMPARE_SURFACES)[number];

export const COMPARE_SOURCES = ['new', 'restored', 'saved'] as const;
export type CompareSource = (typeof COMPARE_SOURCES)[number];

export type CompareModeProperty = 'split' | 'ghost';

/** Another try by the same climber, or somebody else's video. Never who. */
export type CompareAgainst = 'try' | 'climber';

/** `unreadable`: no length or size in the file. `error`: anything the picker or the phone's storage threw. */
export type ComparePickFailure = 'unreadable' | 'error';

/** More moves than this read as this, so the property stays a small number. */
const MOST_MOVES = 20;
const countOf = (moves: number) => (Number.isFinite(moves) ? Math.min(MOST_MOVES, Math.max(0, Math.trunc(moves))) : 0);

export type CompareOpenedProps = {
  surface: CompareSurface;
  source: CompareSource;
  against: CompareAgainst;
  mode: CompareModeProperty;
  moves: number;
};

export function compareOpened({ surface, source, against, mode, moves }: CompareOpenedProps): {
  name: typeof COMPARE_EVENTS.Opened;
  properties: CompareOpenedProps;
} {
  return { name: COMPARE_EVENTS.Opened, properties: { surface, source, against, mode, moves: countOf(moves) } };
}

export type CompareReelStartedProps = { surface: Extract<CompareSurface, 'reel' | 'compare'> };

export function compareReelStarted({ surface }: CompareReelStartedProps): {
  name: typeof COMPARE_EVENTS.ReelStarted;
  properties: CompareReelStartedProps;
} {
  return { name: COMPARE_EVENTS.ReelStarted, properties: { surface } };
}

/** `moves` counts them all, this one included. */
export type CompareMoveLinedUpProps = { mode: CompareModeProperty; moves: number };

export function compareMoveLinedUp({ mode, moves }: CompareMoveLinedUpProps): {
  name: typeof COMPARE_EVENTS.MoveLinedUp;
  properties: CompareMoveLinedUpProps;
} {
  return { name: COMPARE_EVENTS.MoveLinedUp, properties: { mode, moves: countOf(moves) } };
}

export type ComparePickFailedProps = { reason: ComparePickFailure };

export function comparePickFailed(reason: ComparePickFailure): {
  name: typeof COMPARE_EVENTS.PickFailed;
  properties: ComparePickFailedProps;
} {
  return { name: COMPARE_EVENTS.PickFailed, properties: { reason } };
}
