// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

type LayoutEvent = { nativeEvent: { layout: { width: number } } };
type ViewProps = { children?: ReactNode; testID?: string; style?: unknown; onLayout?: (event: LayoutEvent) => void };
const layoutHandlers = vi.hoisted(() => new Map<string, (event: LayoutEvent) => void>());

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  View: ({ children, testID, style, onLayout }: ViewProps) => {
    if (testID && onLayout) {
      layoutHandlers.set(testID, onLayout);
    }
    return (
      <div data-testid={testID} data-style={JSON.stringify(Object.assign({}, ...[style].flat(3).filter(Boolean)))}>
        {children}
      </div>
    );
  },
}));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, spacing: { 2: 8, 4: 16 }, borderRadius: { sm: 4 } }),
}));

import { SheetTopBarLayout } from '../SheetTopBarLayout';

afterEach(cleanup);

const lay = (part: 'row' | 'leading-flank' | 'trailing-flank', width: number) =>
  layoutHandlers.get(`sheet-top-bar-${part}`)?.({ nativeEvent: { layout: { width } } });
const styleOf = (part: string) =>
  JSON.parse(screen.getByTestId(`sheet-top-bar-${part}`).getAttribute('data-style') ?? '{}');
const widthOf = (part: 'leading-balance' | 'trailing-balance') => styleOf(part).width;

it('has no balancing spacers at the start, so an action that comes or goes never moves the title', () => {
  const { rerender } = render(<SheetTopBarLayout center="4 selected" />);
  expect(screen.queryAllByTestId(/-balance$/)).toHaveLength(2);
  rerender(<SheetTopBarLayout center="4 selected" titleAlign="start" />);
  expect(screen.queryAllByTestId(/-balance$/)).toHaveLength(0);
  expect(screen.queryByTestId('sheet-top-bar-accent')).toBeNull();
});

// 375 points, less the bar's padding (32) and the title's margins (16), leaves 327 for the actions and the title.
it.each([
  { case: 'balances the title while there is room', trailing: 100, spacer: 56 },
  { case: 'balances with only what is left beside wide actions', trailing: 200, spacer: 83 },
  { case: 'leaves no spacer where the actions fill the bar', trailing: 300, spacer: 0 },
])('$case', ({ trailing, spacer }) => {
  render(<SheetTopBarLayout leading="X" center="Invite to this session" trailing="Invite" />);
  act(() => {
    lay('row', 375);
    lay('leading-flank', 44);
    lay('trailing-flank', trailing);
  });
  expect(widthOf('leading-balance')).toBe(spacer);
  expect(widthOf('trailing-balance')).toBe(0);
});

it('gives a long title the room of a side with no action before cutting it', () => {
  render(<SheetTopBarLayout leading="X" center="Invite to this session" trailing={null} />);
  expect(styleOf('leading-flank')).toMatchObject({ minWidth: 44, flexShrink: 0 });
  const empty = styleOf('trailing-flank');
  expect(empty.width).toBe(44);
  expect(empty.minWidth).toBeUndefined();
  expect(empty.flexShrink).toBeGreaterThan(1000 * styleOf('title').flexShrink);
});

it('keeps the spacers as they are when a long title takes the empty side', () => {
  render(<SheetTopBarLayout leading="Cancel" center="Invite to this session" trailing={null} />);
  act(() => {
    lay('row', 375);
    lay('leading-flank', 60);
    lay('trailing-flank', 44);
  });
  expect(widthOf('trailing-balance')).toBe(16);
  act(() => lay('trailing-flank', 5));
  expect(widthOf('trailing-balance')).toBe(16);
  expect(widthOf('leading-balance')).toBe(0);
});
