import { expect, it } from 'vitest';
import { TAB_BADGE_CONNECTED, TAB_BADGE_FAILED, TAB_BADGE_LIVE, TAB_BADGE_POSTING, tabBadgeColor } from '../tab-badge';

it('has the success color for a board only, never for a video that is on its way or that failed', () => {
  const badges = [TAB_BADGE_LIVE, TAB_BADGE_CONNECTED, TAB_BADGE_POSTING, TAB_BADGE_FAILED];
  expect(badges.map(tabBadgeColor)).toEqual(['live', 'success', 'primary', 'error']);
});
