// Exercise the real editor and caption page with a simulated phone, exporter and Instagram.
import { CLIP_MS, inBar, ON_A_BOARD } from './editor-harness';
import { act, render } from '@testing-library/react';
import { beforeEach, vi } from 'vitest';
import type { openReelVideo } from '../../../lib/instagram-share';
import type { DrawClipRequest } from '../../../lib/video-edit/draw-clip';
import type { CropViewProps } from '../../video-post/CropView';

export const makes = async ({ edit: { trim } }: DrawClipRequest) => ({
  uri: 'cache/drawn.mp4',
  seconds: (trim.endMs - trim.startMs) / 1000,
});
const fresh = () => ({
  settings: {} as Record<string, unknown>,
  logbook: [] as unknown[],
  /** What the climb turns out to be, for a video that only has its name. */
  known: null as object | null,
  drawn: [] as DrawClipRequest[],
  draw: makes as (request: DrawClipRequest) => Promise<unknown>,
  hasInstagram: true,
  canSave: true,
  saved: [] as string[],
  copyBytes: 100 as number | null,
  sourceBytes: 100 as number | null,
  generation: 1,
  saveVideo: async (): Promise<'saved' | 'denied'> => 'saved',
  isReady: true,
  hasFailed: false,
  opened: [] as object[],
  handoff: async (): ReturnType<typeof openReelVideo> => 'opened',
  tracked: [] as string[],
  reported: 0,
  copied: '',
});
const { app } = vi.hoisted(() => ({ app: {} as ReturnType<typeof fresh> }));
export { app };
vi.mock('../../../settings', async () => {
  const { useState, useEffect } = await import('react');
  const heard = new Set<() => void>();
  return {
    setSetting: (key: string, value: unknown) => {
      app.settings[key] = value;
      heard.forEach((listener) => listener());
    },
    useSetting: (key: string) => {
      const [, draw] = useState(0);
      useEffect(() => {
        const listener = () => draw((count) => count + 1);
        heard.add(listener);
        return () => void heard.delete(listener);
      }, []);
      return [app.settings[key]];
    },
  };
});
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => ({ logbook: app.logbook }) }));
vi.mock('../../video-player/use-video-climb', () => ({
  useVideoClimb: (_climb: object, _from: object, isAsked: boolean) => (isAsked ? app.known : null),
}));
vi.mock('../../../lib/analytics', () => ({ track: (name: string) => void app.tracked.push(name) }));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => app.generation === generation,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (app.reported += 1) }));
vi.mock('../../../lib/video-edit/exporter', () => ({
  canDrawOnVideo: () => true,
  canOpenVideo: () => true,
  cropTools: () => ({ canCrop: true }),
}));
vi.mock('../../../lib/video-edit/draw-clip', () => ({
  drawClip: (request: DrawClipRequest) => {
    app.drawn.push(request);
    return app.draw(request);
  },
}));
vi.mock('../use-sticker-sheet', () => ({
  useStickerSheet: () => ({ sheet: null, waitForStickers: async () => ({}) }),
}));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => (uri === 'picked.mov' ? app.sourceBytes : app.copyBytes) },
}));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: () => {} }));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => true,
  isInstagramAvailable: async () => app.hasInstagram,
  isReelVideoAvailable: async () => app.hasInstagram,
  openReelVideo: async (sent: object, _signal?: AbortSignal, verify?: () => Promise<void>) => {
    await verify?.();
    app.opened.push(sent);
    return app.handoff();
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: class VideoCutError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  isVideoCutAvailable: () => true,
}));
vi.mock('../../../../modules/video-cut/src/pair', () => ({
  canSaveVideo: () => app.canSave,
  saveVideo: (uri: string) => {
    app.saved.push(uri);
    return app.saveVideo();
  },
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: async (words: string) => void (app.copied = words) }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('../../video-post/use-post-preview', () => ({
  usePostPreview: () => ({
    player: {},
    isReady: app.isReady,
    hasFailed: app.hasFailed,
    isPlaying: false,
    playhead: { value: 0, get: () => 0 },
    toggle: () => {},
    showAt: () => {},
    showCard: () => {},
    pause: () => {},
  }),
}));
vi.mock('../../video-post/PostVideo', () => ({ VideoNotice: () => null }));
vi.mock('../../video-post/PlayerStills', () => ({ PlayerStills: () => null }));
vi.mock('../../video-post/use-reel-link-sheet', () => ({
  useReelLinkSheet: () => ({ open: () => {}, sheet: null, isAdded: false }),
}));
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange: (on: boolean) => void;
  }) => <button role="switch" aria-label={label} aria-checked={value} onClick={() => onValueChange(!value)} />,
}));
// Dragging and zooming have tests of their own.
vi.mock('../../video-post/CropView', () => ({
  CropView: ({ title, tools, first, onMoved, onCancel, onDone }: CropViewProps) => (
    <section aria-label={title}>
      {tools}
      <button onClick={onMoved}>Drag</button>
      <button onClick={onCancel}>Back</button>
      <button onClick={() => onDone(first)}>Done</button>
      <button onClick={() => onDone({ ...first, focusX: 0.1 })}>Done further left</button>
      <button onClick={() => onDone({ fit: 'fill', focusX: 0.5, focusY: 0.5 })}>Done with all of it</button>
    </section>
  ),
}));

import { defaultEdit } from '@boardsesh/video-edit';
import InstagramScreen from '../InstagramScreen';
import type { InstagramSequence, InstagramSource } from '../instagram-source';

export const kept = vi.fn();
export const openedThere = vi.fn();
export const closed = vi.fn();
export const target = { ...ON_A_BOARD, caption: 'Floats Your Boat V3' };
export const source: InstagramSource = {
  target,
  uri: 'picked.mov',
  width: 1080,
  height: 1920,
  clipMs: CLIP_MS,
  bytes: 100,
  edit: { ...defaultEdit(CLIP_MS), trim: { startMs: 2_000, endMs: 12_000 }, muted: true },
  isLent: false,
  isSend: true,
  isPosted: true,
  onTrimCrop: kept,
  onOpened: openedThere,
  release: () => {},
};
const settled = () => act(async () => {});
export async function open(changes: Partial<InstagramSource> = {}, sequence?: InstagramSequence) {
  const page = () => (
    <InstagramScreen source={{ ...source, ...changes }} generation={1} onClose={closed} sequence={sequence} />
  );
  const view = render(page());
  await settled();
  return { again: () => act(async () => view.rerender(page())) };
}
export const share = () => inBar('trailing');

beforeEach(() => {
  Object.assign(app, fresh());
  for (const spy of [kept, openedThere, closed]) {
    spy.mockClear();
  }
});
