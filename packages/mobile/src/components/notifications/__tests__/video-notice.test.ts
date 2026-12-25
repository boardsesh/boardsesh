import { describe, expect, it, vi } from 'vitest';
import type { GroupedNotification } from '@boardsesh/shared-schema';

vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);

import { reactI18next } from '../../video-post/__tests__/english';
import { notificationCopy } from '../notification-copy';
import { notificationIconName } from '../notification-icon';
import { isVideoNoticeType, VIDEO_NOTICE_TYPES, videoIdOf, type VideoNoticeType } from '../video-notice';

const { t } = reactI18next.useTranslation('notifications');
type Said = { climb?: string | null; actors?: object[] } & Partial<
  NonNullable<GroupedNotification['climbVideoNotice']>
>;

/** One as the feed sends it. Without a `videoId` it is a feed that does not ask for the notice. */
const notice = (type: VideoNoticeType, { climb = 'Floats Your Boat', actors = [], videoId, ...how }: Said = {}) =>
  ({
    uuid: 'group-1',
    type,
    entityType: 'climb_video',
    entityId: 'video-1',
    actorCount: actors.length,
    actors,
    climbName: climb,
    climbVideoNotice: videoId ? { videoId, removedReason: null, reportOutcome: null, ...how } : undefined,
  }) as unknown as GroupedNotification;

const read = (type: VideoNoticeType, said?: Said) => {
  const { textI18nKey, params } = notificationCopy(notice(type, said), 'Sam');
  return t(textI18nKey, params as Record<string, string>);
};
const videoId = 'video-1';

describe('what a notice about a video says', () => {
  it.each<[VideoNoticeType, Said, string]>([
    ['climb_video_hidden', {}, 'Your video on Floats Your Boat is hidden while we check a report'],
    ['climb_video_taken_down', { videoId, removedReason: 'ABUSE' }, 'We took down your video on Floats Your Boat'],
    [
      'climb_video_taken_down',
      { videoId, removedReason: 'WALL_OWNER' },
      'The owner of the Spraywall removed your video on Floats Your Boat',
    ],
    ['climb_video_stays_down', {}, 'We looked again: your video on Floats Your Boat stays down'],
    ['climb_video_restored', {}, 'Your video on Floats Your Boat is back up'],
    [
      'climb_video_report_resolved',
      { videoId, reportOutcome: 'TAKEN_DOWN' },
      'We took down the video you reported on Floats Your Boat',
    ],
    [
      'climb_video_report_resolved',
      { videoId, reportOutcome: 'LEFT_UP' },
      "We checked the video you reported on Floats Your Boat. It's up, but you won't see it",
    ],
    [
      'climb_video_report_resolved',
      { videoId, reportOutcome: 'GONE' },
      'The video you reported on Floats Your Boat is gone',
    ],
  ])('%s with %o', (type, said, words) => expect(read(type, said)).toBe(words));

  it.each(VIDEO_NOTICE_TYPES)('%s still says something without the notice and without the climb', (type) => {
    for (const said of [{}, { climb: null }, { climb: null, videoId, reportOutcome: 'GONE' as const }]) {
      const words = read(type, said);
      expect(words).not.toMatch(/^items\.|\{\{|null|undefined/);
    }
  });

  // Blocking the climber can close their wall, and with it the name of the climb.
  it.each([
    ['TAKEN_DOWN', 'We took down the video you reported'],
    ['LEFT_UP', "We checked the video you reported. It's up, but you won't see it"],
    ['GONE', 'The video you reported is gone'],
  ] as const)('says what became of a report without the climb: %s', (reportOutcome, words) =>
    expect(read('climb_video_report_resolved', { climb: null, videoId, reportOutcome })).toBe(words),
  );

  it.each(VIDEO_NOTICE_TYPES)('%s never names anybody, whatever the feed sends along', (type) => {
    const actors = [{ id: 'sam', displayName: 'Sam', avatarUrl: null }];
    for (const removedReason of ['ABUSE', 'WALL_OWNER', null] as const) {
      expect(read(type, { videoId, removedReason, reportOutcome: 'LEFT_UP', actors })).not.toContain('Sam');
    }
  });

  it('has a glyph for each, and one for good news that is not the one for bad', () => {
    const glyphs = VIDEO_NOTICE_TYPES.map((type) => notificationIconName(type as GroupedNotification['type']));
    expect(glyphs).toEqual(['visibility.off', 'visibility.off', 'visibility.off', 'video', 'checkmark.circle.fill']);
  });

  it('knows its own types from the others', () => {
    expect(isVideoNoticeType('climb_video_hidden')).toBe(true);
    expect(isVideoNoticeType('new_follower')).toBe(false);
  });

  it('finds the video in the notice, or in a feed that does not ask for that yet', () => {
    expect(videoIdOf(notice('climb_video_hidden', { videoId: 'video-9' }))).toBe('video-9');
    expect(videoIdOf(notice('climb_video_hidden'))).toBe('video-1');
    expect(videoIdOf({ climbName: null, entityId: null })).toBeNull();
  });
});
