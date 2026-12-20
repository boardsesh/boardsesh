// The New climb editor's vertical budget, extracted so the arithmetic can be
// asserted rather than eyeballed on a device.
//
// It is worth pinning: the board is the surface, and every dp reserved here is
// a dp of climb the setter cannot see. Both constants below were wrong before
// #5189 — one under-counted what it reserved, the other over-counted by a sixth
// of the board on a small phone — and neither error was visible from the code.

/**
 * Space the top bar, action bar, draft-status line and safe areas need, so the
 * board leaves the tools on screen without scrolling.
 *
 * Every term, with where it comes from, so the sum can be re-checked without a
 * device. It was derived for the old bottom-sheet drawer's peek; the editor is
 * a full-height modal now, and the sheet-only terms carry over as the iOS
 * pageSheet's own top gap and slack:
 *
 * - 24 — the gap an iOS pageSheet leaves above itself (was the drawer's grabber)
 * - 8  — slack (was the drawer scroll's paddingTop)
 * - 68 — the top bar (12 padding x 2 + a 44dp control, `minHeight: 56` floor)
 * - 8  — `boardSection`'s marginTop, above the board itself
 * - 210 — the action bar: 70 brush row + 52 Put on board row (8 gap + the
 *   44dp wall button) + 56 tool row + 32 status line
 * - 12 — deliberate slack, absorbing a taller locale or one Dynamic Type step
 *
 * = 330. Five measured terms and one buffer; the buffer is listed so the column
 * adds up to the constant rather than to 318 and reading as an error. The 12dp
 * "hint of the form below the tools" went with the form, which moved to the
 * Details step; Put on board took its place and 40dp more.
 *
 * Before #5189 this was 324: 46dp of unclaimed slack taken straight off the
 * board on every screen, in every state. Erring high is cheap but it is not free.
 */
export const ABOVE_FOLD_CHROME = 330;
/** Initial compact action bar budget; live layout replaces it for translated or larger text. */
export const CREATE_ACTION_BAR_HEIGHT = 210;

/**
 * The route transport card, which carries the whole route control set: marginTop
 * 8 + paddingVertical 12 x 2 + the 32dp frame-strip row + an 8dp row gap + the
 * 44dp transport row.
 *
 * A contract with `PlaybackControls`' strip mode — if the rendered card and this
 * number disagree, the board is sized against the wrong content height.
 *
 * The strip row is exactly one chip tall. It was 44 while a labelled "+ Add
 * frame" `Button` sat in it: `Button` sizes itself from `minHeight` and exposes
 * no `hitSlop`, so unlike the frame chips it could not borrow the missing 12dp.
 * Add and remove are now one icon capsule in the transport row's left slot — the
 * empty space beside prev/play/next — which meets the touch floor there and
 * hands the 12dp back to the board.
 *
 * It replaces far more than it costs: an 84dp card plus a detached 52dp button
 * row (136 total) before #5189, and 128 in that PR's first cut.
 */
export const PLAYBACK_TRANSPORT_RESERVE = 116;

/**
 * Floor on the board's height. A board this small is already unusable, so
 * reaching it means the reserves above are lying about what fits, and real
 * controls get pushed below the fold. Pinned by a test at the smallest phone we
 * support so it stays unreachable.
 */
export const MIN_BOARD_HEIGHT = 200;

/**
 * The closed "My climbs" row under the tools: a 44dp tap target plus the
 * shelf's 8dp bottom padding. Reserved so step 1 still fits with no scroll; the
 * open list is not reserved (the page scrolls while it is open). A board that
 * fills the width before it fills the height (Kilter on a Pro phone) loses
 * nothing to it.
 */
export const MY_CLIMBS_ROW_HEIGHT = 44;
export const MY_CLIMBS_SHELF_PADDING = 8;

/** What the closed shelf takes from the board: nothing when it is hidden (signed out). */
export function myClimbsShelfReserve(visible: boolean, measuredRowHeight: number | undefined): number {
  if (!visible) {
    return 0;
  }
  return (measuredRowHeight ?? MY_CLIMBS_ROW_HEIGHT) + MY_CLIMBS_SHELF_PADDING;
}

export type BoardBudget = {
  windowHeight: number;
  /** Top safe-area inset. */
  insetTop: number;
  /** Bottom safe-area inset, as the modal sees it. */
  insetBottom: number;
  /** Whether the route transport is on screen — a boulder pays nothing for it. */
  showRouteTransport: boolean;
  /** Save-blocking missing-hold notice only. Secondary actions never reduce the wall. */
  missingHoldsHeight?: number;
  /** Measured brush, tool and status rows; large text can grow all three. */
  actionBarHeight?: number;
  /** The closed "My climbs" row (`myClimbsShelfReserve`). */
  myClimbsHeight?: number;
};

/** The board's height before the floor: below `MIN_BOARD_HEIGHT` the chrome no longer fits. */
function unclampedBoardHeight(budget: BoardBudget): number {
  const routeSlotReserve = budget.showRouteTransport ? PLAYBACK_TRANSPORT_RESERVE : 0;
  return (
    budget.windowHeight -
    budget.insetTop -
    budget.insetBottom -
    ABOVE_FOLD_CHROME -
    ((budget.actionBarHeight ?? CREATE_ACTION_BAR_HEIGHT) - CREATE_ACTION_BAR_HEIGHT) -
    routeSlotReserve -
    (budget.missingHoldsHeight ?? 0) -
    (budget.myClimbsHeight ?? 0)
  );
}

/** Height budget left for the board once the drawer's fixed chrome is reserved. */
export function computeBoardMaxHeight(budget: BoardBudget): number {
  return Math.max(MIN_BOARD_HEIGHT, unclampedBoardHeight(budget));
}

/**
 * Whether the closed "My climbs" row fits under the tools without pushing the
 * board onto its floor. When it does not (a route on a small phone), the row
 * would land below the fold, so the editor reserves nothing for it and offers
 * "My climbs · N" in the action bar's status line instead.
 */
export function myClimbsRowFits(budget: Omit<BoardBudget, 'myClimbsHeight'>, reserve: number): boolean {
  return reserve === 0 || unclampedBoardHeight({ ...budget, myClimbsHeight: reserve }) >= MIN_BOARD_HEIGHT;
}
