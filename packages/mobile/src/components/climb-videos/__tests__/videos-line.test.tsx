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
    discard: (id: string) => phone.done.push(`discard ${id}`),
  },
}));
vi.mock('../../Text', () => ({
  Text: ({ children, accessibilityLabel, numberOfLines }: TextGiven) => (
    <p aria-label={accessibilityLabel} data-lines={numberOfLines}>
      {children}
    </p>
  ),
}));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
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
import { useVideoNews } from '../use-video-news';
import { VideosLine } from '../VideosLine';

type TextGiven = { children: string; accessibilityLabel?: string; numberOfLines?: number };

const opened = vi.fn();
const refetch = vi.fn();
type Shown = {
  posts?: PostView[];
  rows?: ClimbVideo[];
  isError?: boolean;
  isKnown?: boolean;
  onSeePosting?: () => void;
};
function line({ posts = [], rows = [row({ id: 'kims' })], isError = false, isKnown = true, onSeePosting }: Shown) {
  const items = mergeVideos({ posts, rows, gone: new Set(), links: [], linkKey: () => '', linkOf: (link) => link });
  return (
    <VideosLine
      items={items}
      inTheLine={videoInTheLine(items)}
      isKnown={isKnown}
      isError={isError}
      refetch={refetch}
      onSeeWhy={opened}
      onSeePosting={onSeePosting}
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
    [mine({ kind: 'waiting-for-wifi' }), 'Waiting for Wi‑Fi.', 'Post now'],
    [mine({ kind: 'mobile-data-question' }, { bytes: 184_000_000 }), 'Use 184 MB of mobile data?', 'Post now'],
    [mine({ kind: 'almost-live' }), 'Almost live. You can close Boardsesh.', null],
    [mine({ kind: 'failed', reason: 'expired', canTryAgain: true }), 'Yours didn’t post.', 'Try again'],
    [mine({ kind: 'failed', reason: 'too-long', canTryAgain: false }), 'Yours didn’t post.', 'See why'],
    [mine({ kind: 'failed', reason: 'removed', canTryAgain: false }), 'Yours was deleted.', 'Remove this video'],
    [{ rows: [myRow({ state: 'REMOVED' })] }, 'Yours was deleted.', null],
    [{ rows: [myRow({ state: 'UPLOADING' })] }, 'Yours is posting.', null],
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
    rerender(line(mine({ kind: 'failed', reason: 'removed', canTryAgain: false })));
    fireEvent.click(screen.getByRole('button'));
    expect(phone.done.at(-1)).toBe('discard video-1');
  });

  it('opens how all of theirs are doing with a tap on the words, until it is on the climb', () => {
    const onSeePosting = vi.fn();
    const { rerender } = render(line({ ...mine(UPLOADING), onSeePosting }));
    fireEvent.click(screen.getByRole('button', { name: 'Posting yours.' }));
    expect(onSeePosting).toHaveBeenCalledTimes(1);
    rerender(line({ ...mine({ kind: 'live' }), onSeePosting }));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('never cuts a sentence, at any text size', () => {
    for (const fontScale of [1, 1.35, 3]) {
      native.fontScale = fontScale;
      render(line(mine({ kind: 'mobile-data-question' }, { bytes: 142_000_000 })));
      expect(screen.getByRole('paragraph').getAttribute('data-lines')).toBeNull();
      cleanup();
    }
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
  /** Whatever holds the line, whether the line is there or not. */
  function Host({ posts = [], rows = [row({ id: 'kims' })], climbUuid = 'climb-1' }: Shown & { climbUuid?: string }) {
    const items = mergeVideos({ posts, rows, gone: new Set(), links: [], linkKey: () => '', linkOf: (link) => link });
    useVideoNews(climbUuid, { items, inTheLine: videoInTheLine(items) });
    return null;
  }

  it('is the news, and never a percentage', () => {
    const { rerender } = render(<Host {...mine({ kind: 'queued' })} />);
    // What was there when the screen opened is read with it.
    expect(heard()).toEqual([]);
    rerender(<Host {...mine(UPLOADING, { percent: 1 })} />);
    expect(heard()).toEqual(['Posting yours.']);
    rerender(<Host {...mine(UPLOADING, { percent: 60 })} />);
    expect(heard()).toEqual([]);
    rerender(<Host {...mine({ kind: 'almost-live' })} />);
    rerender(<Host {...mine({ kind: 'live' })} />);
    expect(heard()).toEqual(['Almost live. You can close Boardsesh.', 'It’s on the climb.']);
  });

  it('is the line without its percentage', () => {
    render(line(mine(UPLOADING, { percent: 60 })));
    expect(screen.getByRole('paragraph').getAttribute('aria-label')).toBe('Posting yours.');
  });

  it('is nothing when their video was deleted', () => {
    const { rerender } = render(<Host {...mine(UPLOADING)} />);
    rerender(<Host />);
    expect(heard()).toEqual([]);
  });

  it('is nothing for a video that was there before this screen heard of it, or for another climb', () => {
    const { rerender } = render(<Host />);
    rerender(<Host {...mine(UPLOADING)} />);
    rerender(<Host {...mine({ kind: 'almost-live' })} climbUuid="climb-2" />);
    expect(heard()).toEqual([]);
  });

  it('comes from the screen in front, not from the climb under it', () => {
    const { rerender } = render(<Host {...mine(UPLOADING)} />);
    phone.focused = false;
    rerender(<Host {...mine({ kind: 'almost-live' })} />);
    phone.focused = true;
    rerender(<Host {...mine({ kind: 'almost-live' })} />);
    expect(heard()).toEqual([]);
  });
});
