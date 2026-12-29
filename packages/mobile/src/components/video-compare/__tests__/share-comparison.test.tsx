// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SharedValue } from 'react-native-reanimated';
import { buildTimeline } from '@boardsesh/video-compare';
import type { PairRequest } from '../../../../modules/video-cut/src/pair';
import type { Comparison } from '../../../lib/video-compare/comparison';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';

const { app } = vi.hoisted(() => ({
  app: {
    states: new Set<(state: string) => void>(),
    signOuts: new Set<() => void>(),
    generation: 1,
    /** Every dialog by its title, and what gets tapped in the next ones. */
    asked: [] as string[],
    /** The buttons of each of those. */
    offered: [] as string[][],
    taps: [] as string[],
    settings: 0,
    reported: [] as unknown[],
  },
}));
const counted = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/long-tasks/let-track-close', () => ({ TRACK_CLOSES_MS: 0, letTrackClose: async () => {} }));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: counted }));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      app.states.add(listener);
      return { remove: () => app.states.delete(listener) };
    },
  },
  findNodeHandle: () => null,
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => app.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    app.signOuts.add(listener);
    return () => app.signOuts.delete(listener);
  },
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: (error: unknown) => app.reported.push(error) }));
vi.mock('../../../lib/open-app-settings', () => ({
  openAppSettings: async () => {
    app.settings += 1;
  },
}));
vi.mock('../../../providers/dialog-provider', () => {
  type Asked = { title: string; cancelValue: string; options: { value: string }[] };
  const choose = async ({ title, cancelValue, options }: Asked) => {
    app.asked.push(title);
    app.offered.push(options.map(({ value }) => value));
    return app.taps.shift() ?? cancelValue;
  };
  return { useChoose: () => choose };
});
// The real tools of the phone. This test brings its own.
vi.mock('../../../lib/instagram-share', () => ({ openReelVideo: vi.fn() }));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: vi.fn() }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  keepSharedVideo: vi.fn(),
  sharedVideoSize: vi.fn(),
  sharedVideoUri: vi.fn(),
}));
vi.mock('../../../lib/video-edit/take-picture', () => ({ takePicture: vi.fn() }));
vi.mock('../../video-player/use-share-video', () => ({ saveVideo: vi.fn() }));

import { VideoCutError } from '../../../../modules/video-cut/src';
import { CANVAS, MARK } from '../export-plan';
import type { ShareTools } from '../make-shared-video';
import { useShareComparison } from '../use-share-comparison';

const OWN = comparison({ other: { kind: 'try' } });
const SOURCES = { a: 'file:///mine.mov', b: 'file:///other.mov' };
const PICTURES = { words: { current: null }, mark: { current: null } };

function createPhone() {
  const kept = new Map<string, string>();
  const discarded: string[] = [];
  const settle = {
    finish: (_seconds?: number) => {},
    fail: (_code: 'ERR_CUT' | 'ERR_NO_SPACE' | 'ERR_UNSUPPORTED') => {},
  };
  const progress = { tell: (_fraction: number) => {} };
  let pictures = 0;
  const tools = {
    canSaveVideo: () => true,
    takePicture: vi.fn(async (_view: unknown, width: number) => {
      pictures += 1;
      return { uri: `picture-${pictures}`, width, height: width === CANVAS.width ? CANVAS.height : MARK.withHandle };
    }),
    composePair: vi.fn<ShareTools['composePair']>(
      ({ seconds, width, height }, options) =>
        new Promise((resolve, reject) => {
          progress.tell = (fraction) => options?.onProgress?.(fraction);
          settle.finish = (lasts = seconds) => resolve({ uri: 'made', seconds: lasts, width, height, bytes: 10 });
          settle.fail = (code) => reject(new VideoCutError(code, code));
          options?.signal?.addEventListener('abort', () => reject(new VideoCutError('ERR_CANCELLED', 'stopped')));
        }),
    ),
    kept: (id: string, look: string) => kept.get(`${id} ${look}`) ?? null,
    sizeOf: vi.fn(() => 10),
    keep: vi.fn((id: string, look: string, _uri: string) => {
      kept.set(`${id} ${look}`, 'kept');
      return 'kept';
    }),
    discard: (uri: string) => void discarded.push(uri),
    saveVideo: vi.fn<ShareTools['saveVideo']>(async () => 'saved'),
    openReel: vi.fn<ShareTools['openReel']>(async () => 'opened'),
    openShareSheet: vi.fn(async () => {}),
  };
  return { tools, settle, progress, discarded };
}

const pause = vi.fn();
let phone: ReturnType<typeof createPhone>;

function show(saved = OWN, names = { a: 'Try 1', b: 'Try 2' }) {
  const { videos, moves } = saved;
  const seconds = { a: videos.a.seconds, b: videos.b.seconds };
  const shown = { current: { timeline: buildTimeline({ seconds, moves }), moves, pause } };
  const fade = { get: () => 0.5 } as SharedValue<number>;
  return renderHook(() =>
    useShareComparison({
      comparison: saved,
      sources: SOURCES,
      names,
      title: 'Proud Mary',
      subtitle: 'V5 · 40°',
      shown,
      fade,
      tools: phone.tools,
    }),
  );
}
type Shown = ReturnType<typeof show>;
const flush = () => act(async () => {});
/** Taps a row of the menu, and lays out the pictures if it comes to that. */
async function pick(view: Shown, destination: 'photos' | 'reel' | 'more') {
  await act(async () => void view.result.current.pick(destination, { handle: 'sam', name: 'Sam' }));
  await standing(view);
}
async function standing({ result }: Shown) {
  await act(async () => void result.current.onStanding(PICTURES));
}

beforeEach(() => {
  phone = createPhone();
  pause.mockClear();
  counted.mockClear();
  app.states.clear();
  app.signOuts.clear();
  Object.assign(app, { generation: 1, asked: [], offered: [], taps: [], settings: 0, reported: [] });
});
afterEach(cleanup);

describe('sharing a comparison', () => {
  it('makes the video, keeps it and saves it', async () => {
    const view = show();
    await pick(view, 'photos');
    expect(pause).toHaveBeenCalled();
    expect(view.result.current.making).not.toBeNull();
    act(() => phone.progress.tell(0.627));
    expect(view.result.current.percent).toBe(62);
    const [request] = phone.tools.composePair.mock.calls[0] as [PairRequest];
    expect(request.sides.map(({ sourceUri }) => sourceUri)).toEqual([SOURCES.b, SOURCES.a]);
    expect(request.layers[0].imageUri).toBe('picture-1');
    expect(new Set(request.layers.slice(1).map(({ imageUri }) => imageUri))).toEqual(new Set(['picture-2']));
    phone.settle.finish();
    await flush();
    expect(view.result.current.making).toBeNull();
    expect(phone.tools.saveVideo).toHaveBeenCalledWith('kept');
    expect(app.asked).toEqual(['compareShare.saved']);
    expect(phone.discarded).toEqual(['picture-1', 'picture-2']);
  });

  it('sends the same one somewhere else without making it again', async () => {
    const view = show();
    await pick(view, 'photos');
    phone.settle.finish();
    await flush();
    await pick(view, 'reel');
    await pick(view, 'more');
    expect(phone.tools.composePair).toHaveBeenCalledTimes(1);
    expect(phone.tools.openReel).toHaveBeenCalledWith('kept');
    expect(phone.tools.openShareSheet).toHaveBeenCalledWith('kept');
    expect(counted.mock.calls.map(([event]) => event.properties.target)).toEqual(['photos', 'reels', 'more']);
  });

  it('makes it again once their handle is known', async () => {
    const view = show();
    phone.tools.takePicture.mockImplementation(async (_view: unknown, width: number) => {
      const markHeight = view.result.current.making?.words.handle ? MARK.withHandle : MARK.height;
      return { uri: 'picture', width, height: width === CANVAS.width ? CANVAS.height : markHeight };
    });
    for (const handle of [null, 'sam', 'sam']) {
      await act(async () => void view.result.current.pick('more', { handle, name: 'Sam' }));
      await standing(view);
      phone.settle.finish();
      await flush();
    }
    expect(phone.tools.composePair).toHaveBeenCalledTimes(2);
    expect(phone.tools.openShareSheet).toHaveBeenCalledTimes(3);
  });

  it('shares one with somebody else in it too, with a name where the page says "You"', async () => {
    const reel = 'https://www.instagram.com/reel/aaa/';
    const others: Extract<Comparison['other'], { kind: 'climber' }>[] = [
      { kind: 'climber', name: 'Ada', reel: null, video: 'theirs' },
      { kind: 'climber', name: '@ada', reel },
      { kind: 'climber', name: null, reel: null },
    ];
    for (const other of others) {
      const view = show(comparison({ other }), { a: 'compare.you', b: other.name ?? 'compare.otherClimber' });
      await act(async () => void view.result.current.pick('more', { handle: 'sam', name: 'Sam' }));
      expect(view.result.current.making?.words.names).toEqual({ a: 'Sam', b: other.name ?? 'compare.otherClimber' });
      await standing(view);
      phone.settle.finish();
      await flush();
      view.unmount();
    }
    expect(phone.tools.openShareSheet).toHaveBeenCalledTimes(others.length);
  });

  it('calls them a climber until their profile is there, and leaves two tries of their own as they are', async () => {
    const theirs = show(comparison(), { a: 'compare.you', b: '@samclimbs' });
    await act(async () => void theirs.result.current.pick('more', { handle: null, name: null }));
    expect(theirs.result.current.making?.words.names.a).toBe('compare.climber');
    const own = show();
    await act(async () => void own.result.current.pick('more', { handle: null, name: 'Sam' }));
    expect(own.result.current.making?.words.names).toEqual({ a: 'Try 1', b: 'Try 2' });
  });

  it('keeps one from Reels that came out too large', async () => {
    phone.tools.sizeOf.mockReturnValue(45_000_001);
    const view = show();
    await pick(view, 'reel');
    phone.settle.finish();
    await flush();
    expect(phone.tools.openReel).not.toHaveBeenCalled();
    expect(app.asked).toEqual(['compareShare.tooLargeForReelsTitle']);
  });

  it('stops at once, and can start over right away', async () => {
    const view = show();
    await pick(view, 'photos');
    await act(async () => {
      view.result.current.stop();
      void view.result.current.pick('photos', { handle: 'sam', name: 'Sam' });
    });
    await standing(view);
    expect(phone.tools.composePair).toHaveBeenCalledTimes(2);
    expect(view.result.current.making).not.toBeNull();
    expect(app.asked).toEqual([]);
    phone.settle.finish();
    await flush();
    expect(phone.tools.keep).toHaveBeenCalledTimes(1);
  });

  it('leaves nothing behind when the page closes or the climber signs out', async () => {
    const closed = show();
    await pick(closed, 'photos');
    closed.unmount();
    await flush();
    const left = show();
    await pick(left, 'photos');
    app.generation = 2;
    app.signOuts.forEach((tell) => tell());
    await flush();
    expect(phone.tools.keep).not.toHaveBeenCalled();
    expect(app.asked).toEqual([]);
    expect(phone.discarded).toEqual(['picture-1', 'picture-2', 'picture-3', 'picture-4']);
  });

  it('does not keep one that is not as long as the comparison', async () => {
    const view = show();
    await pick(view, 'photos');
    phone.settle.finish(3);
    await flush();
    expect(phone.tools.keep).not.toHaveBeenCalled();
    expect(phone.discarded).toContain('made');
    expect(app.asked).toEqual(['compareShare.failedTitle']);
  });

  it('makes nothing of pictures with another size than it asked for', async () => {
    phone.tools.takePicture.mockResolvedValueOnce({ uri: 'flat', width: CANVAS.width, height: 1 });
    await pick(show(), 'photos');
    expect(phone.tools.composePair).not.toHaveBeenCalled();
    expect(phone.discarded).toEqual(['flat']);
    expect(app.asked).toEqual(['compareShare.failedTitle']);
    // One pixel less is how an Android screen rounds it.
    phone.tools.takePicture.mockResolvedValueOnce({ uri: 'round', width: CANVAS.width, height: CANVAS.height - 1 });
    await pick(show(), 'photos');
    expect(phone.tools.composePair).toHaveBeenCalledTimes(1);
  });

  it('says that it failed and tries again when they want to', async () => {
    const view = show();
    app.taps = ['go'];
    await pick(view, 'photos');
    phone.settle.fail('ERR_CUT');
    await flush();
    expect(app.asked).toEqual(['compareShare.failedTitle']);
    expect(app.reported).toHaveLength(1);
    await standing(view);
    expect(phone.tools.composePair).toHaveBeenCalledTimes(2);
  });

  it('says that this phone never can, without another go or a report', async () => {
    const view = show();
    app.taps = ['go'];
    await pick(view, 'photos');
    phone.settle.fail('ERR_UNSUPPORTED');
    await flush();
    expect(app.asked).toEqual(['compareShare.unsupportedTitle']);
    expect(app.offered).toEqual([['close']]);
    expect(app.reported).toEqual([]);
    expect(view.result.current.making).toBeNull();
    expect(phone.tools.composePair).toHaveBeenCalledTimes(1);
  });

  it('knows a phone that is full, and a climber who left', async () => {
    const view = show();
    await pick(view, 'photos');
    phone.settle.fail('ERR_NO_SPACE');
    await flush();
    await pick(view, 'photos');
    app.states.forEach((tell) => tell('background'));
    phone.settle.fail('ERR_CUT');
    await flush();
    expect(app.asked).toEqual(['compareShare.fullTitle', 'compareShare.awayTitle']);
    expect(app.reported).toEqual([]);
  });

  it('shows the way to Settings when the app may not add to Photos', async () => {
    phone.tools.saveVideo.mockResolvedValue('denied');
    app.taps = ['go'];
    const view = show();
    await pick(view, 'photos');
    phone.settle.finish();
    await flush();
    expect(app.asked).toEqual(['compareShare.refusedTitle']);
    expect(app.settings).toBe(1);
    expect(counted).not.toHaveBeenCalled();
  });

  it('hands over the same video again when that failed', async () => {
    phone.tools.openShareSheet.mockRejectedValueOnce(new Error('busy'));
    app.taps = ['go'];
    const view = show();
    await pick(view, 'more');
    phone.settle.finish();
    await flush();
    expect(app.asked).toEqual(['compareShare.notSentTitle']);
    expect(phone.tools.openShareSheet).toHaveBeenCalledTimes(2);
  });

  it('says what is too long or too short before it makes anything', async () => {
    const lasting = (seconds: number) => {
      const { videos } = OWN;
      return comparison({
        other: { kind: 'try' },
        moves: [],
        videos: { a: { ...videos.a, seconds }, b: { ...videos.b, seconds } },
      });
    };
    await pick(show(lasting(181)), 'photos');
    await pick(show(lasting(61)), 'reel');
    await pick(show(lasting(2)), 'reel');
    expect(app.asked).toEqual(['compareShare.tooLongTitle', 'compareShare.tooLongForReelsTitle', 'sent.tooShort']);
    expect(phone.tools.composePair).not.toHaveBeenCalled();
    await pick(show(lasting(61)), 'more');
    expect(phone.tools.composePair).toHaveBeenCalledTimes(1);
  });
});
