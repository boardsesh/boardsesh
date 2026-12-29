import { expect, it } from 'vitest';
import { TAB_BADGE_CONNECTED, TAB_BADGE_LIVE, tabBadgeColor } from '../tab-badge';

it('has the live color for a session, and the success color for a board or anything else', () => {
  const badges = [TAB_BADGE_LIVE, TAB_BADGE_CONNECTED, 3];
  expect(badges.map(tabBadgeColor)).toEqual(['live', 'success', 'success']);
});
