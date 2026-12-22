// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type BoxProps = { children?: ReactNode; style?: unknown; testID?: string; onPress?: () => void };
const snapTo = vi.hoisted(() => vi.fn());
const gestureOptions = vi.hoisted(() => [] as { availableHeight?: number }[]);
const keyboard = vi.hoisted(() => ({ overlap: 0 }));
const onListScroll = vi.hoisted(() => vi.fn());

function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flatten));
  }
  return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

vi.mock('react-native', () => {
  const Box = ({ children, style, testID, onPress }: BoxProps) =>
    createElement(
      'div',
      { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)), onClick: onPress },
      children,
    );
  return {
    Pressable: Box,
    View: Box,
    StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
    useWindowDimensions: () => ({ width: 402, height: 874 }),
  };
});
vi.mock('../../gym-directory/panel-keyboard', () => ({
  useKeyboardOverlap: () => 0,
  panelBoxHeight: (windowHeight: number) => windowHeight,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: BoxProps) => createElement('div', null, children) },
}));
vi.mock('react-native-gesture-handler', () => ({ GestureDetector: ({ children }: BoxProps) => children }));
vi.mock('@shopify/flash-list', () => ({ FlashList: () => null }));
vi.mock('../../../theme/tokens', () => ({
  borderRadius: { xl: 16 },
  shadows: { lg: {} },
  spacing: { 2: 8, 4: 16 },
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { secondaryBackground: '#111', separator: '#222' },
    sheet: { corners: null, handleStyle: { width: 36, height: 5, borderRadius: 3 } },
  }),
}));
vi.mock('../../gym-directory/panel-keyboard', () => ({
  useKeyboardOverlap: () => keyboard.overlap,
  panelBoxHeight: (box: number, overlap: number) => Math.max(0, box - overlap),
}));
vi.mock('../../gym-directory/use-gym-panel-gesture', () => ({
  useGymPanelGesture: (options: { availableHeight?: number }) => {
    gestureOptions.push(options);
    return {
      snapTo,
      ensureVisible: vi.fn(),
      settledDetent: 'medium',
      panelHeight: 800,
      panelAnimatedStyle: {},
      gesture: {},
      nativeGesture: {},
      scrollEnabled: false,
      onListScroll,
      onHeaderLayout: vi.fn(),
    };
  },
}));
vi.mock('../GymMapRow', () => ({ GymMapRow: () => null }));

import { GymMapPanel } from '../GymMapPanel';
import { useGymMapPanelListProps } from '../gym-map-panel-scroll';

const copy = { render: (ref: { key: string }) => ref.key, renderLine: () => '', locale: 'en-GB' };

function renderPanel(mapAvailable: boolean, card: ReactNode = null) {
  const props = {
    copy,
    header: null,
    listHeader: null,
    rows: [],
    onPressRow: vi.fn(),
    onPressInRow: vi.fn(),
    card,
  };
  const view = render(<GymMapPanel {...props} mapAvailable={mapAvailable} />);
  return { ...view, rerenderWith: (next: boolean) => view.rerender(<GymMapPanel {...props} mapAvailable={next} />) };
}

describe('GymMapPanel handle', () => {
  it('is a 44 pt tall, wide touch target around the unchanged bar', () => {
    const { getByTestId } = renderPanel(true);
    const handle = getByTestId('gym-map-panel-handle');
    const target = JSON.parse(handle.getAttribute('data-style') ?? '{}') as { width: number; height: number };
    expect(target.height).toBeGreaterThanOrEqual(44);
    expect(target.width).toBeGreaterThanOrEqual(120);
    const bar = JSON.parse(handle.firstElementChild?.getAttribute('data-style') ?? '{}') as Record<string, number>;
    expect(bar).toMatchObject({ width: 36, height: 5 });
  });

  it('goes to full when the map gives up after opening', () => {
    snapTo.mockClear();
    const { rerenderWith } = renderPanel(true);
    expect(snapTo).not.toHaveBeenCalled();
    rerenderWith(false);
    expect(snapTo).toHaveBeenCalledWith('high');
  });
});

describe('GymMapPanel while typing and with a card (Codex on #8991)', () => {
  it('ends at the keyboard top, so rows and suggestions stay above it', () => {
    keyboard.overlap = 336;
    renderPanel(true);
    expect(gestureOptions.at(-1)?.availableHeight).toBe(874 - 336);
    keyboard.overlap = 0;
    renderPanel(true);
    expect(gestureOptions.at(-1)?.availableHeight).toBe(874);
  });

  it("fills behind the keyboard's glass in the panel's colour, so the map never shows through (a05)", () => {
    keyboard.overlap = 336;
    const typing = renderPanel(true);
    const fill = JSON.parse(typing.getByTestId('gym-map-panel-keyboard-fill').getAttribute('data-style') ?? '{}');
    expect(fill).toMatchObject({ position: 'absolute', top: '100%', height: 336, backgroundColor: '#111' });
    typing.unmount();
    keyboard.overlap = 0;
    expect(renderPanel(true).queryByTestId('gym-map-panel-keyboard-fill')).toBeNull();
  });

  it('hands the card its scroll contract instead of wrapping it in a ScrollView', () => {
    const seen: ReturnType<typeof useGymMapPanelListProps>[] = [];
    function CardProbe() {
      seen.push(useGymMapPanelListProps());
      return <div data-testid="card-probe" />;
    }
    const { getByTestId } = renderPanel(true, <CardProbe />);
    expect(getByTestId('card-probe')).toBeTruthy();
    expect(seen.at(-1)).toMatchObject({ scrollEnabled: false, onScroll: onListScroll, bounces: false });
  });
});
