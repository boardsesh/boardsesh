import { SHARED_EVENTS, type ProfileTabId } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';

/** Fires `Profile Tab Switched` for a real change of sub-tab; re-selecting the current tab is not one. */
export function trackProfileTabSwitch(current: ProfileTabId, next: ProfileTabId, own: boolean) {
  if (current === next) {
    return;
  }
  track(SHARED_EVENTS.ProfileTabSwitched, { tab: next, own });
}
