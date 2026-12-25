import { describe, expect, it, vi } from 'vitest';
import type { GroupedNotification } from '@boardsesh/shared-schema';

vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);

import { reactI18next } from '../../video-post/__tests__/english';
import { actorSummary, notificationCopy } from '../notification-copy';
import { notificationIconName } from '../notification-icon';

const { t } = reactI18next.useTranslation('notifications');

const likedBy = (actorCount: number, climbName: string | null = 'Left Hand First') =>
  ({
    uuid: 'group-1',
    type: 'vote_on_climb_video',
    entityType: 'climb_video',
    entityId: 'video-1',
    actorCount,
    actors: [{ id: 'sam', displayName: 'Sam', avatarUrl: null }],
    climbName,
  }) as unknown as GroupedNotification;

/** As the row reads it. */
function read(notification: GroupedNotification) {
  const who = actorSummary(notification, { primary: 'Someone', secondary: 'someone' });
  const actor = who.kind === 'literal' ? who.text : t(who.textI18nKey, who.params as Record<string, string>);
  const { textI18nKey, params } = notificationCopy(notification, actor);
  return t(textI18nKey, params as Record<string, string>);
}

describe('the notice about a like on their video', () => {
  it('says who and on which climb', () => {
    expect(read(likedBy(1))).toBe('Sam liked your video on Left Hand First');
    expect(read(likedBy(5))).toBe('Sam and 4 others liked your video on Left Hand First');
  });

  it('does without the climb when its name is not known', () => {
    expect(read(likedBy(1, null))).toBe('Sam liked your video');
  });

  it('has the heart they pressed', () => {
    expect(notificationIconName('vote_on_climb_video')).toBe('favorite.fill');
  });
});
