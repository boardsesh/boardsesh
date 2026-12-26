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
  postViews: { byId: (id: string) => queue.posts.get(id) ?? null },
}));
vi.mock('../../../lib/logbook-view-options', () => ({ useLogbookViewOptions: () => [{ videos: phone.isOn }] }));
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: phone.canWatch, canPost: false, isAsking: false }),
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
import { logUuidRefusal } from '../../../lib/climb-videos/server-refuses';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import {
  useClimbLogVideos,
  useLogbookRowVideos,
  useLogPictures,
  useVideosByLog,
  type LogPictures,
} from '../use-log-videos';

const extras = (tickUuid: string, videos: readonly ClimbVideo[], videoCount = videos.length): LogExtras => ({
  tickUuid,
  likeCount: 0,
  viewerLiked: false,
  commentCount: 0,
  videoCount,
  videos,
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
  });
});
afterEach(() => {
  cleanup();
  logExtras.clear();
  goneVideos.clear();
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
    hear(extras('one', [myRow({ id: 'send' })]), extras('two', [myRow({ id: 'again' })], 12));
    clips.byLog.set('two', [saved('try')]);
    const { result } = rowOf(log('one', 'two'));
    expect(result.current).toMatchObject({ total: 14, privateCount: 1 });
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

  it('are never put next to a log of another climber, or one whose climber goes unnamed', () => {
    phone.hosted.rows = [row({ id: 'kims', logUuid: 'one' })];
    expect(onClimb('morgan')).toBeNull();
    expect(onClimb(null)).toBeNull();
  });

  it('say nothing about private while an older server can not name the logs', () => {
    clips.byLog.set('one', [saved('clip', { postId: 'send' })]);
    expect(onClimb('alex', true)).toMatchObject({ privateCount: 1 });
    logUuidRefusal.learn(new Error('Cannot query field "logUuid" on type "ClimbVideo".'));
    expect(onClimb('alex', true)).toMatchObject({ total: 1, privateCount: 0 });
  });
});
