// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAYLIST_MIX_IDENTITIES } from '@boardsesh/playlist-covers';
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
  thumbnails: [] as Array<Record<string, unknown>>,
  colourCovers: [] as Array<Record<string, unknown>>,
  gradients: [] as string[][],
  stamps: [] as Array<Record<string, unknown>>,
}));

type HostProps = {
  style?: StyleInput;
  children?: ReactNode;
  testID?: string;
  accessible?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  importantForAccessibility?: string;
};

function host(tag: string) {
  return ({
    style,
    children,
    testID,
    accessible,
    accessibilityLabel,
    accessibilityRole,
    importantForAccessibility,
  }: HostProps) =>
    createElement(
      tag,
      {
        'data-style': JSON.stringify(flatten(style)),
        'data-testid': testID,
        'data-accessible': accessible === undefined ? undefined : String(accessible),
        'aria-label': accessibilityLabel,
        'data-role': accessibilityRole,
        'data-important': importantForAccessibility,
      },
      children,
    );
}

vi.mock('react-native', () => ({
  View: host('div'),
  Text: host('span'),
  Image: () => createElement('img'),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
}));
vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ colors }: { colors: string[] }) => {
    ctrl.gradients.push(colors);
    return createElement('div', { 'data-gradient': JSON.stringify(colors) });
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('../../../theme/ios-colors', () => ({ iosSystemColors: { white: '#FFFFFF' } }));
vi.mock('../../../theme/tokens', () => ({ borderRadius: { md: 8, lg: 12, xl: 16 } }));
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
vi.mock('../PlaylistCoverStamp', () => ({
  PlaylistCoverStamp: (props: Record<string, unknown>) => {
    ctrl.stamps.push(props);
    return createElement('div', { 'data-testid': 'stamp' });
  },
}));
vi.mock('../../../lib/playlists/cover-board-ready', () => ({
  useCoverBoardReady: () => ctrl.ready,
}));

import { COVER_UNLIT_HOLD_OPACITY, COVER_VEIL_OPACITY } from '../CoverPlate';
import { PlaylistCoverArt } from '../PlaylistCoverArt';
import { GRADE_COVER_MARK_CLEARANCE } from '../playlist-grade-cover-layout';
import { LIST_RENDER_WIDTH_FLOOR } from '../../climb-list-thumbnail-metrics';
import { playlistCoverGrade } from '../../../lib/playlists/playlist-cover-grade';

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
// Kilter difficulty 16 is V3, 24 is V8.
const GRADE_PROPS = { coverBoardType: 'kilter', coverGradeLow: 16, coverGradeHigh: 24, coverAngle: 40 };

function lastThumbnail() {
  return ctrl.thumbnails[ctrl.thumbnails.length - 1];
}

function texts(container: HTMLElement) {
  return [...container.querySelectorAll('span')].map((node) => node.textContent);
}

beforeEach(() => {
  ctrl.ready = true;
  ctrl.thumbnails = [];
  ctrl.colourCovers = [];
  ctrl.gradients = [];
  ctrl.stamps = [];
});

function drawnStyles(container: HTMLElement) {
  return [...container.querySelectorAll('[data-style]')].map((node) =>
    JSON.parse(node.getAttribute('data-style') ?? '{}'),
  ) as Style[];
}

describe('PlaylistCoverArt, a graded list', () => {
  it('draws the grade gradient, the lockup, the emoji and one climb standing straight', () => {
    const { container } = render(
      <PlaylistCoverArt coverId="p1" color="#0000FF" icon="🔥" surface="card160" {...GRADE_PROPS} {...COVER_PROPS} />,
    );
    const grade = playlistCoverGrade(GRADE_PROPS, 'v-grade');
    expect(ctrl.gradients[ctrl.gradients.length - 1]).toEqual(grade?.stops);
    const drawn = texts(container);
    expect(drawn).toContain('KILTER 40°');
    expect(drawn.join(' ')).toMatch(/V3/);
    expect(drawn.join(' ')).toMatch(/V8/);
    expect(drawn).toContain('🔥');
    expect(screen.queryByTestId('colour-cover')).toBeNull();

    expect(ctrl.thumbnails).toHaveLength(1);
    expect(lastThumbnail()).toMatchObject({
      climbUuid: 'even-keel',
      renderWidth: LIST_RENDER_WIDTH_FLOOR,
      loadSprayWall: false,
    });
    // No turn anywhere: every cover's plate stands straight.
    expect(drawnStyles(container).some((style) => 'transform' in style)).toBe(false);
  });

  it('draws the climb see-through: no veil, no panel, unlit holds dimmed', () => {
    for (const surface of ['card104', 'card160', 'detail'] as const) {
      ctrl.thumbnails = [];
      render(<PlaylistCoverArt coverId="p1" surface={surface} {...GRADE_PROPS} {...COVER_PROPS} />);
      expect(lastThumbnail(), surface).toMatchObject({
        maxVeilOpacity: COVER_VEIL_OPACITY,
        backgroundOpacity: COVER_UNLIT_HOLD_OPACITY,
        placeholderColor: 'transparent',
        cornerRadius: 0,
      });
    }
    expect(COVER_VEIL_OPACITY).toBe(0);
    expect(COVER_UNLIT_HOLD_OPACITY).toBeCloseTo(0.4);
  });

  it('stands the hero’s plate on its bottom edge too', () => {
    const { container } = render(
      <PlaylistCoverArt coverId="p1" color="#0000FF" surface="hero" width={370} {...GRADE_PROPS} {...COVER_PROPS} />,
    );
    expect(ctrl.thumbnails).toHaveLength(1);
    expect(drawnStyles(container).some((style) => 'transform' in style)).toBe(false);
  });

  it('leaves the emoji off a Boardsesh mix: its caption names it', () => {
    render(
      <PlaylistCoverArt
        coverId="m1"
        color="#FF0000"
        mixKind="hidden-gems"
        surface="card160"
        {...GRADE_PROPS}
        {...COVER_PROPS}
      />,
    );
    expect(screen.queryByText(PLAYLIST_MIX_IDENTITIES['hidden-gems'].emoji)).toBeNull();
    expect(ctrl.thumbnails).toHaveLength(1);
  });

  it('keeps the grades without a plate when the climb cannot draw', () => {
    // No climb.
    const { container, rerender } = render(
      <PlaylistCoverArt coverId="p1" color="#0000FF" surface="card104" {...GRADE_PROPS} />,
    );
    expect(ctrl.thumbnails).toHaveLength(0);
    expect(texts(container)).toContain('KILTER 40°');
    expect(screen.queryByTestId('colour-cover')).toBeNull();

    // A spray wall not on the phone.
    ctrl.ready = false;
    rerender(<PlaylistCoverArt coverId="p1" color="#0000FF" surface="card104" {...GRADE_PROPS} {...COVER_PROPS} />);
    expect(screen.queryByTestId('render-even-keel')).toBeNull();

    // It lands, then its render fails: the plate goes, the grades stay.
    ctrl.ready = true;
    rerender(<PlaylistCoverArt coverId="p1" color="#0000FE" surface="card104" {...GRADE_PROPS} {...COVER_PROPS} />);
    expect(screen.getByTestId('render-even-keel')).toBeTruthy();
    act(() => (lastThumbnail().onArtError as (error: unknown) => void)(new Error('no art')));
    expect(screen.queryByTestId('render-even-keel')).toBeNull();
    expect(texts(container)).toContain('KILTER 40°');

    // Another climb (a refetched page) tries again.
    rerender(
      <PlaylistCoverArt
        coverId="p1"
        color="#0000FE"
        surface="card104"
        {...GRADE_PROPS}
        {...COVER_PROPS}
        coverClimbUuid="super-sweet"
      />,
    );
    expect(screen.getByTestId('render-super-sweet')).toBeTruthy();
  });

  it('hands a failed climb to a caller that picks the next one', () => {
    const onRenderError = vi.fn();
    render(
      <PlaylistCoverArt
        coverId="p1"
        surface="detail"
        onRenderError={onRenderError}
        {...GRADE_PROPS}
        {...COVER_PROPS}
      />,
    );
    act(() => (lastThumbnail().onArtError as (error: unknown) => void)(new Error('no art')));
    expect(onRenderError).toHaveBeenCalledWith('even-keel');
    // The caller owns the failure: the plate stays until it hands over another climb.
    expect(screen.getByTestId('render-even-keel')).toBeTruthy();
  });

  it('draws only the ground while the climb loads, so the type does not jump', () => {
    const { container } = render(<PlaylistCoverArt coverId="p1" surface="detail" pending {...GRADE_PROPS} />);
    expect(ctrl.thumbnails).toHaveLength(0);
    expect(screen.queryByTestId('colour-cover')).toBeNull();
    expect(texts(container)).toEqual([]);
    expect(ctrl.gradients).toHaveLength(1);
  });

  it('draws nothing on the hero until its column is measured', () => {
    const { container, rerender } = render(
      <PlaylistCoverArt coverId="p1" surface="hero" width={0} {...GRADE_PROPS} {...COVER_PROPS} />,
    );
    expect(container.innerHTML).toBe('');
    rerender(<PlaylistCoverArt coverId="p1" surface="hero" width={370} {...GRADE_PROPS} {...COVER_PROPS} />);
    expect(ctrl.thumbnails).toHaveLength(1);
  });
});

describe('PlaylistCoverArt stamp', () => {
  it('prints the face and the count bottom-left on a 160pt card, clear of the plate', () => {
    const { container } = render(
      <PlaylistCoverArt
        coverId="p1"
        surface="card160"
        {...GRADE_PROPS}
        {...COVER_PROPS}
        stampCreatorName="Sam"
        stampCreatorAvatarUrl={null}
        stampSaveCount={1240}
      />,
    );
    expect(ctrl.stamps).toHaveLength(1);
    const stamp = ctrl.stamps[0] as {
      geometry: { kind: string; box: { x: number; y: number; w: number; h: number } };
      face: { name: string } | null;
      countText: string | null;
    };
    expect(stamp.geometry.kind).toBe('facePill');
    expect(stamp.face?.name).toBe('Sam');
    expect(stamp.countText).toBe('1.2k');
    // The plate keeps 4pt clear of the capsule.
    const plate = drawnStyles(container).find(
      (style) => typeof style.left === 'number' && typeof style.height === 'number' && style.position === 'absolute',
    );
    expect(plate).toBeDefined();
    if (plate) {
      const box = stamp.geometry.box;
      const plateLeft = plate.left as number;
      const plateTop = plate.top as number;
      const clearRight = plateLeft - (box.x + box.w) >= GRADE_COVER_MARK_CLEARANCE;
      const clearAbove = box.y - (plateTop + (plate.height as number)) >= GRADE_COVER_MARK_CLEARANCE;
      expect(clearRight || clearAbove).toBe(true);
    }
  });

  it('prints only a face on the 104pt card, and nothing for a count alone there', () => {
    render(
      <PlaylistCoverArt coverId="p1" surface="card104" {...GRADE_PROPS} {...COVER_PROPS} stampCreatorName="Sam" />,
    );
    expect(ctrl.stamps[ctrl.stamps.length - 1]).toMatchObject({ geometry: { kind: 'face' }, countText: null });
    ctrl.stamps = [];
    render(<PlaylistCoverArt coverId="p2" surface="card104" {...GRADE_PROPS} {...COVER_PROPS} stampSaveCount={24} />);
    expect(ctrl.stamps).toHaveLength(0);
  });

  it('prints no stamp without a name or a count, and none on the quick tile or the 240pt cover', () => {
    render(<PlaylistCoverArt coverId="p1" surface="card160" {...GRADE_PROPS} {...COVER_PROPS} />);
    render(<PlaylistCoverArt coverId="p2" surface="detail" {...GRADE_PROPS} {...COVER_PROPS} stampSaveCount={24} />);
    render(
      <PlaylistCoverArt coverId="p3" surface="tile56" {...GRADE_PROPS} stampCreatorName="Sam" stampSaveCount={9} />,
    );
    expect(ctrl.stamps).toHaveLength(0);
  });

  it('prints the count on a colour cover too', () => {
    render(<PlaylistCoverArt coverId="p1" surface="card160" stampSaveCount={24} />);
    expect(ctrl.stamps[ctrl.stamps.length - 1]).toMatchObject({ geometry: { kind: 'countPill' }, countText: '24' });
  });
});

describe('PlaylistCoverArt on the 56pt quick tile', () => {
  it('shows the grade and nothing else: no climb, no emoji', () => {
    const { container } = render(
      <PlaylistCoverArt
        coverId="t1"
        icon="🔥"
        surface="tile56"
        cornerRadius={0}
        coverBoardType="kilter"
        coverGradeLow={18}
        coverGradeHigh={18}
        {...COVER_PROPS}
      />,
    );
    expect(ctrl.thumbnails).toHaveLength(0);
    expect(texts(container)).toEqual(['V4']);
  });

  it('splits a wide range into the corners, low then high', () => {
    // 24 is V8, 28 is V11: too wide for one line at 18pt.
    const { container } = render(
      <PlaylistCoverArt coverId="t1" surface="tile56" coverBoardType="kilter" coverGradeLow={24} coverGradeHigh={28} />,
    );
    expect(texts(container)).toEqual(['V8', 'V11']);
  });
});

describe('PlaylistCoverArt without grades', () => {
  it('draws the colour cover with its emoji', () => {
    render(<PlaylistCoverArt coverId="p1" color="#0000FF" icon="🔥" surface="card104" {...COVER_PROPS} />);
    expect(screen.getByTestId('colour-cover')).toBeTruthy();
    expect(ctrl.colourCovers[ctrl.colourCovers.length - 1]).toMatchObject({ coverId: 'p1', icon: '🔥', size: 104 });
    expect(ctrl.thumbnails).toHaveLength(0);
  });

  it('fills the hero’s width', () => {
    render(<PlaylistCoverArt coverId="p1" surface="hero" width={370} />);
    expect(ctrl.colourCovers[ctrl.colourCovers.length - 1]).toMatchObject({ size: 180, width: 370 });
  });
});

describe('PlaylistCoverArt for a screen reader', () => {
  it('hides the cover where the card’s label already says the grades', () => {
    const { container } = render(<PlaylistCoverArt coverId="p1" surface="card160" {...GRADE_PROPS} {...COVER_PROPS} />);
    const cover = container.firstElementChild;
    expect(cover?.getAttribute('data-accessible')).toBe('false');
    expect(cover?.getAttribute('data-important')).toBe('no-hide-descendants');
  });

  it('reads the grades out on the playlist screen', () => {
    const { container, rerender } = render(
      <PlaylistCoverArt coverId="p1" surface="detail" announceGrades {...GRADE_PROPS} {...COVER_PROPS} />,
    );
    const cover = container.firstElementChild;
    expect(cover?.getAttribute('data-role')).toBe('image');
    expect(cover?.getAttribute('aria-label')).toBe('library.cover.grades {"low":"V3","high":"V8"}');

    rerender(
      <PlaylistCoverArt
        coverId="p1"
        surface="detail"
        announceGrades
        coverBoardType="kilter"
        coverGradeLow={18}
        coverGradeHigh={18}
      />,
    );
    expect(container.firstElementChild?.getAttribute('aria-label')).toBe('library.cover.grade {"grade":"V4"}');
  });
});
