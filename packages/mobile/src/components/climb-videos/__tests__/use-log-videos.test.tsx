// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import type { PostView } from '../../../lib/video-post/post-views';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';

const { phone, clips, queue } = vi.hoisted(() => {
  const shelf = () => {
    const listeners = new Set<() => void>();
    return {
      listeners,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    };
  };
  return {
    phone: {
      canWatch: true,
      isOn: true,
      hosted: { rows: [] as unknown[], canWatch: true, isKnown: true },
      askedForClimb: [] as boolean[],
      askedAudience: [] as { logs: readonly string[]; isOn: boolean }[],
      server: vi.fn<(id: string) => Promise<unknown>>(),
    },
    clips: { ...shelf(), byLog: new Map<string, readonly Attempt[]>() },
    queue: { ...shelf(), posts: new Map<string, PostView>() },
  };
});
vi.mock('../../../lib/attempts/log-clips', () => ({
  logClips: { subscribe: clips.subscribe, of: (uuid: string) => clips.byLog.get(uuid) ?? [] },
}));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { subscribe: queue.subscribe },
  postViews: { byId: (id: string) => queue.posts.get(id) ?? null, all: () => [...queue.posts.values()] },
}));
vi.mock('../../../lib/logbook-view-options', () => ({ useLogbookViewOptions: () => [{ videos: phone.isOn }] }));
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: phone.canWatch, canPost: false, isAsking: false }),
}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: (id: string) => phone.server(id) }));
vi.mock('../use-log-extras', () => ({
  useLogExtras: (logs: readonly string[], isOn: boolean) => void phone.askedAudience.push({ logs, isOn }),
}));
vi.mock('../use-hosted-on-climb', () => ({
  useHostedOnClimb: (_board: string, _climb: string, enabled: boolean) => {
    phone.askedForClimb.push(enabled);
    return phone.hosted;
  },
}));

import { myRow, post, row } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { logExtras, type LogExtras } from '../../../lib/climb-videos/log-extras';
import type { LogVideos } from '../../../lib/climb-videos/log-videos';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { logUuidRefusal } from '../../../lib/climb-videos/server-refuses';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import {
  useClimbLogVideos,
  useLogbookRowVideos,
  useLogPictures,
  useVideosByLog,
  type LogPictures,
} from '../use-log-videos';

const extras = (
  tickUuid: string,
  videos: readonly ClimbVideo[],
  videoCount = videos.length,
  audience: LogExtras['audience'] = null,
): LogExtras => ({
  tickUuid,
  likeCount: 0,
  viewerLiked: false,
  commentCount: 0,
  videoCount,
  videos,
  audience,
});
const hear = (...answers: LogExtras[]) =>
  act(() =>
    logExtras.hear(
      answers.map(({ tickUuid }) => tickUuid),
      answers,
      logExtras.now(),
    ),
  );
const log = (uuid: string, ...repeats: string[]) =>
  ({
    uuid,
    groupItems: repeats.length > 0 ? [uuid, ...repeats].map((each) => ({ uuid: each })) : undefined,
  }) as unknown as LogbookGroupUnit;
const settled = () => act(async () => {});
const ids = (videos: LogVideos | null) =>
  videos && [videos.posted.map(({ id }) => id), videos.saved.map(({ id }) => id)];

type Row = { ascent: LogbookGroupUnit; isOwn: boolean; pictures: LogPictures };
function rowOf(ascent: LogbookGroupUnit, { isOwn = true, pictures = 'all' }: Partial<Omit<Row, 'ascent'>> = {}) {
  const drawn = vi.fn();
  const view = renderHook(
    (props: Row) => {
      drawn();
      return useLogbookRowVideos(props.ascent, props);
    },
    { initialProps: { ascent, isOwn, pictures } },
  );
  return { ...view, drawn };
}

beforeEach(() => {
  clips.byLog.clear();
  queue.posts.clear();
  Object.assign(phone, {
    canWatch: true,
    isOn: true,
    hosted: { rows: [], canWatch: true, isKnown: true },
    askedForClimb: [],
    askedAudience: [],
    server: vi.fn(async () => undefined),
  });
});
afterEach(() => {
  cleanup();
  logExtras.clear();
  goneVideos.clear();
  postFates.renamed([...postFates.names().keys()]);
  postFates.clear();
  logUuidRefusal.forget();
});

describe('which pictures a logbook has', () => {
  it.each([
    [{ canWatch: true, isOn: true }, true, 'all'],
    [{ canWatch: true, isOn: true }, false, 'all'],
    // Watching is off or they are signed out: their own attempts on this phone are still theirs.
    [{ canWatch: false, isOn: true }, true, 'saved'],
    [{ canWatch: false, isOn: true }, false, 'off'],
    [{ canWatch: true, isOn: false }, true, 'off'],
  ] as const)('%o, own logbook %s: %s', (access, isOwn, pictures) => {
    Object.assign(phone, access);
    expect(renderHook(() => useLogPictures(isOwn)).result.current).toBe(pictures);
  });
});

describe('the videos on a row of a logbook', () => {
  it('are what the server says and what this phone has saved, each once', () => {
    hear(extras('one', [myRow({ id: 'send' })]));
    clips.byLog.set('one', [saved('clip', { postId: 'send' }), saved('try')]);
    expect(ids(rowOf(log('one')).result.current)).toEqual([['send'], ['try']]);
  });

  it('are there without the server, and say nothing it has not said', () => {
    clips.byLog.set('one', [saved('try'), saved('clip', { postId: 'send' })]);
    expect(rowOf(log('one')).result.current).toMatchObject({ total: 2, privateCount: 1 });
  });

  it('are nothing with the pictures off, whatever is known', () => {
    hear(extras('one', [myRow()]));
    clips.byLog.set('one', [saved('try')]);
    expect(rowOf(log('one'), { pictures: 'off' }).result.current).toBeNull();
    expect(clips.listeners.size).toBe(0);
    expect(ids(rowOf(log('one'), { pictures: 'saved' }).result.current)).toEqual([[], ['try']]);
  });

  it('are never the saved attempts of the viewer on the logbook of someone else', () => {
    clips.byLog.set('one', [saved('try')]);
    hear(extras('one', [row({ id: 'kims' })]));
    expect(ids(rowOf(log('one'), { isOwn: false }).result.current)).toEqual([['kims'], []]);
    expect([clips.listeners.size, queue.listeners.size]).toEqual([0, 0]);
  });

  it('are those of every log behind a row that stands for several', () => {
    hear(extras('one', [myRow({ id: 'send' })]), extras('two', [myRow({ id: 'again' })]));
    clips.byLog.set('two', [saved('try')]);
    const { result } = rowOf(log('one', 'two'));
    expect(result.current).toMatchObject({ total: 3, privateCount: 1 });
  });

  it('are counted past the end of a full list, and never when the list has them all', () => {
    const some = (length: number) => Array.from({ length }, (_, at) => myRow({ id: `video-${at}` }));
    // The climber's own count has the videos on a hidden copy of the log too, which opens nowhere.
    hear(extras('one', some(1), 2), extras('nine', some(9), 12), extras('ten', some(10), 12));
    const totals = ['one', 'nine', 'ten'].map((uuid) => rowOf(log(uuid)).result.current?.total);
    expect(totals).toEqual([1, 9, 12]);
  });

  it('are never those of the log this cell showed before', () => {
    hear(extras('one', [myRow({ id: 'send' })]));
    clips.byLog.set('one', [saved('try')]);
    const { result, rerender } = rowOf(log('one'));
    expect(result.current).not.toBeNull();
    rerender({ ascent: log('two'), isOwn: true, pictures: 'all' });
    expect(result.current).toBeNull();
    act(() => logExtras.patch('one', { likeCount: 4 }));
    expect(result.current).toBeNull();
  });

  it('stay the same object while the list builds the same rows again, and when another log changes', () => {
    hear(extras('one', [myRow()]), extras('two', []), extras('three', []));
    const { result, rerender, drawn } = rowOf(log('one', 'two'));
    const before = result.current;
    rerender({ ascent: log('one', 'two'), isOwn: true, pictures: 'all' });
    expect(result.current).toBe(before);
    drawn.mockClear();
    hear(extras('three', [myRow({ id: 'other' })]));
    act(() => clips.listeners.forEach((listener) => listener()));
    act(() => queue.listeners.forEach((listener) => listener()));
    expect(drawn).not.toHaveBeenCalled();
  });

  it('follow an upload of this phone, and a video that was just deleted', () => {
    hear(extras('one', [myRow({ id: 'video-1', state: 'UPLOADING' })]));
    queue.posts.set('video-1', post({ percent: 43 }));
    const { result } = rowOf(log('one'));
    expect(result.current?.front).toMatchObject({ video: { post: { percent: 43 } } });
    queue.posts.set('video-1', post({ percent: 71 }));
    act(() => queue.listeners.forEach((listener) => listener()));
    expect(result.current?.front).toMatchObject({ video: { post: { percent: 71 } } });
    act(() => goneVideos.hide(['video-1']));
    expect(result.current).toBeNull();
  });
});

it('a row leaves the other videos of this phone’s queue alone, and is not drawn again for them', () => {
  hear(extras('one', [myRow({ id: 'send' })]));
  const { result, drawn } = rowOf(log('one'));
  const before = result.current;
  drawn.mockClear();
  for (const percent of [43, 71]) {
    queue.posts.set('other', post({ id: 'other', percent }));
    act(() => queue.listeners.forEach((listener) => listener()));
  }
  expect([ids(result.current), drawn.mock.calls.length]).toEqual([[['send'], []], 0]);
  expect(result.current).toBe(before);
});

describe('a video in the queue of this phone, without a saved attempt', () => {
  const rows = (...logs: string[]) => logs.map((uuid) => rowOf(log(uuid)).result);
  const shown = (results: { current: LogVideos | null }[]) => results.map(({ current }) => ids(current)?.[0] ?? null);
  const live = { status: { kind: 'live' } as const, percent: 100 };

  it('is on the row of its log from the start, and on no other', () => {
    hear(extras('one', []), extras('two', []));
    const both = rows('one', 'two');
    queue.posts.set('sent', post({ id: 'sent', logUuid: 'one' }));
    act(() => queue.listeners.forEach((listener) => listener()));
    expect(shown(both)).toEqual([['sent'], null]);
    expect(both[0].current).toMatchObject({ total: 1, privateCount: 0, audience: null });
    expect(shown(rows('two', 'three'))).toEqual([null, null]);
    expect(rowOf(log('two', 'one')).result.current?.total).toBe(1);
  });

  it('is on no row while the server still has to pick its log', () => {
    hear(extras('one', []), extras('two', []));
    queue.posts.set('sent', post({ id: 'sent' }));
    const both = rows('one', 'two');
    expect(shown(both)).toEqual([null, null]);
    act(() => postFates.hear([myRow({ id: 'sent', state: 'PROCESSING', logUuid: 'two' })]));
    expect(shown(both)).toEqual([null, ['sent']]);
  });

  it('is only for the climber themselves', () => {
    queue.posts.set('sent', post({ id: 'sent', logUuid: 'one' }));
    expect(rowOf(log('one'), { isOwn: false }).result.current).toBeNull();
    expect(rowOf(log('one'), { pictures: 'off' }).result.current).toBeNull();
  });

  it('is counted once when the server or a saved attempt has it too', () => {
    queue.posts.set('sent', post({ id: 'sent', logUuid: 'one', ...live }));
    clips.byLog.set('one', [saved('clip', { postId: 'sent' })]);
    const { result } = rowOf(log('one'));
    expect(result.current).toMatchObject({ total: 1, privateCount: 0 });
    hear(extras('one', [myRow({ id: 'sent', logUuid: 'one' })]));
    expect(result.current).toMatchObject({ total: 1, privateCount: 0, posted: [{ id: 'sent' }] });
  });

  it('leaves the row of the log it was on when it went to another', () => {
    hear(extras('one', [myRow({ id: 'sent', logUuid: 'one' })]), extras('two', []));
    queue.posts.set('sent', post({ id: 'sent', logUuid: 'one', ...live }));
    const both = rows('one', 'two');
    act(() => postFates.hear([myRow({ id: 'sent', logUuid: 'two' })]));
    hear(extras('one', []), extras('two', [myRow({ id: 'sent', logUuid: 'two' })]));
    expect(shown(both)).toEqual([null, ['sent']]);
  });

  it('goes to its other log before the lists have come in again', () => {
    queue.posts.set('sent', post({ id: 'sent', logUuid: 'one', ...live }));
    const both = rows('one', 'two');
    expect(shown(both)).toEqual([['sent'], null]);
    act(() => postFates.hear([myRow({ id: 'sent', logUuid: 'two' })]));
    expect(shown(both)).toEqual([null, ['sent']]);
  });

  it('is asked about when it is up and its log does not have it, because it was moved or deleted elsewhere', async () => {
    postFates.sentHere(['sent']);
    hear(extras('one', []));
    queue.posts.set('sent', post({ id: 'sent', logUuid: 'one', ...live }));
    phone.server.mockResolvedValue(null);
    const [one] = rows('one');
    await settled();
    expect(phone.server).toHaveBeenCalledExactlyOnceWith('sent');
    expect(one.current).toBeNull();
  });

  it('is not asked about while it is still going up', () => {
    hear(extras('one', []));
    queue.posts.set('sent', post({ id: 'sent', logUuid: 'one' }));
    rows('one');
    expect(phone.server).not.toHaveBeenCalled();
  });
});

describe('who can watch the videos on a row', () => {
  it('is the word of their log, and nothing when the logs behind one row differ', () => {
    hear(extras('one', [myRow({ id: 'a' })], 1, 'followers'), extras('two', [myRow({ id: 'b' })], 1, 'only_me'));
    hear(extras('three', [], 0, 'public'));
    expect(rowOf(log('one')).result.current?.audience).toBe('followers');
    // The third has no video, so its word is about nothing here.
    expect(rowOf(log('one', 'three')).result.current?.audience).toBe('followers');
    expect(rowOf(log('one', 'two')).result.current?.audience).toBeNull();
    expect(rowOf(log('one'), { isOwn: false }).result.current?.audience).toBeNull();
  });

  it('follows the climber when they change it', () => {
    hear(extras('one', [myRow()], 1, 'public'));
    const { result } = rowOf(log('one'));
    hear(extras('one', [myRow()], 1, 'only_me'));
    expect(result.current?.audience).toBe('only_me');
  });
});

describe('the videos on a log of one climb', () => {
  const onClimb = (userId: string | null, isOwn = false) =>
    renderHook(() => useClimbLogVideos({ uuid: 'one', userId }, useVideosByLog('kilter', 'climb-1', true), isOwn))
      .result.current;

  it('are found by the log they are on', () => {
    phone.hosted.rows = [
      row({ id: 'kims', logUuid: 'one' }),
      row({ id: 'other', logUuid: 'two' }),
      row({ id: 'none' }),
    ];
    expect(ids(onClimb('kim'))).toEqual([['kims'], []]);
  });

  it.each([true, false])('may still come until the server answers or fails (%s)', (isError) => {
    Object.assign(phone.hosted, { isKnown: false, isError });
    const { result } = renderHook(() => useVideosByLog('kilter', 'climb-1', true));
    expect(result.current).toMatchObject({ isAnswered: false, isComing: !isError });
  });

  it('are never put next to a log of another climber, or one whose climber goes unnamed', () => {
    phone.hosted.rows = [row({ id: 'kims', logUuid: 'one' })];
    expect(onClimb('morgan')).toBeNull();
    expect(onClimb(null)).toBeNull();
  });

  it('leave out one that was just reported or deleted, or whose climber was blocked', () => {
    phone.hosted.rows = [row({ id: 'kims', logUuid: 'one' })];
    const { result } = renderHook(() => useVideosByLog('kilter', 'climb-1', true));
    expect([...result.current.byLog.keys()]).toEqual(['one']);
    act(() => goneVideos.hide(['kims']));
    expect([...result.current.byLog.keys()]).toEqual([]);
  });

  it('say who can watch the climber’s own, for which their logs are asked about at once', () => {
    phone.hosted.rows = [
      myRow({ id: 'send', logUuid: 'one' }),
      myRow({ id: 'try', logUuid: 'one' }),
      row({ id: 'kims', logUuid: 'two' }),
    ];
    hear(extras('one', [], 0, 'only_me'));
    expect(onClimb('alex', true)?.audience).toBe('only_me');
    expect(phone.askedAudience.at(-1)).toEqual({ logs: ['one'], isOn: true });
    // Nobody else hears about it.
    expect(onClimb('alex')?.audience).toBeNull();
  });

  it('cost no request more for a climber without a video of their own here', () => {
    phone.hosted.rows = [row({ id: 'kims', logUuid: 'two' })];
    onClimb('alex', true);
    expect(phone.askedAudience.some(({ isOn }) => isOn)).toBe(false);
  });
});

describe('a saved attempt whose post is not on the list of its log', () => {
  const POSTED = [saved('clip', { postId: 'send' }), saved('try')];
  const refusal = new Error('Cannot query field "logUuid" on type "ClimbVideo".');
  const onOwnLog = () =>
    renderHook(() =>
      useClimbLogVideos({ uuid: 'one', userId: 'alex' }, useVideosByLog('kilter', 'climb-1', true), true),
    ).result;

  it('is asked about, and is not called private before the server says that it is gone', async () => {
    clips.byLog.set('one', POSTED);
    postFates.sentHere(['send']);
    hear(extras('one', []));
    let answer = (_video: unknown) => {};
    phone.server.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result } = rowOf(log('one'));
    expect(phone.server).toHaveBeenCalledExactlyOnceWith('send');
    expect(result.current).toMatchObject({ total: 1, privateCount: 1, hasUncounted: true });
    await act(async () => answer(null));
    expect(result.current).toMatchObject({ total: 2, privateCount: 2, hasUncounted: false });
  });

  it('is not called private when another phone may still have to send it', async () => {
    clips.byLog.set('one', [saved('clip', { postId: 'not-sent-yet' }), saved('try')]);
    hear(extras('one', []));
    phone.server.mockResolvedValue(null);
    const { result } = rowOf(log('one'));
    await settled();
    expect(phone.server).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ total: 1, privateCount: 1, hasUncounted: true });
  });

  it('counts as the new post when its video went up again, and never as one that only this phone has', () => {
    clips.byLog.set('one', [saved('clip', { postId: 'before' })]);
    hear(extras('one', [myRow({ id: 'send' })]));
    const { result } = rowOf(log('one'));
    act(() => {
      postFates.sentAgain('alex', new Map([['before', 'send']]));
      goneVideos.hide(['before']);
    });
    expect(result.current).toMatchObject({ total: 1, privateCount: 0, hasUncounted: false });
    act(() => goneVideos.hide(['send']));
    expect(result.current).toMatchObject({ total: 1, privateCount: 1, posted: [] });
  });

  it('is asked about by the id its post has now', async () => {
    clips.byLog.set('one', [saved('clip', { postId: 'before' })]);
    postFates.sentAgain('alex', new Map([['before', 'send']]));
    hear(extras('one', []));
    phone.server.mockResolvedValue(myRow({ id: 'send', logUuid: 'one' }));
    const { result } = rowOf(log('one'));
    await settled();
    expect(phone.server.mock.calls).toEqual([['send']]);
    expect(result.current).toMatchObject({ total: 1, privateCount: 0, posted: [{ id: 'send' }] });
  });

  it('is on the row of the log its post is on, and on no other', async () => {
    clips.byLog.set('one', POSTED);
    const moved = myRow({ id: 'send', logUuid: 'two' });
    hear(extras('one', []), extras('two', [moved]));
    phone.server.mockResolvedValue(moved);
    const [one, two] = [rowOf(log('one')).result, rowOf(log('two')).result];
    await settled();
    expect([ids(one.current), ids(two.current)]).toEqual([
      [[], ['try']],
      [['send'], []],
    ]);
  });

  it('is found past the end of the list of the climb', async () => {
    clips.byLog.set('one', POSTED);
    phone.server.mockResolvedValue(myRow({ id: 'send', logUuid: 'one' }));
    const result = onOwnLog();
    await settled();
    expect(ids(result.current)).toEqual([['send'], ['try']]);
  });

  it('is not asked about when it was just deleted here, or is still being sent', () => {
    clips.byLog.set('one', [saved('clip', { postId: 'send' }), saved('other', { postId: 'busy' })]);
    hear(extras('one', []));
    goneVideos.hide(['send']);
    queue.posts.set('busy', post({ id: 'busy' }));
    expect(rowOf(log('one')).result.current).toMatchObject({ total: 2, privateCount: 1 });
    expect(phone.server).not.toHaveBeenCalled();
  });

  it('is not asked about in the logbook of somebody else, or while posted videos can not be watched', () => {
    clips.byLog.set('one', POSTED);
    hear(extras('one', []));
    rowOf(log('one'), { isOwn: false });
    rowOf(log('one'), { pictures: 'saved' });
    expect(phone.server).not.toHaveBeenCalled();
  });

  // The list on screen came without the names of the logs, so it proves nothing about any of them. That does not
  // change when the phone is ready to try the names again, a quarter of an hour later.
  it.each([0, 14, 16, 60])('is not called private %i minutes after an older server refused', (minutes) => {
    clips.byLog.set('one', POSTED);
    logUuidRefusal.learn(refusal, Date.now() - minutes * 60_000);
    expect(onOwnLog().current).toMatchObject({ total: 2, privateCount: 1, hasUncounted: false });
    expect(phone.server).not.toHaveBeenCalled();
  });

  it('is not called private by a list that has a video without the name of its log', () => {
    clips.byLog.set('one', POSTED);
    phone.hosted.rows = [myRow({ id: 'send', logUuid: undefined })];
    expect(onOwnLog().current).toMatchObject({ total: 2, privateCount: 1 });
  });
});
