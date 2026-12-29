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
 * - producer: the Record `Tabs.Screen` in `TabLayoutView.tsx`
 * - consumer: `tabBadgeColor` in `MaterialTabBarView.tsx`, and `TabLayoutView.tsx` for the native bar
 *
 * Record is the screen that sets one. If another ever needs one, give it
 * a value from here (or extend the union) rather than a bare string: a badge value that
 * isn't one of these renders in the connected colour, and a numeric count would
 * render as a plain dot because this bar draws no badge text.
 */

/** A live party session is running. */
export const TAB_BADGE_LIVE = 'live';

/** A board is connected over Bluetooth, no live session. */
export const TAB_BADGE_CONNECTED = 'connected';

export type TabBadgeState = typeof TAB_BADGE_LIVE | typeof TAB_BADGE_CONNECTED;

type BadgeColor = 'live' | 'success';
const COLORS: Record<TabBadgeState, BadgeColor> = {
  [TAB_BADGE_LIVE]: 'live',
  [TAB_BADGE_CONNECTED]: 'success',
};

/** The brand colour of the dot, in the one place that compares badge values. Any other value (including a future
 *  count) has the connected colour. */
export function tabBadgeColor(badge: unknown): BadgeColor {
  return Object.entries(COLORS).find(([state]) => state === badge)?.[1] ?? 'success';
}
