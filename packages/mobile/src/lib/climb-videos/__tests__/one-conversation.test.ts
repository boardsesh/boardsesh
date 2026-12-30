import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Answers = readonly { tickUuid: string; likeCount: number; viewerLiked: boolean }[];
const phone = vi.hoisted(() => ({
  account: 1,
  /** The logs that were asked about, one entry for each request. */
  asked: [] as (readonly string[])[],
  answer: async (): Promise<unknown> => null,
}));
vi.mock('../ask-log-extras', () => ({
  askLogExtras: async (logUuids: readonly string[]) => {
    phone.asked.push(logUuids);
    return phone.answer();
  },
}));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.account,
}));

import { climbLogsQueryKey } from '../../graphql/query-keys';
import type { ClimbLogsPage } from '../../graphql/hooks/use-climb-logs';
import { logExtras } from '../log-extras';
import { countComments, placesOf, refreshPlaces, wishLike, type SocialPlace } from '../one-conversation';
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
/** The lists of videos. */
const HOSTED = ['climbVideos', 'userVideos', 'climbVideoFeed', 'climbVideoCounts'];

let client: QueryClient;
const extrasOf = (tickUuid: string) =>
  ({ tickUuid, likeCount: 2, viewerLiked: false, commentCount: 1, videoCount: 2, videos: [], audience: null }) as const;
const link = (id: string, logUuid: string | null) => {
  for (const { videoId, logUuid: log } of videoLogs.learn([{ id, state: 'READY', logUuid }])) {
    videoLikes.join(videoId, log);
    videoCommentCounts.join(videoId, log);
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
  Object.assign(phone, { account: 1, asked: [], answer: async () => null });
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
  ])('goes back in every place when a tap on %s did not arrive, and only this log is asked about', async (_, place) => {
    const refresh = vi.spyOn(client, 'invalidateQueries');
    const ending = wishLike(client, place, true, LISTED, async () => {
      throw new Error('no signal');
    });
    expect(likes()).toEqual(everywhere(true, 3));
    await expect(ending).resolves.toEqual({ hasFailed: true, isLost: true });
    expect(likes()).toEqual(everywhere(false, 2));
    // Not `logExtras`, which would ask for every page of the logbook that is loaded.
    expect(refresh.mock.calls.map(([what]) => what?.queryKey?.[0])).toEqual(HOSTED);
    await vi.waitFor(() => expect(phone.asked).toEqual([['log']]));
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
    phone.account = 2;
    [videoLogs, videoLikes, logExtras].forEach((store) => store.clear());
    client.clear();
    // The next climber's own view of the same log.
    logExtras.hear(['log'], [extrasOf('log')], logExtras.now());
    ends[0].resolve({ liked: true, count: 9 });
    await ending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([logExtras.get('log'), videoLikes.get('log'), videoLikes.get('video'), phone.asked]).toEqual([
      extrasOf('log'),
      undefined,
      undefined,
      [],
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

describe('a like on a video that changes logs while it is on its way', () => {
  const arrives: VideoLike = { liked: true, count: 9 };
  const move = async (from: string | null, to: string | null, answer: VideoLike | null) => {
    link('video', from);
    const refresh = vi.spyOn(client, 'invalidateQueries');
    const { cast, ends } = slow();
    const ending = wishLike(client, VIDEO, true, LISTED, cast);
    link('video', to);
    if (answer) {
      ends[0].resolve(answer);
    } else {
      ends[0].reject(new Error('no signal'));
    }
    const result = await ending;
    await vi.waitFor(() => expect(phone.asked).toHaveLength(1));
    return { result, refreshed: refresh.mock.calls.map(([what]) => what?.queryKey?.[0]) };
  };
  const likesOf = (tickUuid: string) => {
    const { viewerLiked, likeCount } = logExtras.get(tickUuid) ?? {};
    return [viewerLiked, likeCount];
  };

  it.each([
    ['another log', 'other', ['log', 'other']],
    ['no log', null, ['log']],
  ])('to %s, puts the old log back and asks how it all is', async (_where, to, asked) => {
    const { result, refreshed } = await move('log', to, arrives);
    // The 9 is about where the video is now.
    expect(likes().slice(0, 3)).toEqual(everywhere(false, 2).slice(0, 3));
    expect([likesOf('other'), videoLikes.get('log')]).toEqual([[false, 2], LISTED]);
    expect([result.isLost, phone.asked, refreshed]).toEqual([false, [asked], HOSTED]);
  });

  it('is only lost when it did not arrive', async () => {
    const { result } = await move('log', 'other', null);
    expect(result).toEqual({ hasFailed: true, isLost: true });
    expect(likesOf('log')).toEqual([false, 2]);
  });

  it('from none to a log, asks the log how it is before anything there changes', async () => {
    const { refreshed } = await move(null, 'log', arrives);
    expect([likesOf('log'), phone.asked, refreshed]).toEqual([[false, 2], [['log']], HOSTED]);
    expect(videoLikes.get('video')).toEqual(arrives);
  });
});

describe('a change of mind while the video changes logs', () => {
  const gone = async (place: SocialPlace, first: VideoLike | null) => {
    const [video, other] = [slow(), slow()];
    const ending = wishLike(client, VIDEO, true, LISTED, video.cast);
    await wishLike(client, place, false, { liked: true, count: 3 }, other.cast);
    link('video', 'other');
    if (first) {
      video.ends[0].resolve(first);
    } else {
      video.ends[0].reject(new Error('no signal'));
    }
    await vi.waitFor(() => expect(other.cast).toHaveBeenCalledTimes(1));
    return { ending, sent: [video.cast.mock.calls, other.cast.mock.calls], last: other.ends[0] };
  };

  it.each([
    ['the video', VIDEO],
    ['the log it left', LOG],
  ])('is sent to %s when that is where they tapped last', async (_where, place) => {
    const { ending, sent, last } = await gone(place, { liked: true, count: 3 });
    expect(sent).toEqual([[[true]], [[false]]]);
    // Nobody is asked before the last answer is there, because that would be old news.
    expect(phone.asked).toEqual([]);
    last.resolve({ liked: false, count: 2 });
    await expect(ending).resolves.toEqual({ hasFailed: false, isLost: false });
    expect(likes().slice(0, 3)).toEqual(everywhere(false, 2).slice(0, 3));
    await vi.waitFor(() => expect(phone.asked).toEqual([['log', 'other']]));
  });

  it.each([
    ['is lost when only the first one arrived', { liked: true, count: 3 }, true],
    ['is not lost when neither arrived, because nothing changed', null, false],
  ])('%s', async (_what, first, isLost) => {
    const { ending, last } = await gone(VIDEO, first);
    last.reject(new Error('no signal'));
    await expect(ending).resolves.toEqual({ hasFailed: true, isLost });
  });

  it('is not sent for the next climber on this phone', async () => {
    const { cast, ends } = slow();
    const ending = wishLike(client, VIDEO, true, LISTED, cast);
    void wishLike(client, VIDEO, false, { liked: true, count: 3 }, cast);
    videoLikes.clear();
    ends[0].resolve({ liked: true, count: 3 });
    await ending;
    expect(cast.mock.calls).toEqual([[true]]);
  });
});

describe('asking how a log is', () => {
  const says = (likeCount: number, viewerLiked: boolean): Answers => [{ ...extrasOf('log'), likeCount, viewerLiked }];
  const answered = async () => {
    await vi.waitFor(() => expect(phone.asked).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it('fills in every place that has it, and leaves the other logs alone', async () => {
    phone.answer = async () => says(7, true);
    await wishLike(client, VIDEO, true, LISTED, () => Promise.reject(new Error('no answer')));
    await answered();
    expect([likes(), logExtras.get('other')]).toEqual([everywhere(true, 7), extrasOf('other')]);
  });

  it('fills in a log whose heart nobody tapped here', async () => {
    phone.answer = async () => says(7, true);
    refreshPlaces(client, [LOG]);
    await answered();
    // The videos have their own list for it.
    expect([likes().slice(0, 3), videoLikes.get('log')]).toEqual([everywhere(true, 7).slice(0, 3), undefined]);
  });

  it('changes nothing about a comment that was written since', async () => {
    let end = (_answers: Answers) => {};
    phone.answer = () => new Promise((resolve) => (end = resolve));
    refreshPlaces(client, [LOG]);
    await answered();
    countComments(client, LOG, 1)(true);
    end(says(2, false));
    await answered();
    expect(logExtras.get('log')?.commentCount).toBe(2);
  });

  it('changes nothing about a like that was given since', async () => {
    let end = (_answers: Answers) => {};
    phone.answer = () => new Promise((resolve) => (end = resolve));
    refreshPlaces(client, [LOG]);
    await answered();
    await wishLike(client, LOG, true, LISTED, async () => ({ liked: true, count: 3 }));
    end(says(2, false));
    await answered();
    expect(likes()).toEqual(everywhere(true, 3));
  });

  it('says nothing to the next climber on this phone', async () => {
    phone.answer = async () => {
      phone.account = 2;
      return says(7, true);
    };
    refreshPlaces(client, [LOG]);
    await answered();
    expect(likes()).toEqual(everywhere(false, 2));
  });

  it.each([
    ['no answer', () => Promise.reject(new Error('no signal'))],
    ['an older server', async () => null],
  ])('leaves it as it is with %s', async (_why, answer) => {
    phone.answer = answer;
    refreshPlaces(client, [LOG]);
    await answered();
    expect(likes()).toEqual(everywhere(false, 2));
  });

  it('asks for no list of videos when there is no video, and for no log without one', () => {
    const refresh = vi.spyOn(client, 'invalidateQueries');
    refreshPlaces(client, [LOG]);
    expect(refresh).not.toHaveBeenCalled();
    refreshPlaces(client, [ALONE]);
    expect(refresh.mock.calls.map(([what]) => what?.queryKey?.[0])).toEqual(HOSTED);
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

describe('a comment on a video that changes logs while it is on its way', () => {
  const move = (from: string | null, to: string | null, isDone: boolean) => {
    link('video', from);
    videoCommentCounts.hear([{ id: 'video', commentCount: 1 }], videoCommentCounts.now());
    const refresh = vi.spyOn(client, 'invalidateQueries');
    const settle = countComments(client, VIDEO, 1);
    link('video', to);
    settle(isDone);
    return () => refresh.mock.calls.map(([what]) => what?.queryKey?.[0]);
  };

  it.each([
    ['another log', 'other', ['log', 'other']],
    ['no log', null, ['log']],
  ])('to %s, is not left on the old log, and both sides are asked about', async (_where, to, asked) => {
    const refreshed = move('log', to, true);
    expect([videoCommentCounts.get('second'), logExtras.get('log')?.commentCount]).toEqual([1, 1]);
    expect(logExtras.get('other')?.commentCount).toBe(1);
    await vi.waitFor(() => expect(phone.asked).toEqual([asked]));
    expect(refreshed()).toEqual(HOSTED);
  });

  it('asks nothing when it did not arrive', async () => {
    const refreshed = move('log', 'other', false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([videoCommentCounts.get('second'), phone.asked, refreshed()]).toEqual([1, [], []]);
  });

  it('from none to a log, counts there', () => {
    move(null, 'log', true);
    expect(logExtras.get('log')?.commentCount).toBe(2);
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
