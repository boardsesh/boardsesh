// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({ phone: { focused: true, done: [] as string[] } }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => {
  const { reactI18next } = await import('../../video-post/__tests__/english');
  const session = {
    t: (key: string, values?: { count: number }) => (values ? `${values.count} videos` : key),
    i18n: { language: 'en-US' },
  };
  return {
    useTranslation: (name: string) => (name === 'session' ? session : reactI18next.useTranslation(name)),
  };
});
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused }));
vi.mock('expo-haptics', () => ({ selectionAsync: async () => {} }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    tryAgain: (id: string) => phone.done.push(`again ${id}`),
    allowMobileData: (id: string) => phone.done.push(`mobile data for ${id}`),
  },
}));
vi.mock('../../Text', () => ({
  Text: ({ children, accessibilityLabel }: { children: string; accessibilityLabel?: string }) => (
    <p aria-label={accessibilityLabel}>{children}</p>
  ),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));

import { myRow, post, row, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { mergeVideos, videoInTheLine } from '../../../lib/climb-videos/merge-videos';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import type { PostView } from '../../../lib/video-post/post-views';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import { VideosLine } from '../VideosLine';

const opened = vi.fn();
const refetch = vi.fn();
type Shown = { posts?: PostView[]; rows?: ClimbVideo[]; isError?: boolean; isKnown?: boolean };
function line({ posts = [], rows = [row({ id: 'kims' })], isError = false, isKnown = true }: Shown) {
  const items = mergeVideos({ posts, rows, gone: new Set(), links: [], linkKey: () => '' });
  return (
    <VideosLine
      items={items}
      inTheLine={videoInTheLine(items)}
      isKnown={isKnown}
      isError={isError}
      refetch={refetch}
      onOpen={opened}
    />
  );
}
const says = () => screen.getByRole('paragraph').textContent;
const mine = (status: PostStatus, changes: Partial<PostView> = {}) => ({ posts: [post({ status, ...changes })] });

beforeEach(() => {
  resetNative();
  Object.assign(phone, { focused: true, done: [] });
  opened.mockClear();
  refetch.mockClear();
});
afterEach(cleanup);

describe('the line above the cards', () => {
  it('counts the videos, and says nothing before it knows', () => {
    const { rerender } = render(line({ rows: [row(), row({ id: 'sams' })] }));
    expect(says()).toBe('2 videos');
    rerender(line({ isKnown: false }));
    expect(says()?.trim()).toBe('');
  });

  it.each<[Partial<Shown>, string, string | null]>([
    [mine(UPLOADING), 'Posting yours, 43%', null],
    [mine({ kind: 'queued' }), 'Yours is next up.', null],
    [mine({ kind: 'waiting-for-signal' }), 'Waiting for signal.', null],
    [mine({ kind: 'waiting-for-wifi' }), 'Waiting for Wi-Fi.', 'Post now'],
    [mine({ kind: 'mobile-data-question' }, { bytes: 184_000_000 }), 'Use 184 MB of mobile data?', 'Post now'],
    [mine({ kind: 'almost-live' }), 'Almost live. You can close Boardsesh.', null],
    [mine({ kind: 'failed', reason: 'expired', canTryAgain: true }), 'Yours didn’t post.', 'Try again'],
    [mine({ kind: 'failed', reason: 'too-long', canTryAgain: false }), 'Yours didn’t post.', 'See why'],
    [{ rows: [myRow({ state: 'REMOVED' })] }, 'Yours was taken down.', 'See why'],
    [{ rows: [myRow({ state: 'UPLOADING' })] }, 'Yours is on its way.', null],
    [mine({ kind: 'live' }), '2 videos', null],
  ])('replaces the count while theirs is on its way: %#', (shown, words, action) => {
    render(line(shown));
    expect(says()).toBe(words);
    expect(screen.queryByRole('button')?.textContent ?? null).toBe(action);
  });

  it('does what its button says', () => {
    const { rerender } = render(line(mine({ kind: 'failed', reason: 'expired', canTryAgain: true })));
    fireEvent.click(screen.getByRole('button'));
    rerender(line(mine({ kind: 'waiting-for-wifi' })));
    fireEvent.click(screen.getByRole('button'));
    expect(phone.done).toEqual(['again video-1', 'mobile data for video-1']);
    rerender(line(mine({ kind: 'failed', reason: 'unreadable', canTryAgain: false })));
    fireEvent.click(screen.getByRole('button'));
    expect(opened.mock.calls[0]?.[0]).toMatchObject({ id: 'video-1' });
  });

  it('says when some did not load, and asks again', () => {
    render(line({ isError: true }));
    expect(says()).toBe('mobile.betaVideos.errorTitle');
    fireEvent.click(screen.getByRole('button'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe('what a screen reader hears', () => {
  const heard = () => native.said.splice(0);

  it('is the news, and never a percentage', () => {
    const { rerender } = render(line(mine({ kind: 'queued' })));
    // What was there when the screen opened is read with it.
    expect(heard()).toEqual([]);
    rerender(line(mine(UPLOADING, { percent: 1 })));
    expect(heard()).toEqual(['Posting yours.']);
    rerender(line(mine(UPLOADING, { percent: 60 })));
    expect(heard()).toEqual([]);
    expect(screen.getByRole('paragraph').getAttribute('aria-label')).toBe('Posting yours.');
    rerender(line(mine({ kind: 'almost-live' })));
    rerender(line(mine({ kind: 'live' })));
    expect(heard()).toEqual(['Almost live. You can close Boardsesh.', 'It’s on the climb.']);
  });

  it('is nothing when their video was deleted', () => {
    const { rerender } = render(line(mine(UPLOADING)));
    rerender(line({}));
    expect(heard()).toEqual([]);
  });

  it('comes from the screen in front, not from the climb under it', () => {
    const { rerender } = render(line(mine(UPLOADING)));
    phone.focused = false;
    rerender(line(mine({ kind: 'almost-live' })));
    phone.focused = true;
    rerender(line(mine({ kind: 'almost-live' })));
    expect(heard()).toEqual([]);
  });
});
