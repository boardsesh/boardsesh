// @vitest-environment jsdom
// Where the name stands in the bar over a scrolled list, laid out by Yoga: clear
// of the back button and of however many buttons the header has.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, useState, type ReactNode } from 'react';
import { flattenStyle } from '../../../../test/flatten-style';
import { layOutRendered } from '../../../../test/yoga-rendered-layout';

type Box = { style?: unknown; children?: ReactNode };
type LayoutEvent = { nativeEvent: { layout: { width: number } } };
const header = vi.hoisted(() => ({ onLayout: null as ((event: LayoutEvent) => void) | null }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  View: ({ style, children, onLayout }: Box & { onLayout?: (event: LayoutEvent) => void }) => {
    if (onLayout) {
      header.onLayout = onLayout;
    }
    return createElement('div', { 'data-style': JSON.stringify(flattenStyle(style)) }, children);
  },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ dark }: { dark: string }) => dark,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: Box) => createElement('section', null, children) },
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../ProgressiveBlur', () => ({ ProgressiveBlur: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ style, children }: Box) =>
    createElement('span', { 'data-style': JSON.stringify(flattenStyle(style)) }, children),
}));

import { PlaylistCollapsedHeaderBar } from '../PlaylistCollapsedHeaderBar';
import { PlaylistHeaderButtons } from '../PlaylistHeaderButtons';

/** An iPhone 17 Pro, and the header on it as iOS 26 draws it. */
const SCREEN = 402;
const BUTTON = 44;
const BACK_BUTTON_END = 60;
/** The glass around the buttons is 6 pt wider on both sides and ends 16 pt from the edge. */
const buttonsStart = (count: number) => SCREEN - 16 - 12 - count * BUTTON;

function layOutName(buttonsWidth: number, textWidth: number) {
  const { container } = render(
    <PlaylistCollapsedHeaderBar name="Name" topInset={62} height={114} buttonsWidth={buttonsWidth} fadeStyle={{}} />,
  );
  const name = container.querySelector('span')!;
  const { boxOf, free } = layOutRendered(name.parentElement!, SCREEN, (element) =>
    element === name ? { width: textWidth, height: 22 } : null,
  );
  const box = boxOf(name);
  free();
  return box;
}

afterEach(cleanup);

describe('the name in the collapsed header bar', () => {
  // "Climb later", "À grimper plus tard", and a name as wide as the screen, which any is with large text.
  it.each([85, 158, SCREEN])('stays between the back button and three buttons, %i pt of text', (textWidth) => {
    const { left, right, width } = layOutName(3 * BUTTON, textWidth);
    expect(left).toBeGreaterThanOrEqual(BACK_BUTTON_END);
    expect(right).toBeLessThanOrEqual(buttonsStart(3));
    // Cut only when all the room is taken.
    expect(width).toBeCloseTo(Math.min(textWidth, buttonsStart(3) - 8 - 64), 1);
  });

  it.each([0, 1, 2])('is centred on the screen beside %i buttons, as it was', (count) => {
    const { left, right } = layOutName(count * BUTTON, 150);
    expect((left + right) / 2).toBe(SCREEN / 2);
    expect(right - left).toBe(150);
  });

  it('gives a long name the room up to two buttons, and no more', () => {
    const { left, right } = layOutName(2 * BUTTON, SCREEN);
    expect(left).toBe(64);
    expect(right).toBeCloseTo(buttonsStart(2) - 8, 1);
  });
});

describe('the header buttons', () => {
  it('say how wide they are together, and that they are gone', () => {
    const widths: number[] = [];
    let hide = () => {};
    function Header() {
      const [isShown, setShown] = useState(true);
      hide = () => setShown(false);
      return isShown ? (
        <PlaylistHeaderButtons onWidthChange={(width) => widths.push(width)}>≡</PlaylistHeaderButtons>
      ) : null;
    }
    render(<Header />);
    act(() => header.onLayout?.({ nativeEvent: { layout: { width: 132 } } }));
    expect(widths).toEqual([132]);
    act(() => hide());
    expect(widths).toEqual([132, 0]);
  });
});
