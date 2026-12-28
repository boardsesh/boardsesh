// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Only a playlist cover asks for see-through board art (Discover round 5): the
// climb list and the player must hand the renderer exactly what they did before.
const seen = vi.hoisted(() => ({
  renderOptions: [] as Array<Record<string, unknown>>,
  imageProps: [] as Array<Record<string, unknown>>,
}));
vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
  PixelRatio: { get: () => 3 },
}));
vi.mock('../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: { fill: '#ddd' } }) }));
vi.mock('../../theme/tokens', () => ({ borderRadius: { md: 12 } }));
vi.mock('../../lib/board-render/warm-board-art-memory', () => ({
  isBoardArtInMemory: () => true,
  warmBoardArtMemory: vi.fn(),
}));
vi.mock('../../hooks/use-native-climb-render', () => ({
  useNativeClimbRender: (options: Record<string, unknown>) => {
    seen.renderOptions.push(options);
    return {
      overlayUri: 'file:///overlay.png',
      overlayLoadKey: '1:0',
      backgroundPaths: ['/cache/board.webp'],
      artworkIdentity: null,
      getReadyBoardArtSnapshot: vi.fn(),
    };
  },
}));
vi.mock('../LayeredClimbImage', () => ({
  LayeredClimbImage: (props: Record<string, unknown>) => {
    seen.imageProps.push(props);
    return null;
  },
}));

import { ClimbListThumbnail } from '../ClimbListThumbnail';

const scope = { frames: 'p1r12', boardName: 'kilter' as const, layoutId: 1, sizeId: 2, setIds: '3' };

beforeEach(() => {
  seen.renderOptions.length = 0;
  seen.imageProps.length = 0;
});

describe('ClimbListThumbnail see-through art', () => {
  it('leaves the climb list’s render and board photo as they were', () => {
    render(createElement(ClimbListThumbnail, scope));
    expect(seen.renderOptions.at(-1)?.maxVeilOpacity).toBeUndefined();
    expect(seen.imageProps.at(-1)?.backgroundOpacity).toBeUndefined();
  });

  it('passes a cover’s veil cap and unlit-hold opacity through', () => {
    render(createElement(ClimbListThumbnail, { ...scope, maxVeilOpacity: 0, backgroundOpacity: 0.4 }));
    expect(seen.renderOptions.at(-1)?.maxVeilOpacity).toBe(0);
    expect(seen.imageProps.at(-1)?.backgroundOpacity).toBe(0.4);
  });
});
