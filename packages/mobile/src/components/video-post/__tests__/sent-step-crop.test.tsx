// @vitest-environment jsdom
//
// The page after posting a cropped video: its picture, and what Instagram is told. What the file for Instagram looks
// like is in reel-crop.test.tsx.
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReelSource } from '../use-reel-share';

const { page } = vi.hoisted(() => ({ page: { reels: [] as ReelSource[] } }));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('expo-image', () => ({ Image: () => <i data-testid="still" /> }));
vi.mock('posthog-react-native', async () => ({ PostHogMaskView: (await import('./fake-native')).Box }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('../../../lib/haptics', () => ({ hapticSuccess: () => {} }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => true }));
vi.mock('../../../lib/video-edit/first-sticker', () => ({
  useFirstSticker: () => 'nothing',
  stickerChoiceOf: () => 'none',
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ videoPostActions: {} }));
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: () => 'queue-still.jpg' }));
vi.mock('../../video-editor/use-drawn-clip', () => ({ useDrawnClip: () => ({ draw: null, sheet: null }) }));
vi.mock('../OnItsWay', () => ({ OnItsWay: ({ still }: { still: ReactNode }) => still }));
vi.mock('../use-followed-post', () => ({ useFollowedPost: () => ({ post: null, follow: () => {} }) }));
vi.mock('../use-reel-rows', () => ({
  useReelRows: (source: ReelSource) => {
    page.reels.push(source);
    return { rows: { reel: { hasOpened: false } }, sheet: null };
  },
}));
vi.mock('../use-sent-words', () => ({ useSentWords: () => ({ spoken: '' }) }));
vi.mock('../use-video-rules', () => ({ useVideoRules: () => ({ ask: () => {}, sheet: null }) }));
vi.mock('../use-who-watches', () => ({ useWhoWatches: () => 'everyone' }));

import { defaultEdit, DRAWN_FRAME, type VideoLayout } from '@boardsesh/video-edit';
import type { VideoDraft } from '../open-post-video';
import { SentStep } from '../SentStep';
import type { SentVideo } from '../use-posting';
import { resetNative } from './fake-native';

const LEFT: VideoLayout = { fit: 'fill', focusX: 0, focusY: 0.5 };
const SIDEWAYS = { width: 1920, height: 1080 };

function open(video: { width: number; height: number }, layout: VideoLayout | null, still: string | null) {
  const draft = {
    target: { climb: { boardName: 'kilter', uuid: 'abc' }, sticker: null, caption: '' },
    video: { uri: 'picked.mov', seconds: 19, bytes: 1, ...video },
    bytes: 1,
  } as unknown as VideoDraft;
  const edit = { ...defaultEdit(19_000), ...(layout && { layout }) };
  const sent = { id: 'one', edit, still, log: { uuid: 'log', target: draft.target } } as unknown as SentVideo;
  render(<SentStep draft={draft} sent={sent} generation={1} onHandedOver={() => {}} onClose={() => {}} />);
}
/** The shape of the box around the picture, and of the picture itself. */
function shapes() {
  const boxes: { width: number; height: number }[] = [];
  for (let box = screen.getByTestId('still').parentElement; box; box = box.parentElement) {
    const { width, height } = JSON.parse(box.dataset.style ?? '{}') as Record<string, unknown>;
    if (typeof width === 'number' && typeof height === 'number') {
      boxes.push({ width, height });
    }
  }
  return boxes.map(({ width, height }) => width / height);
}

beforeEach(() => {
  resetNative();
  page.reels = [];
});
afterEach(cleanup);

it('gives Instagram the crop that was posted, and shows that part of the picked video', () => {
  open(SIDEWAYS, LEFT, 'picked-still.jpg');
  expect(page.reels[0].frame).toEqual({ ...DRAWN_FRAME, ...LEFT });
  const [picture, frame] = shapes();
  expect(picture).toBeCloseTo(16 / 9);
  expect(frame).toBeCloseTo(9 / 16);
});

it('shows all of the still that the queue made, because that is of the cropped file', () => {
  open(SIDEWAYS, LEFT, null);
  expect(shapes()).toHaveLength(1);
  expect(shapes()[0]).toBeCloseTo(9 / 16);
});

it('has no crop for an upright video that went up as it was', () => {
  open({ width: 1080, height: 1920 }, null, 'picked-still.jpg');
  expect(page.reels[0].frame).toBeNull();
});
