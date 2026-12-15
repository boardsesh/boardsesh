import { describe, it, expect } from 'vitest';
import type { NotificationType } from '@boardsesh/shared-schema';
import { iconMap } from '../../icon-map';
import { notificationIconName } from '../notification-icon';
import { ALL_TYPES } from './notification-types';

describe('notificationIconName', () => {
  it.each(ALL_TYPES)('returns a real iconMap key for %s', (type) => {
    // A typo here ships a row with no glyph, which no type error would catch.
    expect(iconMap[notificationIconName(type)]).toBeDefined();
  });

  it('groups the icons the way web does', () => {
    expect(notificationIconName('comment_reply')).toBe(notificationIconName('comment_on_climb'));
    expect(notificationIconName('vote_on_tick')).toBe(notificationIconName('vote_on_comment'));
    expect(notificationIconName('proposal_created')).toBe(notificationIconName('proposal_vote'));
    expect(notificationIconName('proposal_on_your_climb')).toBe(notificationIconName('proposal_created'));
    expect(notificationIconName('new_climb')).toBe(notificationIconName('new_climb_global'));
    expect(notificationIconName('new_follower')).not.toBe(notificationIconName('gym_claim_approved'));
  });

  it('falls back to the bell for an unknown type', () => {
    expect(notificationIconName('something_new' as NotificationType)).toBe('notification');
  });
});
