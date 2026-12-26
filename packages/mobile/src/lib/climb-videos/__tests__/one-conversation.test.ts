import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ account: 1 }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.account,
}));

import { climbLogsQueryKey } from '../../graphql/query-keys';
import type { ClimbLogsPage } from '../../graphql/hooks/use-climb-logs';
import { logExtras } from '../log-extras';
import { countComments, placesOf, wishLike, type SocialPlace } from '../one-conversation';
import { videoCommentCounts } from '../video-comment-counts';
import { videoLikes, type VideoLike } from '../video-likes';
import { videoLogs } from '../video-logs';

// A log with two videos on it, one video that is on no log, and every place that has numbers about them.
const LOG: SocialPlace = { entityType: 'tick', entityId: 'log' };
const VIDEO: SocialPlace = { entityType: 'climb_video', entityId: 'video' };
const ALONE: SocialPlace = { entityType: 'climb_video', entityId: 'alone' };
const LIST = climbLogsQueryKey('me', 'kilter', 'c1', { angle: undefined, withNotes: false, sendsOnly: false });
const SESSION_CARD = ['bulkVoteSummaries', 'tick', ['log', 'other']];
const LISTED: VideoLike = { liked: false, count: 2 };

let client: QueryClient;
const extrasOf = (tickUuid: string) =>
  ({ tickUuid, likeCount: 2, viewerLiked: false, commentCount: 1, videoCount: 2, videos: [], audience: null }) as const;
const link = (id: string, logUuid: string | null) => {
  for (const { videoId } of videoLogs.learn([{ id, state: 'READY', logUuid }])) {
    videoLikes.join(videoId, 'log');
    videoCommentCounts.join(videoId, 'log');
  }
};

/** The likes as each place shows them: the Climbers card, a session card, a logbook row, and both videos. */
function likes() {
  const [page] = client.getQueryData<{ pages: ClimbLogsPage[] }>(LIST)?.pages ?? [];
  const summaries = client.getQueryData<{ entityId: string; upvotes: number; userVote: number }[]>(SESSION_CARD);
  const [log] = page?.items ?? [];
  const summary = summaries?.find(({ entityId }) => entityId === 'log');
  const extras = logExtras.get('log');
  return [
    [log?.userVote === 1, log?.upvotes],
    [summary?.userVote === 1, summary?.upvotes],
    [extras?.viewerLiked, extras?.likeCount],
    ...['video', 'second'].map((id) => {
      const { liked, count } = videoLikes.get(id) ?? LISTED;
      return [liked, count];
    }),
  ];
}
const everywhere = (liked: boolean, count: number) => Array.from({ length: 5 }, () => [liked, count]);
const comments = () => {
  const [page] = client.getQueryData<{ pages: ClimbLogsPage[] }>(LIST)?.pages ?? [];
  return [page?.items[0]?.commentCount, logExtras.get('log')?.commentCount, videoCommentCounts.get('video')];
};

/** A server that answers when it is told to. */
function slow() {
  const ends: { resolve: (like: VideoLike) => void; reject: (error: Error) => void }[] = [];
  const cast = vi.fn((_wish: boolean) => new Promise<VideoLike>((resolve, reject) => ends.push({ resolve, reject })));
  return { cast, ends };
}

beforeEach(() => {
  phone.account = 1;
  client = new QueryClient();
  const row = { uuid: 'log', upvotes: 2, userVote: 0, commentCount: 1 };
  client.setQueryData(LIST, { pages: [{ items: [row, { ...row, uuid: 'other' }] }], pageParams: [null] });
  client.setQueryData(
    SESSION_CARD,
    ['log', 'other'].map((entityId) => ({ entityId, upvotes: 2, downvotes: 0, voteScore: 2, userVote: 0 })),
  );
  logExtras.hear(['log', 'other'], [extrasOf('log'), extrasOf('other')], logExtras.now());
  link('video', 'log');
  link('second', 'log');
});
afterEach(() => {
  client.clear();
  [videoLogs, videoLikes, videoCommentCounts, logExtras].forEach((store) => store.clear());
});

describe('one heart', () => {
  it.each([
    ['the video', VIDEO],
    ['the log', LOG],
  ])('tapped on %s fills in every place at once, and shows what the server counts', async (_where, place) => {
    const { cast, ends } = slow();
    const ending = wishLike(client, place, true, LISTED, cast);
    expect(likes()).toEqual(everywhere(true, 3));
    ends[0].resolve({ liked: true, count: 5 });
    await expect(ending).resolves.toEqual({ hasFailed: false, isLost: false });
    expect(likes()).toEqual(everywhere(true, 5));
    expect(logExtras.get('other')?.likeCount).toBe(2);
  });

  it.each([
    ['the video', VIDEO],
    ['the log', LOG],
  ])('goes back in every place when a tap on %s did not arrive, and the lists are asked again', async (_, place) => {
    const refresh = vi.spyOn(client, 'invalidateQueries');
    const ending = wishLike(client, place, true, LISTED, async () => {
      throw new Error('no signal');
    });
    expect(likes()).toEqual(everywhere(true, 3));
    await expect(ending).resolves.toEqual({ hasFailed: true, isLost: true });
    expect(likes()).toEqual(everywhere(false, 2));
    expect(refresh.mock.calls.map(([what]) => what?.queryKey?.[0])).toContain('logExtras');
  });

  it('is one request at a time over both ends, and the last tap wins', async () => {
    const { cast, ends } = slow();
    const first = wishLike(client, VIDEO, true, LISTED, cast);
    // On the log, while the one from the video is still on its way.
    void wishLike(client, LOG, false, { liked: true, count: 3 }, cast);
    expect([cast.mock.calls, likes()]).toEqual([[[true]], everywhere(false, 2)]);
    ends[0].resolve({ liked: true, count: 3 });
    await vi.waitFor(() => expect(cast).toHaveBeenCalledTimes(2));
    ends[1].resolve({ liked: false, count: 2 });
    await first;
    expect([cast.mock.calls, likes()]).toEqual([[[true], [false]], everywhere(false, 2)]);
  });

  it('leaves every log alone for a video that is on none', async () => {
    await wishLike(client, ALONE, true, LISTED, async () => ({ liked: true, count: 3 }));
    expect(videoLikes.get('alone')).toEqual({ liked: true, count: 3 });
    expect(likes()).toEqual(everywhere(false, 2));
  });

  it('says nothing to the next climber on this phone when the answer comes after they signed in', async () => {
    const { cast, ends } = slow();
    const ending = wishLike(client, VIDEO, true, LISTED, cast);
    [videoLogs, videoLikes, logExtras].forEach((store) => store.clear());
    client.clear();
    // The next climber's own view of the same log.
    logExtras.hear(['log'], [extrasOf('log')], logExtras.now());
    ends[0].resolve({ liked: true, count: 9 });
    await ending;
    expect([logExtras.get('log'), videoLikes.get('log'), videoLikes.get('video')]).toEqual([
      extrasOf('log'),
      undefined,
      undefined,
    ]);
  });

  it('is not stuck when the video leaves its log while a like is on its way', async () => {
    const { cast, ends } = slow();
    const ending = wishLike(client, VIDEO, true, LISTED, cast);
    link('video', null);
    ends[0].reject(new Error('no signal'));
    await ending;
    expect(logExtras.get('log')).toMatchObject({ viewerLiked: false, likeCount: 2 });
    // The next tap on the log is sent.
    void wishLike(client, LOG, true, LISTED, cast);
    expect(cast).toHaveBeenCalledTimes(2);
  });
});

describe('one number of comments', () => {
  it.each([
    ['the video', VIDEO],
    ['the log', LOG],
  ])('goes up in every place for a comment on %s', (_where, place) => {
    videoCommentCounts.hear([{ id: 'video', commentCount: 1 }], videoCommentCounts.now());
    const settle = countComments(client, place, 1);
    expect(videoCommentCounts.get('second')).toBe(2);
    settle(true);
    settle(true);
    expect(comments()).toEqual([2, 2, 2]);
  });

  it('goes back where it showed when the comment did not arrive', () => {
    const settle = countComments(client, VIDEO, 1, 1);
    expect(comments()).toEqual([1, 1, 2]);
    settle(false);
    expect(comments()).toEqual([1, 1, 1]);
  });

  it('goes down by the replies too, and never below nothing', () => {
    countComments(client, LOG, -3)(true);
    expect(comments().slice(0, 2)).toEqual([0, 0]);
  });

  it('leaves the numbers of the next climber alone', () => {
    const settle = countComments(client, VIDEO, 1, 1);
    phone.account = 2;
    settle(true);
    expect(comments().slice(0, 2)).toEqual([1, 1]);
  });

  it('is not left one too high when the video leaves its log while a comment is on its way', () => {
    videoCommentCounts.hear([{ id: 'video', commentCount: 1 }], videoCommentCounts.now());
    const settle = countComments(client, VIDEO, 1);
    link('video', null);
    settle(false);
    expect(videoCommentCounts.get('second')).toBe(1);
  });
});

describe('the places with the same likes and comments', () => {
  it('are the log and every video on it, from either end', () => {
    const all = [LOG, VIDEO, { entityType: 'climb_video', entityId: 'second' }];
    expect([placesOf(LOG), placesOf(VIDEO)]).toEqual([all, all]);
  });

  it('are only the place itself for a video without a log, a session and a playlist', () => {
    for (const place of [ALONE, { entityType: 'session', entityId: 'log' }] as const) {
      expect(placesOf(place)).toEqual([place]);
    }
  });
});
