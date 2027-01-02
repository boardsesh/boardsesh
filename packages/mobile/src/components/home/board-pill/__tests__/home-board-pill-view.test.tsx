// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const look = vi.hoisted(() => ({ variant: 'liquidGlass' as 'liquidGlass' | 'material' }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../../../test/flatten-style');
  return {
    Platform: { OS: 'ios', select: () => undefined },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
    View: (props: { children?: ReactNode; style?: unknown; testID?: string; accessibilityLabel?: string }) =>
      createElement(
        'div',
        {
          'data-testid': props.testID,
          'aria-label': props.accessibilityLabel,
          'data-style': JSON.stringify(flattenStyle(props.style)),
        },
        props.children,
      ),
  };
});
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: look.variant, systemColors: {} }),
}));
vi.mock('../../../../hooks/use-native-glass', () => ({ useNativeGlass: () => true }));
vi.mock('../../../GlassSurface', () => ({
  GlassSurface: ({ children, childrenInGlass }: { children?: ReactNode; childrenInGlass?: boolean }) =>
    createElement('div', { 'data-testid': childrenInGlass ? 'glass' : undefined }, children),
}));
vi.mock('../../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children, title }: { children?: ReactNode; title: string }) =>
    createElement('div', { title }, children),
}));
vi.mock('../../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../../Text', async () => {
  const { flattenStyle } = await import('../../../../../test/flatten-style');
  return {
    Text: (props: { children?: ReactNode; style?: unknown; testID?: string; numberOfLines?: number }) =>
      createElement(
        'p',
        {
          'data-testid': props.testID,
          'data-lines': props.numberOfLines,
          'data-style': JSON.stringify(flattenStyle(props.style)),
        },
        props.children,
      ),
  };
});
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: (props: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityHint?: string;
    accessibilityState?: { expanded: boolean };
    testID: string;
  }) =>
    createElement(
      'button',
      {
        onClick: props.onPress,
        'aria-label': props.accessibilityLabel,
        'aria-description': props.accessibilityHint,
        'aria-expanded': props.accessibilityState?.expanded,
        'data-testid': props.testID,
      },
      props.children,
    ),
}));
vi.mock('../../../boards/BoardThumbnail', () => ({
  BoardThumbnail: ({ size, shape }: { size: number; shape: string }) =>
    createElement('img', { alt: '', 'data-testid': 'picture', 'data-size': size, 'data-shape': shape }),
}));

import { NativeHeaderActionContext, NativeTitleMaxWidthContext } from '../../../chrome/native-header-action-context';
import { HomeBoardPillView } from '../HomeBoardPillView';
import type { HomeBoardPillState } from '../use-home-board-pill-copy';

const BOARD = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
const LONG_GYM = 'Southern Highlands Climbing and Bouldering Gym, Bowral';
const on = (place: string | null, angle: string | null = '40°'): HomeBoardPillState => ({
  kind: 'board',
  summary: { name: 'Kilter Original', place, angle },
});
const onPress = vi.fn();
const show = (state: HomeBoardPillState, width?: number) =>
  render(
    createElement(
      NativeTitleMaxWidthContext.Provider,
      { value: width },
      createElement(HomeBoardPillView, { state, board: state.kind === 'board' ? BOARD : null, onPress }),
    ),
  );
const pillOn = (place: string) => createElement(HomeBoardPillView, { state: on(place), board: BOARD, onPress });
const pill = () => screen.getByTestId('home-board-pill');
const styleOf = (element: Element | null | undefined) =>
  JSON.parse(element?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
const icons = () => [...document.querySelectorAll('[data-icon]')].map((icon) => icon.getAttribute('data-icon'));

beforeEach(() => {
  look.variant = 'liquidGlass';
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('on a board', () => {
  it('is a round picture, the board with a caret, and the gym and angle under it', () => {
    show(on('Blochaus'));
    expect(screen.getByTestId('picture').dataset).toMatchObject({ size: '36', shape: 'circle' });
    expect(pill().textContent).toBe('Kilter OriginalBlochaus\u00a0· 40°');
    expect(icons()).toEqual(['chevron.down']);
    expect(pill().getAttribute('aria-label')).toBe('mobile.home.boardCard.youreOn, Kilter Original, Blochaus · 40°');
    expect(pill().getAttribute('aria-description')).toBe('mobile.home.boardCard.switchHint');
    fireEvent.click(pill());
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('points its caret up while the sheet is open, and says so', () => {
    const { rerender } = render(pillOn('Blochaus'));
    const turn = () => styleOf(document.querySelector('[data-icon="chevron.down"]')?.parentElement).transform;
    expect(pill().getAttribute('aria-expanded')).toBe('false');
    expect(turn()).toBeUndefined();
    rerender(createElement(HomeBoardPillView, { state: on('Blochaus'), board: BOARD, isExpanded: true, onPress }));
    expect(pill().getAttribute('aria-expanded')).toBe('true');
    expect(turn()).toEqual([{ rotate: '180deg' }]);
    cleanup();
    // Without a board it opens a screen, which nothing folds back into the pill.
    show({ kind: 'noBoard' });
    expect(pill().getAttribute('aria-expanded')).toBeNull();
  });

  it('has its picture in the glass in UIKit’s bar, which shades the page under a picture of its own', () => {
    const isInGlass = () => screen.getByTestId('glass').contains(screen.getByTestId('picture'));
    show(on('Blochaus'));
    expect(isInGlass()).toBe(false);
    cleanup();
    render(createElement(NativeHeaderActionContext.Provider, { value: true }, pillOn('Blochaus')));
    expect(isInGlass()).toBe(true);
    // The words keep clear of it.
    expect(styleOf(pill().firstElementChild).width).toBe(36);
    expect(pill().textContent).toBe('Kilter OriginalBlochaus\u00a0· 40°');
  });

  it.each([
    ['liquidGlass', 44],
    ['material', 48],
  ] as const)('is a whole touch target on %s', (variant, height) => {
    look.variant = variant;
    const { container } = show(on('Blochaus'));
    expect(styleOf(container.firstElementChild).height).toBe(height);
  });

  it('shortens a 54-character gym and keeps the angle, with all of it in the label', () => {
    expect(LONG_GYM).toHaveLength(54);
    show(on(LONG_GYM), 199);
    const place = screen.getByTestId('home-board-pill-place');
    const angle = screen.getByTestId('home-board-pill-angle');
    expect([place.dataset.lines, styleOf(place).flexShrink]).toEqual(['1', 1]);
    expect(styleOf(angle).flexShrink).toBe(0);
    expect(angle.textContent).toBe('\u00a0· 40°');
    expect(pill().getAttribute('aria-label')).toContain(`${LONG_GYM} · 40°`);
  });

  it('is the angle alone under a board with no place, and one line with neither', () => {
    show(on(null));
    expect(pill().textContent).toBe('Kilter Original40°');
    cleanup();
    show(on(null, null));
    expect(pill().textContent).toBe('Kilter Original');
  });

  it.each([
    [111, ''],
    [112, 'Kilter OriginalBlochaus\u00a0· 40°'],
  ])('is the picture and the caret where there is no room for words: %spt', (width, words) => {
    show(on('Blochaus'), width);
    expect(pill().textContent).toBe(words);
    expect(screen.getByTestId('picture')).toBeTruthy();
    expect(icons()).toEqual(['chevron.down']);
    expect(pill().getAttribute('aria-label')).toContain('Blochaus · 40°');
  });
});

it('asks for a board when there is none', () => {
  show({ kind: 'noBoard' });
  expect(pill().textContent).toBe('mobile.home.boardCard.findTitle');
  expect(icons()).toEqual(['boards', 'chevron.down']);
  fireEvent.click(pill());
  expect(onPress).toHaveBeenCalledOnce();
});

it('offers another try, and says at what, when the stored board could not be read', () => {
  show({ kind: 'failed' });
  expect(pill().textContent).toBe('actions.retrymobile.emptyState.boardRestoreFailed.title');
  expect(icons()).toEqual(['refresh']);
});

it.each([undefined, 99])('has nothing to tap while the board is read, at %s', (width) => {
  show({ kind: 'loading' }, width);
  expect(screen.getByTestId('home-board-pill-loading').getAttribute('aria-label')).toBe('actions.loading');
  expect(screen.queryByRole('button')).toBeNull();
});
