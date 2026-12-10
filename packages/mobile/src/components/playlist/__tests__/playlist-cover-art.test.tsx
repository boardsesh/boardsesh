// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAYLIST_MIX_IDENTITIES, playlistCoverColors } from '@boardsesh/playlist-covers';
import type { PlaylistCoverRender } from '../../../lib/playlists/playlist-cover-board';

type Style = Record<string, unknown>;
type StyleInput = Style | false | null | undefined | StyleInput[];
function flatten(style: StyleInput): Style {
  if (!style) {
    return {};
  }
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flatten));
  }
  return style;
}

const ctrl = vi.hoisted(() => ({
  ready: true,
  readyString: '111',
  thumbnails: [] as Array<Record<string, unknown>>,
  colourCovers: [] as Array<Record<string, unknown>>,
}));

vi.mock('react-native', () => ({
  View: ({ style, children, testID }: { style?: StyleInput; children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-style': JSON.stringify(flatten(style)), 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
}));
vi.mock('../../../theme/tokens', () => ({ borderRadius: { md: 8, lg: 12, xl: 16 } }));
vi.mock('../../Text', () => ({
  Text: ({ children, style }: { children?: ReactNode; style?: StyleInput }) =>
    createElement('span', { 'data-style': JSON.stringify(flatten(style)) }, children),
}));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: (props: Record<string, unknown>) => {
    ctrl.thumbnails.push(props);
    return createElement('div', { 'data-testid': `render-${String(props.climbUuid)}` });
  },
}));
vi.mock('../PlaylistCover', () => ({
  PlaylistCover: (props: Record<string, unknown>) => {
    ctrl.colourCovers.push(props);
    return createElement('div', { 'data-testid': 'colour-cover' });
  },
}));
vi.mock('../../../lib/playlists/cover-board-ready', () => ({
  useCoverBoardReady: () => ctrl.ready,
  useCoverBoardsReady: () => ctrl.readyString,
}));

import { PlaylistCoverArt, PlaylistCoverTriptych } from '../PlaylistCoverArt';
import { coverRenderBox } from '../playlist-cover-layout';

const EVEN_KEEL: PlaylistCoverRender = {
  climbUuid: 'even-keel',
  frames: 'p4131r44p4180r45',
  boardName: 'kilter',
  layoutId: 8,
  sizeId: 17,
  setIds: '26,27',
};
const COVER_PROPS = {
  coverClimbUuid: EVEN_KEEL.climbUuid,
  coverFrames: EVEN_KEEL.frames,
  coverBoardName: EVEN_KEEL.boardName,
  coverLayoutId: EVEN_KEEL.layoutId,
  coverSizeId: EVEN_KEEL.sizeId,
  coverSetIds: EVEN_KEEL.setIds,
};

function lastThumbnail() {
  return ctrl.thumbnails[ctrl.thumbnails.length - 1];
}

beforeEach(() => {
  ctrl.ready = true;
  ctrl.readyString = '111';
  ctrl.thumbnails = [];
  ctrl.colourCovers = [];
});

describe('PlaylistCoverArt', () => {
  it('draws a tamed spine with the emoji beside one climb at the list’s render width', () => {
    const { container } = render(
      <PlaylistCoverArt coverId="p1" color="#0000FF" icon="🔥" surface="card160" {...COVER_PROPS} />,
    );
    const colors = playlistCoverColors({ color: '#0000FF', playlistId: 'p1' });
    const styles = [...container.querySelectorAll('[data-style]')].map((node) =>
      JSON.parse(node.getAttribute('data-style') ?? '{}'),
    );
    expect(styles).toContainEqual(expect.objectContaining({ width: 43, backgroundColor: colors.spine }));
    expect(styles).toContainEqual(expect.objectContaining({ backgroundColor: colors.ground }));
    expect(screen.getByText('🔥')).toBeTruthy();
    expect(screen.queryByTestId('colour-cover')).toBeNull();
    expect(ctrl.thumbnails).toHaveLength(1);
    expect(lastThumbnail()).toMatchObject({
      climbUuid: 'even-keel',
      boardName: 'kilter',
      sizeId: 17,
      setIds: '26,27',
      renderWidth: 400,
      cornerRadius: 0,
      placeholderColor: colors.ground,
      size: coverRenderBox(EVEN_KEEL, 160 - 43, 160),
    });
  });

  it('keeps the board’s shape inside the render area', () => {
    render(<PlaylistCoverArt coverId="p1" color="#0000FF" surface="card104" {...COVER_PROPS} />);
    expect(lastThumbnail().size).toEqual(coverRenderBox(EVEN_KEEL, 104 - 28, 104));
  });

  it('gives a Boardsesh mix its kind’s colour and emoji, whatever colour it was saved with', () => {
    const { container } = render(
      <PlaylistCoverArt coverId="m1" color="#FF0000" mixKind="hidden-gems" surface="card160" {...COVER_PROPS} />,
    );
    const { color, emoji } = PLAYLIST_MIX_IDENTITIES['hidden-gems'];
    expect(container.innerHTML).toContain(color);
    expect(screen.getByText(emoji)).toBeTruthy();
  });

  it('draws only colour on the 56pt tile’s spine', () => {
    const { container } = render(
      <PlaylistCoverArt coverId="t1" color="#0000FF" icon="🔥" surface="tile56" cornerRadius={0} {...COVER_PROPS} />,
    );
    expect(screen.queryByText('🔥')).toBeNull();
    expect(container.innerHTML).toContain('&quot;width&quot;:15');
    expect(lastThumbnail().size).toEqual(coverRenderBox(EVEN_KEEL, 56 - 15, 56));
  });

  it('draws the colour cover with no climb, a board not on the phone, or a failed render', () => {
    const { rerender } = render(<PlaylistCoverArt coverId="p1" color="#0000FF" icon="🔥" surface="card104" />);
    expect(screen.getByTestId('colour-cover')).toBeTruthy();
    expect(ctrl.colourCovers[ctrl.colourCovers.length - 1]).toMatchObject({ coverId: 'p1', icon: '🔥', size: 104 });

    // A spray wall not on the phone.
    ctrl.ready = false;
    rerender(<PlaylistCoverArt coverId="p1" color="#0000FF" surface="card104" {...COVER_PROPS} />);
    expect(screen.getByTestId('colour-cover')).toBeTruthy();

    // The wall lands (the real hook re-renders on the registry; here, a new colour does).
    ctrl.ready = true;
    rerender(<PlaylistCoverArt coverId="p1" color="#0000FE" surface="card104" {...COVER_PROPS} />);
    expect(screen.getByTestId('render-even-keel')).toBeTruthy();
    act(() => (lastThumbnail().onArtError as (error: unknown) => void)(new Error('no art')));
    expect(screen.getByTestId('colour-cover')).toBeTruthy();

    // Another climb (a refetched page) tries again.
    rerender(
      <PlaylistCoverArt coverId="p1" color="#0000FE" surface="card104" {...COVER_PROPS} coverClimbUuid="super-sweet" />,
    );
    expect(screen.getByTestId('render-super-sweet')).toBeTruthy();
  });
});

describe('PlaylistCoverArt on the playlist screen', () => {
  it('draws a 65pt spine beside the climb in a 240pt cover', () => {
    const { container } = render(
      <PlaylistCoverArt coverId="p1" color="#0000FF" icon="🔥" surface="detail" {...COVER_PROPS} />,
    );
    const colors = playlistCoverColors({ color: '#0000FF', playlistId: 'p1' });
    const styles = [...container.querySelectorAll('[data-style]')].map((node) =>
      JSON.parse(node.getAttribute('data-style') ?? '{}'),
    );
    expect(styles).toContainEqual(expect.objectContaining({ width: 240, height: 240 }));
    expect(styles).toContainEqual(expect.objectContaining({ width: 65, backgroundColor: colors.spine }));
    expect(screen.getByText('🔥')).toBeTruthy();
    expect(lastThumbnail().size).toEqual(coverRenderBox(EVEN_KEEL, 240 - 65, 240));
  });

  it('keeps the spine and an empty ground while the climb loads, not the colour cover', () => {
    const { container } = render(<PlaylistCoverArt coverId="p1" color="#0000FF" icon="🔥" surface="detail" pending />);
    const colors = playlistCoverColors({ color: '#0000FF', playlistId: 'p1' });
    expect(screen.queryByTestId('colour-cover')).toBeNull();
    expect(ctrl.thumbnails).toHaveLength(0);
    expect(container.innerHTML).toContain(colors.ground);
    expect(screen.getByText('🔥')).toBeTruthy();
  });

  it('draws the colour cover once loading ends with no climb', () => {
    render(<PlaylistCoverArt coverId="p1" color="#0000FF" icon="🔥" surface="detail" pending={false} />);
    expect(screen.getByTestId('colour-cover')).toBeTruthy();
    expect(ctrl.colourCovers[ctrl.colourCovers.length - 1]).toMatchObject({ size: 240 });
  });

  it('hands a failed climb to the screen, which picks the next one', () => {
    const onRenderError = vi.fn();
    render(
      <PlaylistCoverArt coverId="p1" color="#0000FF" surface="detail" onRenderError={onRenderError} {...COVER_PROPS} />,
    );
    act(() => (lastThumbnail().onArtError as (error: unknown) => void)(new Error('no art')));
    expect(onRenderError).toHaveBeenCalledWith('even-keel');
    // The screen owns the failure: the cover doesn't fall back on its own.
    expect(screen.queryByTestId('colour-cover')).toBeNull();
  });
});

describe('PlaylistCoverTriptych', () => {
  const three: PlaylistCoverRender[] = [
    EVEN_KEEL,
    { ...EVEN_KEEL, climbUuid: 'super-sweet' },
    { ...EVEN_KEEL, climbUuid: 'trs' },
    { ...EVEN_KEEL, climbUuid: 'fourth' },
  ];
  const fallback = createElement('div', { 'data-testid': 'hero-fallback' });

  it('draws the first three climbs, one render each, inside their slots', () => {
    render(
      <PlaylistCoverTriptych
        renders={three}
        slotWidth={107}
        slotHeight={160}
        gap={8}
        ground="#222"
        fallback={fallback}
      />,
    );
    expect(ctrl.thumbnails.map((props) => props.climbUuid)).toEqual(['even-keel', 'super-sweet', 'trs']);
    expect(lastThumbnail()).toMatchObject({ renderWidth: 400, placeholderColor: '#222' });
    expect(lastThumbnail().size).toEqual(coverRenderBox(EVEN_KEEL, 107, 160));
    expect(screen.queryByTestId('hero-fallback')).toBeNull();
  });

  it('drops a climb that cannot draw and falls back when none is left', () => {
    ctrl.readyString = '101';
    const { rerender } = render(
      <PlaylistCoverTriptych
        renders={three}
        slotWidth={107}
        slotHeight={160}
        gap={8}
        ground="#222"
        fallback={fallback}
      />,
    );
    expect(screen.queryByTestId('render-super-sweet')).toBeNull();
    const evenKeel = ctrl.thumbnails.find((props) => props.climbUuid === 'even-keel');
    if (!evenKeel) {
      throw new Error('Even Keel was not drawn');
    }
    act(() => (evenKeel.onArtError as (error: unknown) => void)(new Error('no art')));
    expect(screen.queryByTestId('render-even-keel')).toBeNull();
    expect(screen.getByTestId('render-trs')).toBeTruthy();

    ctrl.readyString = '000';
    rerender(
      <PlaylistCoverTriptych
        renders={[...three]}
        slotWidth={107}
        slotHeight={160}
        gap={8}
        ground="#222"
        fallback={fallback}
      />,
    );
    expect(screen.getByTestId('hero-fallback')).toBeTruthy();
  });
});
