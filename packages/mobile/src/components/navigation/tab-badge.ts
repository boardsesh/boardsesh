/**
 * Record-tab badge state, carried on React Navigation's `tabBarBadge` screen
 * option.
 *
 * `tabBarBadge` is typed `string | number` (display text on the stock bar), but
 * `MaterialTabBar` draws the badge as a colour DOT with no text — the value is
 * never rendered, it only selects the dot colour. That makes the option the one
 * per-screen channel available for the state, at the cost of an implicit
 * producer/consumer contract, so both ends go through this module:
 *
 * - producer: the Record and Profile `Tabs.Screen`s in `TabLayoutView.tsx`
 * - consumer: `tabBadgeColor` in `MaterialTabBarView.tsx`, and `TabLayoutView.tsx` for the native bar
 *
 * Record and Profile are the screens that set one. If another ever needs one, give it
 * a value from here (or extend the union) rather than a bare string: a badge value that
 * isn't one of these renders in the connected colour, and a numeric count would
 * render as a plain dot because this bar draws no badge text.
 */

/** A live party session is running. */
export const TAB_BADGE_LIVE = 'live';

/** A board is connected over Bluetooth, no live session. */
export const TAB_BADGE_CONNECTED = 'connected';

/** Profile: a video of theirs is on its way. */
export const TAB_BADGE_POSTING = 'posting';

/** Profile: one of them didn't go up. */
export const TAB_BADGE_FAILED = 'failed';

/** What Profile's dot says. Null for none. */
export type ProfileBadge = typeof TAB_BADGE_POSTING | typeof TAB_BADGE_FAILED | null;

export type TabBadgeState = typeof TAB_BADGE_LIVE | typeof TAB_BADGE_CONNECTED | NonNullable<ProfileBadge>;

type BadgeColor = 'live' | 'success' | 'primary' | 'error';
const COLORS: Record<TabBadgeState, BadgeColor> = {
  [TAB_BADGE_LIVE]: 'live',
  [TAB_BADGE_CONNECTED]: 'success',
  [TAB_BADGE_POSTING]: 'primary',
  [TAB_BADGE_FAILED]: 'error',
};

/** The brand colour of the dot, in the one place that compares badge values. Any other value (including a future
 *  count) has the connected colour. */
export function tabBadgeColor(badge: unknown): BadgeColor {
  return Object.entries(COLORS).find(([state]) => state === badge)?.[1] ?? 'success';
}
