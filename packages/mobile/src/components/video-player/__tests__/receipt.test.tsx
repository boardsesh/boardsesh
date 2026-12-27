// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { app, resetApp } from './fake-app';
import './player-harness';

import { defaultEdit } from '@boardsesh/video-edit';
import { post, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { shownPost } from '../../../lib/climb-videos/shown-video';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import type { PostView } from '../../../lib/video-post/post-views';
import { players } from '../../video-compare/__tests__/fake-video';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import type { VideoPostTarget } from '../../video-post/video-post-target';
import type { InstagramSource } from '../../video-editor/instagram-source';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// The page of a video straight after Post. It is the receipt too: it does all that the old one did.

const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const released = vi.fn();
const openedThere = vi.fn();
const edit = { ...defaultEdit(20_000), trim: { startMs: 4_000, endMs: 10_000 } };
const original: InstagramSource = {
  target: { climb } as unknown as VideoPostTarget,
  uri: 'picked.mov',
  width: 2160,
  height: 3840,
  clipMs: 20_000,
  bytes: 90_000_000,
  edit,
  isLent: false,
  isSend: true,
  isPosted: true,
  onOpened: openedThere,
  release: released,
};
const settled = () => act(async () => {});
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const text = () => document.body.textContent ?? '';
/** The labelled button. The one of the rail is an icon with the same name, and comes first. */
const labelled = () => screen.queryAllByRole('button', { name: 'Share to Instagram' }).slice(1);

async function openReceipt(
  status: PostStatus,
  changes: Partial<PostView> = {},
  from: InstagramSource | null = original,
) {
  app.posts = [post({ status, ...changes })];
  openVideo({ video: shownPost(app.posts[0]), climb, board, justPosted: { original: from } }, { replaces: true });
  const page = () => <VideoScreen id="video-1" onClose={() => {}} />;
  const view = render(page());
  await settled();
  const becomes = async (next: PostStatus, more: Partial<PostView> = {}) => {
    app.posts = [post({ status: next, ...more })];
    view.rerender(page());
    await settled();
  };
  return { ...view, becomes };
}

beforeEach(() => {
  resetApp();
  resetNative();
  players.length = 0;
  released.mockClear();
  openedThere.mockClear();
  app.kept.set('picked.mov', 90_000_000);
  app.links = async () => ({ hlsUrl: 'https://videos/one.m3u8', mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);

describe('the page of a video straight after Post', () => {
  it('takes the place of Post, so Close leaves both', async () => {
    await openReceipt(UPLOADING);
    expect([app.replaced, app.pushed]).toEqual([[{ pathname: '/video', params: { id: 'video-1' } }], []]);
  });

  it('follows the upload, and says that it is up and who can watch', async () => {
    const { becomes } = await openReceipt(UPLOADING);
    expect(text()).toContain('Uploading, 43%. You can close this.');
    await becomes({ kind: 'live' });
    expect(text()).not.toContain('Uploading');
    expect(text()).toContain('It’s on the climb. Everyone can watch.');
    expect(app.successes).toBe(1);
    expect(native.said.at(-1)).toContain('It’s on the climb.');
  });

  it.each([
    ['everyone', 'Everyone'],
    ['followers', 'followers'],
    ['only-you', 'Only you'],
  ] as const)('names %s as the one who can watch', async (who, words) => {
    app.whoWatches = who as typeof app.whoWatches;
    await openReceipt({ kind: 'live' });
    expect(text().toLowerCase()).toContain(words.toLowerCase());
    // It was up when they got here, so there is nothing to feel.
    expect(app.successes).toBe(0);
  });

  it('asks before it uses mobile data, with the size and both answers', async () => {
    await openReceipt({ kind: 'mobile-data-question' }, { bytes: 184_000_000 });
    expect(text()).toContain('Use 184 MB of mobile data?');
    await press('Wait for Wi-Fi');
    expect(app.done).toEqual(['wait for wifi with video-1']);
    await press('Post now');
    expect(app.done.at(-1)).toBe('mobile data for video-1');
  });

  it('keeps the size in sight while it waits for Wi-Fi, and can still go now', async () => {
    await openReceipt({ kind: 'waiting-for-wifi' }, { bytes: 184_000_000 });
    expect(text()).toContain('184 MB');
    await press('Post now');
    expect(app.done).toEqual(['mobile data for video-1']);
  });

  it('says what went wrong, and tries again', async () => {
    await openReceipt({ kind: 'failed', reason: 'expired', canTryAgain: true });
    expect(text()).toContain('The upload took too long.');
    await press('Try again');
    expect(app.done).toEqual(['again video-1']);
  });

  it('offers no second try where that can not work', async () => {
    await openReceipt({ kind: 'failed', reason: 'unreadable', canTryAgain: false });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('Share to Instagram on that page', () => {
  it('is a labelled button, until Instagram has opened', async () => {
    await openReceipt(UPLOADING);
    expect(labelled()).toHaveLength(1);
    fireEvent.click(labelled()[0]);
    await settled();
    await press('Instagram opens');
    await press('Back');
    expect(labelled()).toHaveLength(0);
    // The one on the side stays.
    expect(screen.getByRole('button', { name: 'Share to Instagram' })).toBeTruthy();
  });

  it('is not there on the same page from anywhere else', async () => {
    app.posts = [post({ status: UPLOADING })];
    openVideo({ video: shownPost(app.posts[0]), climb, board });
    render(<VideoScreen id="video-1" onClose={() => {}} />);
    await settled();
    expect(labelled()).toHaveLength(0);
  });

  it('starts from the file they picked, and keeps it for the next time', async () => {
    await openReceipt(UPLOADING);
    fireEvent.click(labelled()[0]);
    await settled();
    expect(app.instagram).toMatchObject({ uri: 'picked.mov', width: 2160, height: 3840, edit });
    await press('Instagram opens');
    expect(openedThere).toHaveBeenCalledTimes(1);
    await press('Back');
    expect(released).not.toHaveBeenCalled();
    cleanup();
    expect(released).toHaveBeenCalledTimes(1);
  });

  it('takes the copy of this phone once the picked file is gone', async () => {
    app.kept.clear();
    await openReceipt(UPLOADING);
    fireEvent.click(labelled()[0]);
    await settled();
    expect(app.instagram).toMatchObject({ uri: 'file:///kept/video-1.mp4', isLent: true });
  });
});
