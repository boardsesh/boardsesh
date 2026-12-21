// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations';
import {
  STORY_COMP_BREAK,
  STORY_COMP_FINISHED,
  STORY_COMP_LIVE,
  STORY_SERVER_NOW_MS,
} from '../../../dev/fixtures/comp-live';
import { buildCompViewerModel } from '../../../lib/comps/comp-viewer-model';
import type { CompViewerModel } from '../../../lib/comps/comp-viewer-types';
import { podiumPlaceTextWidth } from '../comp-podium-metrics';
import { WALL_PADDING, wallDisplayLayout } from '../wall-display-layout';

type Children = { children?: ReactNode };
type Styled = Children & { style?: unknown; testID?: string };
type TextProps = Children & {
  testID?: string;
  color?: string;
  numberOfLines?: number;
  adjustsFontSizeToFit?: boolean;
  minimumFontScale?: number;
};

const windowSize = vi.hoisted(() => ({ width: 1366, height: 1024 }));

function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flatten));
  }
  return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

vi.mock('react-native', () => ({
  View: ({ children, style, testID }: Styled) =>
    createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  useWindowDimensions: () => windowSize,
}));
// The real 4-point scale, so the layout is measured in the points the app uses.
vi.mock('../../../theme/tokens', () => ({
  spacing: { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32 },
  borderRadius: new Proxy({}, { get: () => 12 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'climber.screen.reached') {
        return `Reached ${String(options?.grade)}`;
      }
      return options ? `${key} ${JSON.stringify(options)}` : key;
    },
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: new Proxy({}, { get: () => 'GREY' }), brandColors: { primary: 'VIOLET' } }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, testID, color, numberOfLines, adjustsFontSizeToFit, minimumFontScale }: TextProps) =>
    createElement(
      'span',
      {
        'data-testid': testID,
        'data-color': color,
        'data-lines': numberOfLines,
        'data-fit': adjustsFontSizeToFit ? 'shrinks' : undefined,
        'data-min-scale': minimumFontScale,
      },
      children,
    ),
}));
vi.mock('../../comp-setup/CompStatusPill', () => ({ CompCategoryStatusPill: () => null }));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ size }: { size: { width: number; height: number } }) =>
    createElement('img', { alt: 'climb', 'data-testid': 'climb-art', 'data-width': size.width }),
}));

import { WallDisplayCompView } from '../WallDisplayCompView';

const BOARD = { boardName: 'kilter' as const, layoutId: 1, sizeId: 10, setIds: '1,20' };
/** The narrowest an iPad gives an app: a third of the screen in Split View, or Slide Over. */
const IPAD_NARROWEST_SPLIT = { width: 320, height: 1024 };
/** "V5+", the widest V-grade, in SF Pro at caption1's 22 pt Dynamic Type size. */
const WIDEST_GRADE_AT_LARGE_TEXT = 41;

function model(snapshot: CompLiveSnapshot): CompViewerModel {
  const built = buildCompViewerModel({ comp: snapshot.comp, snapshot, myEntries: [], nowMs: STORY_SERVER_NOW_MS });
  if (!built) {
    throw new Error('fixture builds no model');
  }
  return built;
}

function renderDisplay(snapshot: CompLiveSnapshot, size: { width: number; height: number }) {
  Object.assign(windowSize, size);
  return render(createElement(WallDisplayCompView, { model: model(snapshot), board: BOARD }));
}

afterEach(cleanup);

describe('WallDisplayCompView', () => {
  it('draws a break apart from a live climb: the break line, nobody up and nobody on the mat', () => {
    expect(model(STORY_COMP_LIVE).stage).toBe('live');
    expect(model(STORY_COMP_BREAK).stage).toBe('break');

    const live = renderDisplay(STORY_COMP_LIVE, { width: 1366, height: 1024 });
    expect(screen.getByText('climber.screen.upNow')).toBeTruthy();
    expect(screen.getAllByText(/^climber\.screen\.(next|then): /)).toHaveLength(2);
    expect(screen.getByTestId('wall-display-on-mat').getAttribute('data-color')).toBe('VIOLET');
    expect(screen.queryByText('climber.screen.break')).toBeNull();
    const liveHtml = live.container.innerHTML;
    cleanup();

    const paused = renderDisplay(STORY_COMP_BREAK, { width: 1366, height: 1024 });
    expect(screen.getByText('climber.screen.break')).toBeTruthy();
    expect(screen.queryByText('climber.screen.upNow')).toBeNull();
    expect(screen.queryAllByText(/^climber\.screen\.(next|then): /)).toHaveLength(0);
    expect(screen.queryByTestId('wall-display-on-mat')).toBeNull();
    expect(paused.container.innerHTML).not.toBe(liveHtml);
  });

  it('never cuts a podium grade, down to the narrowest iPad split', () => {
    renderDisplay(STORY_COMP_FINISHED, IPAD_NARROWEST_SPLIT);
    const grades = screen.getAllByTestId('comp-podium-grade');
    expect(grades.map((grade) => grade.textContent)).toEqual(['V5', 'V6', 'V4', 'V5']);
    for (const grade of grades) {
      // Its own line, apart from "Reached": shrunk only if the place is narrower than the grade, never ellipsised.
      expect(grade.getAttribute('data-lines')).toBe('1');
      expect(grade.getAttribute('data-fit')).toBe('shrinks');
      expect(grade.getAttribute('data-min-scale')).toBeNull();
      expect(grade.previousElementSibling?.textContent).toBe('Reached');
    }
    // The two podiums stack, each the full width, so every place has room for the grade on its own line.
    const { columnWidth } = wallDisplayLayout(IPAD_NARROWEST_SPLIT, 2);
    expect(columnWidth).toBe(IPAD_NARROWEST_SPLIT.width - 2 * WALL_PADDING);
    expect(podiumPlaceTextWidth(columnWidth)).toBeGreaterThanOrEqual(WIDEST_GRADE_AT_LARGE_TEXT);
    const podiums = screen
      .getAllByTestId(/^comp-podium-/)
      .filter((node) => node.dataset.testid !== 'comp-podium-grade');
    expect(podiums).toHaveLength(2);
    for (const podium of podiums) {
      expect(JSON.parse(podium.parentElement?.getAttribute('data-style') ?? '{}')).toMatchObject({
        width: columnWidth,
      });
    }
  });

  it('keeps the climb to half the width at a narrow split, so who is up stays on screen', () => {
    renderDisplay(STORY_COMP_LIVE, IPAD_NARROWEST_SPLIT);
    const contentWidth = IPAD_NARROWEST_SPLIT.width - 2 * WALL_PADDING;
    expect(Number(screen.getByTestId('climb-art').getAttribute('data-width'))).toBeLessThanOrEqual(contentWidth / 2);
    expect(screen.getByText('climber.screen.upNow')).toBeTruthy();
  });

  it('puts both divisions side by side on a full-screen iPad, the climb at its full height', () => {
    const fullScreen = { width: 1366, height: 1024 };
    const layout = wallDisplayLayout(fullScreen, 2);
    expect(layout.art.height).toBe(Math.round(fullScreen.height * 0.58));
    expect(2 * layout.columnWidth).toBeLessThan(fullScreen.width - 2 * WALL_PADDING);
    expect(podiumPlaceTextWidth(layout.columnWidth)).toBeGreaterThan(podiumPlaceTextWidth(320 - 2 * WALL_PADDING));
  });
});
