// Property values for `Profile Tab Switched` and `Profile Chart Interacted`,
// registered in SHARED_EVENTS. Shipped ahead of the Profile redesign so there
// is a "before" to compare against; ids and booleans only.
//
// Switched { tab, own }: the climber changed sub-tab (own = their own profile,
// not another climber's). A real change only, never on mount.
// Interacted { chart, action, own }: at most once per chart per action per mount.

/** The Profile sub-tabs, as the ids the mobile screens use (`climbs` is labelled "Created"). */
export const PROFILE_TAB_IDS = ['progress', 'sessions', 'logbook', 'climbs', 'social'] as const;
export type ProfileTabId = (typeof PROFILE_TAB_IDS)[number];

/** One stable id per Progress chart. */
export const PROFILE_CHART_IDS = [
  'calendar',
  'weekly_activity',
  'grade_distribution',
  'flash_redpoint',
  'v_points',
] as const;
export type ProfileChartId = (typeof PROFILE_CHART_IDS)[number];

export type ProfileChartAction = 'tap' | 'zoom';

export type ProfileTabSwitchedProps = { tab: ProfileTabId; own: boolean };
export type ProfileChartInteractedProps = { chart: ProfileChartId; action: ProfileChartAction; own: boolean };
