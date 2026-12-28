// @vitest-environment jsdom
import { createElement, type ComponentProps, type ReactNode } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { SharedValue } from 'react-native-reanimated';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBoardRenderData } from '../../lib/board-details';
import { displayFrames, getMirrorHoldIds } from '../../lib/board-render/display-frames';
import { _setNativeModuleForTests } from '../../hooks/use-native-climb-render';
import { BoardImageNative } from '../BoardImageNative';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import type { GpuClimbOverlay } from '../GpuClimbOverlay';

type GpuProps = ComponentProps<typeof GpuClimbOverlay>;

const state = vi.hoisted(() => ({ gpu: false, draw: vi.fn<(props: GpuProps) => void>() }));
vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  PixelRatio: { get: () => 2 },
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
    createElement('div', { 'data-style': JSON.stringify(style) }, children),
}));
vi.mock('../../theme/tokens', () => ({ borderRadius: { md: 8 } }));
vi.mock('expo-image', () => ({
  Image: ({ source, onDisplay }: { source: { uri: string }; onDisplay?: () => void }) =>
    createElement('img', { src: source.uri, onLoad: onDisplay }),
}));
vi.mock('expo-file-system', () => ({
  Directory: vi.fn(() => ({ exists: false, list: () => [] })),
  File: vi.fn(() => ({ exists: false })),
  Paths: { cache: { uri: 'file:///cache/' } },
}));
vi.mock('../../lib/background-image-cache', () => ({
  tryGetBackgroundPathsSync: () => ({ paths: ['/tb2.webp'], missingCount: 0 }),
  ensureBackgroundsCached: async () => ({ paths: ['/tb2.webp'], missingCount: 0 }),
}));
vi.mock('../../providers/theme-provider', () => ({
  useAppColorScheme: () => 'dark',
  useTheme: () => ({ systemColors: { fill: '#000' } }),
}));
vi.mock('../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => false }));
vi.mock('../../hooks/use-board-accessibility-summary', () => ({ useBoardAccessibilitySummary: () => 'TB2' }));
vi.mock('../board/MoonBoardGridLabels', () => ({ MoonBoardGridLabels: () => null }));
vi.mock('../../providers/feature-flags-provider', () => ({ useGpuClimbOverlayEnabled: () => state.gpu }));
vi.mock('../../../modules/climb-overlay-gpu/src', () => ({
  NativeFrameClimbOverlayGPU: () => null,
  NativeMotionClimbOverlayGPU: () => null,
}));
vi.mock('../../lib/board-render/gpu-native-capability', () => ({ climbOverlayGpuApiVersion: 5 }));
vi.mock('../GpuClimbOverlay', () => ({
  GpuClimbOverlay: (props: GpuProps) => {
    state.draw(props);
    return null;
  },
}));

const board = {
  boardName: 'tension' as const,
  layoutId: 10,
  sizeId: 6,
  setIds: '12,13',
  boardWidth: 1080,
  boardHeight: 1144,
  // Drain from the Brain, reconstructed from the reported TB2 screenshots.
  frames: 'p380r1p561r2p552r2p480r2p465r2p758r3p304r4p310r4',
};
const mirroredFrames = 'p498r1p683r2p552r2p362r2p347r2p636r3p304r4p428r4';
const renderHoldsOverlay = vi.fn(async (config: string, key: string) => {
  const { frames } = JSON.parse(config);
  return `file:///${frames}-${key}.png`;
});

beforeEach(() => {
  state.gpu = false;
  state.draw.mockClear();
  _setNativeModuleForTests({
    boardRendererNative: {},
    probeBoardseshRendererSupport: async () => true,
    renderHoldsOverlay,
  } as unknown as Parameters<typeof _setNativeModuleForTests>[0]);
});
afterEach(cleanup);

describe('stationary board photo when mirroring', () => {
  it.each(['player', 'thumbnail'])('moves only the PNG highlights on the TB2 %s', async (surface) => {
    const image = (mirrored: boolean) =>
      surface === 'player' ? (
        <BoardImageNative {...board} mirrored={mirrored} />
      ) : (
        <ClimbListThumbnail {...board} mirrored={mirrored} />
      );
    const { container, rerender } = render(image(false));
    const photo = () => container.querySelector('img[src="file:///tb2.webp"]');
    const overlay = (frames: string) => container.querySelector(`img[src^="file:///${frames}-"]`);
    await waitFor(() => expect(overlay(board.frames)).toBeTruthy());
    const originalPhoto = photo();
    expect(originalPhoto).toBeTruthy();
    rerender(image(true));
    await waitFor(() => expect(overlay(mirroredFrames)).toBeTruthy());
    expect(photo()).toBe(originalPhoto);
    expect(container.querySelector('[data-style*="scaleX"]')).toBeNull();
    rerender(image(false));
    await waitFor(() => expect(overlay(board.frames)).toBeTruthy());
    expect(photo()).toBe(originalPhoto);
  });

  it('drops the retained original while the mirrored PNG is pending', async () => {
    const props = { ...board, frames: 'p311r4', retainDisplayedOverlay: true, playSurface: true };
    const { container, rerender } = render(<BoardImageNative {...props} />);
    const original = () => container.querySelector('img[src^="file:///p311r4-"]');
    await waitFor(() => expect(original()).toBeTruthy());
    fireEvent.load(original()!);
    const pending = Promise.withResolvers<string>();
    renderHoldsOverlay.mockReturnValueOnce(pending.promise);
    rerender(<BoardImageNative {...props} mirrored />);
    expect(original()).toBeNull();
    pending.resolve('file:///p429r4-ready.png');
    await waitFor(() => expect(container.querySelector('img[src="file:///p429r4-ready.png"]')).toBeTruthy());
  });

  it('mirrors the live GPU climb, swipe neighbours and lookahead once', async () => {
    state.gpu = true;
    const transition = {
      previousFrames: 'p429r1',
      nextFrames: 'p312r2',
      prefetchFrames: ['p304r2', 'p311r4'],
      centerPage: 1,
      pagePosition: { value: 1 } as SharedValue<number>,
    };
    const image = (mirrored: boolean) => (
      <BoardImageNative {...board} playSurface mirrored={mirrored} gpuTransition={transition} />
    );
    const { container, rerender } = render(image(false));
    await waitFor(() => expect(state.draw).toHaveBeenCalledWith(expect.objectContaining({ frames: board.frames })));
    const original = state.draw.mock.lastCall![0];
    rerender(image(true));
    await waitFor(() =>
      expect(state.draw).toHaveBeenCalledWith(
        expect.objectContaining({
          displayMirrored: false,
          configJson: original.configJson,
          frames: mirroredFrames,
          transition: expect.objectContaining({
            previousFrames: 'p311r1',
            nextFrames: 'p430r2',
            prefetchFrames: ['p304r2', 'p429r4'],
          }),
        }),
      ),
    );
    expect(state.draw.mock.lastCall![0].requestId).not.toBe(original.requestId);
    expect(container.querySelector('[data-style*="scaleX"]')).toBeNull();
  });

  it('uses the physical partner on Decoy and preserves Woods hold zero', () => {
    const decoy = getBoardRenderData({ boardName: 'decoy', layoutId: 1, sizeId: 1, setIds: [1] });
    const woods = getBoardRenderData({ boardName: 'woods', layoutId: 1, sizeId: 1, setIds: [1] });
    expect(displayFrames('p1r1,p561r3', 'decoy', getMirrorHoldIds(decoy!))).toBe('p561r1p1r3');
    expect(displayFrames('p10r1p0r2p5r3', 'woods', getMirrorHoldIds(woods!))).toBe('p0r1p10r2p5r3');
  });
});
