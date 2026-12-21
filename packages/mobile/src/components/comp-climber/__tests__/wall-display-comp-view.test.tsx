// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { buildCompScreenModel } from '@boardsesh/kiosk';
import { buildCompScreenFixture, type CompScreenFixtureName } from '@boardsesh/kiosk/comp-fixtures';
import { wallDisplayCompModel, type WallDisplayCompModel } from '../../../lib/comps/comp-screen-model';
import { podiumPlaceTextWidth } from '../comp-podium-metrics';
import { WALL_PADDING, wallDisplayLayout } from '../wall-display-layout';

type Children = { children?: ReactNode };
type Styled = Children & { style?: unknown; testID?: string; accessibilityLabel?: string };
type TextProps = Children & {
  testID?: string;
  variant?: string;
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
  View: ({ children, style, testID, accessibilityLabel }: Styled) =>
    createElement(
      'div',
      { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)), 'aria-label': accessibilityLabel },
      children,
    ),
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
  Text: ({ children, testID, variant, color, numberOfLines, adjustsFontSizeToFit, minimumFontScale }: TextProps) =>
    createElement(
      'span',
      {
        'data-testid': testID,
        'data-variant': variant,
        'data-color': color,
        'data-lines': numberOfLines,
        'data-fit': adjustsFontSizeToFit ? 'shrinks' : undefined,
        'data-min-scale': minimumFontScale,
      },
      children,
    ),
}));
vi.mock('../../Icon', () => ({
  Icon: ({ name }: { name: string }) => createElement('i', { 'data-testid': `icon-${name}` }),
}));
vi.mock('../../comp-setup/CompStatusPill', () => ({ CompCategoryStatusPill: () => null }));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ size, frames }: { size: { width: number; height: number }; frames: string }) =>
    createElement('img', { alt: 'climb', 'data-testid': 'climb-art', 'data-width': size.width, 'data-frames': frames }),
}));

import { WallDisplayCompView } from '../WallDisplayCompView';

const BOARD = { boardName: 'tension' as const, layoutId: 10, sizeId: 6, setIds: '12,13' };
/** The narrowest an iPad gives an app: a third of the screen in Split View, or Slide Over. */
const IPAD_NARROWEST_SPLIT = { width: 320, height: 1024 };
const IPAD_FULL_SCREEN = { width: 1366, height: 1024 };
/** "V5+", the widest V-grade, in SF Pro at caption1's 22 pt Dynamic Type size. */
const WIDEST_GRADE_AT_LARGE_TEXT = 41;

function model(name: CompScreenFixtureName): WallDisplayCompModel {
  const { snapshot, now } = buildCompScreenFixture(name);
  const built = wallDisplayCompModel(buildCompScreenModel(snapshot, now));
  if (!built) {
    throw new Error(`${name} is not a wall display state`);
  }
  return built;
}

function renderDisplay(name: CompScreenFixtureName, size = IPAD_FULL_SCREEN) {
  Object.assign(windowSize, size);
  return render(createElement(WallDisplayCompView, { model: model(name), board: BOARD }));
}

afterEach(cleanup);

describe('WallDisplayCompView on the kiosk screen model', () => {
  it('calls the climbers to a starting category over the bare board, first up and the running order', () => {
    renderDisplay('category-starting');
    expect(screen.getByTestId('climb-art').getAttribute('data-frames')).toBe('');
    expect(screen.getByText('climber.wall.toTheBoard')).toBeTruthy();
    expect(screen.getByText('climber.wall.firstUp {"name":"Mia R."}')).toBeTruthy();
    expect(screen.getByText('climber.wall.rules {"count":3}')).toBeTruthy();
    // Women start the ladder, Open join two climbs in.
    expect(screen.getByText('climber.wall.startsAt {"division":"Women","position":1}')).toBeTruthy();
    expect(screen.getByText('climber.wall.joinsAt {"division":"Open","position":3}')).toBeTruthy();
    const order = screen.getByTestId('wall-display-running-order');
    expect(within(order).getByText('Mia R.')).toBeTruthy();
    // "#7" kept their name off the screen: the running order says "Climber 7".
    expect(within(order).getByText('climber.standIn {"order":7}')).toBeTruthy();
  });

  it('draws a live climb: its art, who is up on which attempt, next and then, the field and its OUT stacks', () => {
    renderDisplay('climb-live');
    expect(screen.getByTestId('climb-art').getAttribute('data-frames')).not.toBe('');
    expect(screen.getByText('climber.climbWithGrade {"position":5,"grade":"6c/V5"}')).toBeTruthy();
    expect(screen.getByText('climber.screen.upNow')).toBeTruthy();
    expect(screen.getByText('climber.wall.attempt {"number":2}')).toBeTruthy();
    expect(screen.getAllByText(/^climber\.screen\.(next|then): /)).toHaveLength(2);
    const onMat = screen.getByTestId('wall-display-on-mat');
    expect(onMat.textContent).toBe('Mia R.');
    expect(onMat.getAttribute('data-color')).toBe('VIOLET');
    // The marker is a shape, not just the colour.
    expect(onMat.parentElement?.querySelector('[data-testid="icon-chevron.right"]')).toBeTruthy();
    expect(onMat.parentElement?.getAttribute('aria-label')).toMatch(/^climber\.wall\.onMat, Mia R\., /);

    // Out with a place and the short grade they reached: "V4", never cut, the name gives way.
    const grades = screen.getAllByTestId('wall-display-out-grade');
    expect(grades.map((grade) => grade.textContent)).toEqual(['V3', 'V2', 'V4', 'V3']);
    for (const grade of grades) {
      expect(grade.getAttribute('data-lines')).toBe('1');
      expect(grade.getAttribute('data-fit')).toBeNull();
    }
    expect(screen.getByText('climber.wall.more {"number":1}')).toBeTruthy();
  });

  it('puts the latest call under who is up, with where it leaves the climber', () => {
    renderDisplay('climb-live-call');
    const call = screen.getByTestId('wall-display-call');
    expect(within(call).getByText('climber.call.out {"name":"Ola F."}')).toBeTruthy();
    // Fifth, shared, and the grade they reached.
    expect(call.textContent).toMatch(/climber\.wall\.placeReached .*"place":"=climber\.you\.place.*"grade":"V4"/);
    cleanup();

    renderDisplay('climb-live');
    expect(screen.queryByTestId('wall-display-call')).toBeNull();
  });

  it('draws a final a size up: four or fewer climbers left on the climb', () => {
    renderDisplay('climb-live-final-four');
    expect(screen.getByTestId('wall-display-on-mat').getAttribute('data-variant')).toBe('title1');
    expect(screen.getByText('climber.climbWithGrade {"position":8,"grade":"7b/V8"}')).toBeTruthy();
    cleanup();

    renderDisplay('climb-live');
    expect(screen.getByTestId('wall-display-on-mat').getAttribute('data-variant')).toBe('title3');
  });

  it('draws a break apart from a live climb: the break line and where it resumes, nobody up or on the mat', () => {
    const live = renderDisplay('climb-live');
    const liveHtml = live.container.innerHTML;
    cleanup();

    const paused = renderDisplay('break');
    expect(screen.getByText('climber.screen.break')).toBeTruthy();
    expect(screen.getByText('climber.wall.backAt {"position":5}')).toBeTruthy();
    expect(screen.getByTestId('climb-art').getAttribute('data-frames')).toBe('');
    expect(screen.queryByText('climber.screen.upNow')).toBeNull();
    expect(screen.queryAllByText(/^climber\.screen\.(next|then): /)).toHaveLength(0);
    expect(screen.queryByTestId('wall-display-on-mat')).toBeNull();
    expect(paused.container.innerHTML).not.toBe(liveHtml);
  });

  it('gives a finished category its podiums and the next three, and names what comes next', () => {
    renderDisplay('category-finished');
    expect(screen.queryByTestId('climb-art')).toBeNull();
    expect(screen.getByText('climber.screen.between {"category":"Open C"}')).toBeTruthy();
    expect(screen.getByText(/^climber\.screen\.nextUp \{"category":"Open B","time":/)).toBeTruthy();
    expect(screen.getAllByTestId(/^wall-display-rest-/)).toHaveLength(2);
    // Second, first, third in each podium; the short grade on its own line.
    const grades = screen.getAllByTestId('comp-podium-grade');
    expect(grades.map((grade) => grade.textContent)).toEqual(['V7', 'V8', 'V5', 'V8', 'V8', 'V5']);
  });

  it('shows the whole night once the comp is over, last category first', () => {
    renderDisplay('comp-finished');
    expect(screen.queryByTestId('climb-art')).toBeNull();
    expect(screen.getByText('climber.screen.results')).toBeTruthy();
    expect(screen.getByText('climber.screen.finished')).toBeTruthy();
    const results = screen.getAllByTestId(/^wall-display-result-/);
    expect(results.map((result) => result.querySelector('[data-variant="title2"]')?.textContent)).toEqual([
      'climber.categoryLine {"name":"Open A","angle":50}',
      'climber.categoryLine {"name":"Open B","angle":40}',
      'climber.categoryLine {"name":"Open C","angle":35}',
    ]);
  });
});

describe('WallDisplayCompView at the narrowest iPad split', () => {
  it('never cuts a podium grade', () => {
    renderDisplay('category-finished', IPAD_NARROWEST_SPLIT);
    const grades = screen.getAllByTestId('comp-podium-grade');
    expect(grades.length).toBeGreaterThan(0);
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

  it('keeps the climb to half the width, so who is up stays on screen', () => {
    renderDisplay('climb-live', IPAD_NARROWEST_SPLIT);
    const contentWidth = IPAD_NARROWEST_SPLIT.width - 2 * WALL_PADDING;
    expect(Number(screen.getByTestId('climb-art').getAttribute('data-width'))).toBeLessThanOrEqual(contentWidth / 2);
    expect(screen.getByText('climber.screen.upNow')).toBeTruthy();
  });

  it('puts both divisions side by side on a full-screen iPad, the climb at its full height', () => {
    const layout = wallDisplayLayout(IPAD_FULL_SCREEN, 2);
    expect(layout.art.height).toBe(Math.round(IPAD_FULL_SCREEN.height * 0.58));
    expect(2 * layout.columnWidth).toBeLessThan(IPAD_FULL_SCREEN.width - 2 * WALL_PADDING);
    expect(podiumPlaceTextWidth(layout.columnWidth)).toBeGreaterThan(podiumPlaceTextWidth(320 - 2 * WALL_PADDING));
  });
});
