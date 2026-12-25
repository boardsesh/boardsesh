import { describe, expect, it, vi } from 'vitest';
import type { GroupedNotification } from '@boardsesh/shared-schema';

vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);

import { reactI18next } from '../../video-post/__tests__/english';
import { actorSummary, notificationCopy } from '../notification-copy';
import { notificationIconName } from '../notification-icon';

const { t } = reactI18next.useTranslation('notifications');

type Row = Partial<Pick<GroupedNotification, 'type' | 'actorCount' | 'climbName' | 'commentBody'>>;
const row = (changes: Row) =>
  ({
    uuid: 'group-1',
    type: 'comment_on_climb_video',
    entityType: 'climb_video',
    entityId: 'video-1',
    actorCount: 1,
    actors: [{ id: 'sam', displayName: 'Sam', avatarUrl: null }],
    climbName: 'Left Hand First',
    ...changes,
  }) as unknown as GroupedNotification;

/** As the row reads it. */
function read(changes: Row) {
  const notification = row(changes);
  const who = actorSummary(notification, { primary: 'Someone', secondary: 'someone' });
  const actor = who.kind === 'literal' ? who.text : t(who.textI18nKey, who.params as Record<string, string>);
  const { textI18nKey, params } = notificationCopy(notification, actor);
  return t(textI18nKey, params as Record<string, string>);
}

describe('the notices about comments on a video', () => {
  it.each<[Row, string]>([
    [{ commentBody: 'So smooth' }, 'Sam commented on your video: "So smooth"'],
    [{ commentBody: 'So smooth', actorCount: 5 }, 'Sam and 4 others commented on your video: "So smooth"'],
    [{}, 'Sam commented on your video on Left Hand First'],
    [{ actorCount: 5 }, 'Sam and 4 others commented on your video on Left Hand First'],
    [{ climbName: null }, 'Sam commented on your video'],
    [{ climbName: null, actorCount: 5 }, 'Sam and 4 others commented on your video'],
    [{ type: 'comment_reply', commentBody: 'Yes, on the edge' }, 'Sam replied: "Yes, on the edge"'],
    [{ type: 'comment_reply' }, 'Sam replied to your comment'],
    [{ type: 'comment_reply', actorCount: 5 }, 'Sam and 4 others replied to your comment'],
  ])('%o', (changes, words) => expect(read(changes)).toBe(words));

  it('has the speech bubble, as other comments do', () => {
    const icons = (['comment_on_climb_video', 'comment_on_climb'] as const).map((type) => notificationIconName(type));
    expect(icons[0]).toBe(icons[1]);
  });
});
