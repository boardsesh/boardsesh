import { Redirect, useIsFocused } from 'expo-router';
import { useNavigationEntryOverride } from '../src/providers/navigation-entry-provider';
import { getAppEntryHref } from '../src/lib/app-entry-route';

/**
 * App launcher route. Opens the tab the climber chose to start on (Home, unless
 * they picked Climbs in Settings › Home).
 * Explicit tab routes (join -> Record, deep links) keep their own target.
 */
export default function MobileHome() {
  const focused = useIsFocused();
  const entryOverride = useNavigationEntryOverride();
  return focused ? <Redirect href={entryOverride ?? getAppEntryHref()} /> : null;
}
