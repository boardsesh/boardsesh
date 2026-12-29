// @vitest-environment jsdom
// Sharing a comparison as a long-running task: the pictures for its page, and the moment at the end. All the rest is
// the same as without it, in share-comparison.test.tsx.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SharedValue } from 'react-native-reanimated';
import { buildTimeline } from '@boardsesh/video-compare';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { TRACK_CLOSES_MS } from '../../../lib/long-tasks/let-track-close';
import { CANVAS, MARK } from '../export-plan';
import type { ShareTools } from '../make-shared-video';
import type { TryStills } from '../try-stills';

const { app } = vi.hoisted(() => ({ app: { isOn: true } }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => app.isOn }));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: () => {} }));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  findNodeHandle: () => null,
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: async () => {} }));
vi.mock('../../../providers/dialog-provider', () => ({ useChoose: () => async () => 'close' }));
vi.mock('../../../lib/instagram-share', () => ({ openReelVideo: vi.fn() }));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: vi.fn() }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  keepSharedVideo: vi.fn(),
  sharedVideoSize: vi.fn(),
  sharedVideoUri: vi.fn(),
}));
vi.mock('../../../lib/video-edit/take-picture', () => ({ takePicture: vi.fn() }));
vi.mock('../../video-player/use-share-video', () => ({ saveVideo: vi.fn() }));

import { useShareComparison } from '../use-share-comparison';

const saveVideo = vi.fn(async () => 'saved' as const);
let finish = () => {};
const composePair = vi.fn<ShareTools['composePair']>(
  ({ seconds, width, height }) =>
    new Promise((resolve) => {
      finish = () => resolve({ uri: 'made', seconds, width, height, bytes: 10 });
    }),
);
const tools: ShareTools = {
  canSaveVideo: () => true,
  takePicture: async (_view, width) => ({
    uri: 'picture',
    width,
    height: width === CANVAS.width ? CANVAS.height : MARK.withHandle,
  }),
  composePair,
  kept: () => null,
  sizeOf: () => 10,
  keep: () => 'kept',
  discard: () => {},
  saveVideo,
  openReel: async () => 'opened',
  openShareSheet: async () => {},
};
const stills = vi.fn<() => Promise<TryStills>>();

function show() {
  const saved = comparison({ other: { kind: 'try' } });
  const { videos, moves } = saved;
  const timeline = buildTimeline({ seconds: { a: videos.a.seconds, b: videos.b.seconds }, moves });
  const options = {
    comparison: saved,
    sources: { a: 'a.mov', b: 'b.mov' },
    names: { a: 'Try 1', b: 'Try 2' },
    title: 'Proud Mary',
    subtitle: null,
    shown: { current: { timeline, moves, pause: () => {}, stills } },
    fade: { get: () => 0.5 } as SharedValue<number>,
    tools,
  };
  return renderHook(() => useShareComparison(options)).result;
}
type Shown = ReturnType<typeof show>;
const tapPhotos = (result: Shown) =>
  act(async () => void result.current.pick('photos', { handle: 'sam', name: 'Sam' }));
const makeIt = async (result: Shown) => {
  await act(async () => void result.current.onStanding({ words: { current: null }, mark: { current: null } }));
  await act(async () => finish());
};

beforeEach(() => {
  vi.useFakeTimers();
  app.isOn = true;
  saveVideo.mockClear();
  composePair.mockClear();
  stills.mockReset().mockResolvedValue({ a: { uri: 'a.jpg' } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('starts the video at once, and shows the pictures when they come', async () => {
  const taking = Promise.withResolvers<TryStills>();
  stills.mockReturnValue(taking.promise);
  const result = show();
  await tapPhotos(result);
  expect(result.current.making).toMatchObject({ go: 1 });
  expect(result.current.making?.stills).toBeUndefined();
  await act(async () => void result.current.onStanding({ words: { current: null }, mark: { current: null } }));
  expect(composePair).toHaveBeenCalledOnce();
  await act(async () => taking.resolve({ a: { uri: 'a.jpg' } }));
  expect(result.current.making).toMatchObject({ go: 1, stills: { a: { uri: 'a.jpg' } } });
  expect(composePair).toHaveBeenCalledOnce();
});

it('leaves out pictures that come after a Cancel', async () => {
  const taking = Promise.withResolvers<TryStills>();
  stills.mockReturnValue(taking.promise);
  const result = show();
  await tapPhotos(result);
  act(() => result.current.stop());
  await act(async () => taking.resolve({ a: { uri: 'a.jpg' } }));
  expect(result.current.making).toBeNull();
});

it('shows that it is made before it is handed over', async () => {
  const result = show();
  await tapPhotos(result);
  await makeIt(result);
  expect([result.current.making?.isMade, saveVideo.mock.calls.length]).toEqual([true, 0]);
  await act(() => vi.advanceTimersByTimeAsync(TRACK_CLOSES_MS));
  expect([result.current.making, saveVideo.mock.calls.length]).toEqual([null, 1]);
});

it('hands nothing over after a Cancel in that moment', async () => {
  const result = show();
  await tapPhotos(result);
  await makeIt(result);
  expect(result.current.making?.isMade).toBe(true);
  act(() => result.current.stop());
  await act(() => vi.advanceTimersByTimeAsync(TRACK_CLOSES_MS));
  expect([result.current.making, saveVideo.mock.calls.length]).toEqual([null, 0]);
});

it('waits for nothing at the end with the flag off', async () => {
  app.isOn = false;
  const result = show();
  await tapPhotos(result);
  expect(result.current.making).not.toBeNull();
  await makeIt(result);
  expect([result.current.making, saveVideo.mock.calls.length]).toEqual([null, 1]);
});
