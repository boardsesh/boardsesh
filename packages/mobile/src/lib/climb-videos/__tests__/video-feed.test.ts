import { afterEach, describe, expect, it } from 'vitest';
import { shownRow } from '../shown-video';
import { NO_PAGES, withFeedPage } from '../feed-pages';
import { whyInFeed } from '../feed-reason';
import { goneVideos } from '../gone-videos';
import { row } from './fixture';
import type { ClimbVideoFeed } from '../../video-post/climb-video-requests';
import { reactI18next } from '../../../components/video-post/__tests__/english';

const page = (ids: readonly string[], changes: Partial<ClimbVideoFeed> = {}): ClimbVideoFeed => ({
  items: ids.map((id) => ({ reason: 'TRIED', video: row({ id }) })),
  endCursor: 'next',
  hasMore: true,
  openForHome: true,
  ...changes,
});
const { t: english } = reactI18next.useTranslation('video');
const NOBODY: ReadonlySet<string> = new Set();
const ids = ({ videos }: { videos: readonly { id: string }[] }) => videos.map(({ id }) => id);

afterEach(() => goneVideos.clear());

describe('the pages of the feed', () => {
  it('follow each other, and a video that comes again keeps its place and its reason', () => {
    const first = withFeedPage(NO_PAGES, page(['one', 'two', 'one']), NOBODY);
    expect(ids(first)).toEqual(['one', 'two']);
    const again = page(['two', 'three'], { endCursor: 'later' });
    const second = withFeedPage(
      first,
      { ...again, items: again.items.map((item) => ({ ...item, reason: 'FOLLOWED' })) },
      NOBODY,
    );
    expect([ids(second), second.after, second.hasMore]).toEqual([['one', 'two', 'three'], 'later', true]);
    expect([...second.reasons]).toEqual([
      ['one', 'TRIED'],
      ['two', 'TRIED'],
      ['three', 'FOLLOWED'],
    ]);
    // Nothing new is the same list, so nothing is drawn again.
    expect(withFeedPage(second, page(['one', 'three']), NOBODY).videos).toBe(second.videos);
  });

  it('leave out what is off this phone', () => {
    goneVideos.hide(['two']);
    expect(ids(withFeedPage(NO_PAGES, page(['one', 'two']), goneVideos.get()))).toEqual(['one']);
  });

  it.each([
    [{ hasMore: false }, false],
    [{ endCursor: null }, false],
    [{}, true],
  ])('go on after %j: %s', (changes, hasMore) => {
    expect(withFeedPage(NO_PAGES, page(['one'], changes), NOBODY).hasMore).toBe(hasMore);
  });
});

describe('why a video is in the feed', () => {
  const kims = shownRow(row({ angle: 45 }));
  const nameless = shownRow(row({ climber: { id: 'kim', displayName: ' ', avatarUrl: null } }));
  it.each([
    ['TRIED', kims, 'You tried this'],
    ['FOLLOWED', kims, 'You follow Kim'],
    ['FOLLOWED', nameless, 'You follow this climber'],
    ['YOUR_LEVEL', kims, 'Your level at 45°'],
    ['YOUR_LAYOUT', kims, 'On your layout'],
    ['YOUR_BOARD_TYPE', kims, 'On another Kilter Board'],
    // A server that is ahead of this app, and a video whose reason nobody kept.
    ['SENT_BY_YOUR_CREW', kims, null],
    [undefined, kims, null],
  ])('%s', (reason, video, words) => {
    expect(whyInFeed(reason, video, english)).toBe(words);
  });
});
