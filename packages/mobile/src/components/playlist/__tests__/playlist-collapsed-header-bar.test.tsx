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
  useWindowDimensions: () => ({ fontScale: 3 }),
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: Box) => createElement('section', null, children) },
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, textStyles: { headline: {} } }),
}));
vi.mock('../../ProgressiveBlur', () => ({ ProgressiveBlur: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ style, children, maxFontSizeMultiplier }: Box & { maxFontSizeMultiplier?: number }) =>
    createElement(
      'span',
      { 'data-style': JSON.stringify(flattenStyle(style)), 'data-max-scale': maxFontSizeMultiplier },
      children,
    ),
}));

import { PlaylistCollapsedHeaderBar } from '../PlaylistCollapsedHeaderBar';
import { PlaylistHeaderButtons } from '../PlaylistHeaderButtons';

const BUTTON = 44;
/** Where the back button ends, and the least the name keeps from the edge. */
const BACK_ROOM = 64;
/** The buttons end 16 pt from the edge, in glass that is up to 6 pt wider on both sides, and the name keeps 8 pt off it. */
const buttonsRoomOf = (count: number) => (count === 0 ? BACK_ROOM : count * BUTTON + 16 + 12 + 8);

const barWith = (buttonsWidth: number) => (
  <PlaylistCollapsedHeaderBar name="Name" topInset={62} height={114} buttonsWidth={buttonsWidth} fadeStyle={{}} />
);
const styleOf = (element: Element) => JSON.parse(element.getAttribute('data-style') ?? '{}') as Record<string, unknown>;

/**
 * Lays the bar out as the app does: drawn before the buttons are measured, and
 * then given their width. React Native's Fabric renderer keeps the flex basis of
 * a view's first layout when only its style changes, which Yoga by itself does
 * not. So the first one is put back, and a bar that moves the name by a changed
 * basis leaves it under the buttons here too.
 */
function layOutNameBeside(screen: number, buttonsWidth: number, textWidth: number) {
  const { container, rerender, unmount } = render(barWith(0));
  const views = [...container.querySelectorAll('[data-style]')];
  const firstBases = views.map((view) => styleOf(view).flexBasis);
  rerender(barWith(buttonsWidth));
  views.forEach((view, index) => {
    if (firstBases[index] !== undefined) {
      view.setAttribute('data-style', JSON.stringify({ ...styleOf(view), flexBasis: firstBases[index] }));
    }
  });
  const name = container.querySelector('span')!;
  const { boxOf, free } = layOutRendered(name.parentElement!, screen, (element) =>
    element === name ? { width: textWidth, height: 22 } : null,
  );
  const box = boxOf(name);
  free();
  unmount();
  return box;
}
const layOutName = (screen: number, count: number, textWidth: number) =>
  layOutNameBeside(screen, count * BUTTON, textWidth);

afterEach(cleanup);

describe('the name in the collapsed header bar', () => {
  // The small iPhones, the ones with a larger screen, and an iPad. From a short
  // name to one wider than the screen, which any is with large text.
  const SCREENS = [320, 375, 402, 440, 834];
  const TEXTS = [40, 85, 126, 158, 230, 402, 1200];

  it.each([0, 1, 2, 3, 4])('stays between the back button and %i buttons, and uses all the room there is', (count) => {
    for (const screen of SCREENS) {
      const end = screen - buttonsRoomOf(count);
      for (const textWidth of TEXTS) {
        const { left, right, width } = layOutName(screen, count, textWidth);
        const at = `${screen} pt screen, ${textWidth} pt name`;
        expect(left, at).toBeGreaterThanOrEqual(BACK_ROOM);
        expect(right, at).toBeLessThanOrEqual(end);
        // Cut only when all the room is taken. Yoga rounds to whole points here.
        expect(Math.abs(width - Math.min(textWidth, end - BACK_ROOM)), at).toBeLessThanOrEqual(1);
      }
    }
  });

  it.each([0, 1, 2, 3, 4])('is centred on the screen beside %i buttons while it fits there', (count) => {
    for (const screen of SCREENS) {
      const room = screen - 2 * buttonsRoomOf(count);
      if (room > 0) {
        const { left, right, width } = layOutName(screen, count, room);
        expect((left + right) / 2, `${screen} pt screen`).toBeCloseTo(screen / 2, 0);
        expect(width).toBe(room);
      }
    }
  });

  it.each([
    [402, 4, 158, 64, 190],
    [375, 4, 158, 64, 163],
    [320, 3, 158, 64, 152],
  ])('is cut and not pushed under the buttons: %i pt screen, %i buttons', (screen, count, textWidth, left, right) => {
    expect(layOutName(screen, count, textWidth)).toMatchObject({ left, right });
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
        <PlaylistHeaderButtons filterButton={null} onWidthChange={(width) => widths.push(width)}>
          ▶
        </PlaylistHeaderButtons>
      ) : null;
    }
    render(<Header />);
    // Three of them, until the real width is there.
    expect(widths).toEqual([144]);
    act(() => header.onLayout?.({ nativeEvent: { layout: { width: 92 } } }));
    expect(widths).toEqual([144, 92]);
    act(() => hide());
    expect(widths).toEqual([144, 92, 0]);
  });

  it('keep the name clear of three buttons when their width never arrives', () => {
    let buttonsWidth = 0;
    render(
      <PlaylistHeaderButtons filterButton={null} onWidthChange={(width) => (buttonsWidth = width)}>
        ▶
      </PlaylistHeaderButtons>,
    );
    for (const screen of [320, 375, 402, 440]) {
      for (const textWidth of [85, 158, 402]) {
        const { left, right } = layOutNameBeside(screen, buttonsWidth, textWidth);
        expect(left).toBeGreaterThanOrEqual(BACK_ROOM);
        expect(right, `${screen} pt screen, ${textWidth} pt name`).toBeLessThanOrEqual(screen - buttonsRoomOf(3));
      }
    }
  });
});

it('stops growing its name with the text size, which the bar does not follow', () => {
  const { container } = render(barWith(0));
  expect(container.querySelector('span')?.getAttribute('data-max-scale')).toBe('1.2');
});
