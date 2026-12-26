// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { asked } = vi.hoisted(() => ({
  asked: { posts: vi.fn(async (_id: string): Promise<unknown> => undefined), logs: [] as (readonly string[])[] },
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: (id: string) => asked.posts(id) }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { subscribe: () => () => {} },
  postViews: { byId: () => null },
}));
vi.mock('../use-log-extras', () => ({
  useLogExtras: (logs: readonly string[], isOn: boolean) => void (isOn && asked.logs.push(logs)),
}));

import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { logExtras, type LogExtras } from '../../../lib/climb-videos/log-extras';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { useOwnVideoAudience } from '../use-own-video-audience';

const own = shownRow(myRow({ logUuid: 'one' }));
const line = (video: ShownVideo, isOn = true) => renderHook(() => useOwnVideoAudience(video, isOn)).result;
const hearAudience = (audience: LogExtras['audience']) =>
  act(() =>
    logExtras.hear(
      ['one'],
      [{ tickUuid: 'one', likeCount: 0, viewerLiked: false, commentCount: 0, videoCount: 1, videos: [], audience }],
      logExtras.now(),
    ),
  );

beforeEach(() => {
  asked.posts.mockReset().mockResolvedValue(undefined);
  asked.logs = [];
});
afterEach(() => {
  cleanup();
  postFates.clear();
  logExtras.clear();
});

describe('who can watch a video, on the climber’s own', () => {
  it('is the word of its log, which the list has named already', () => {
    postFates.hear([myRow({ logUuid: 'one' })]);
    const result = line(own);
    expect(asked.logs).toContainEqual(['one']);
    expect(result.current).toBeNull();
    hearAudience('only_me');
    expect(result.current).toBe('Only you');
    hearAudience('followers');
    expect(result.current).toBe('Followers');
    hearAudience('public');
    expect(result.current).toBeNull();
    expect(asked.posts).not.toHaveBeenCalled();
  });

  it('first asks which log it is on when no list said so', async () => {
    asked.posts.mockResolvedValue(myRow({ logUuid: 'one' }));
    hearAudience('only_me');
    const result = line(own);
    await act(async () => {});
    expect(result.current).toBe('Only you');
  });

  it('asks nothing about somebody else’s, one that is not live, or a page that is not on screen', () => {
    hearAudience('only_me');
    postFates.hear([myRow({ logUuid: 'one' })]);
    const videos: [ShownVideo, boolean][] = [
      [shownRow(row({ logUuid: 'one' })), true],
      [shownRow(myRow({ state: 'PROCESSING', logUuid: 'one' })), true],
      [own, false],
    ];
    expect(videos.map(([video, isOn]) => line(video, isOn).current)).toEqual([null, null, null]);
    expect([asked.logs, asked.posts.mock.calls]).toEqual([[], []]);
  });
});
