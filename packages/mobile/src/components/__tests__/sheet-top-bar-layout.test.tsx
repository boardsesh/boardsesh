// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
}));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, spacing: { 2: 8, 4: 16 }, borderRadius: { sm: 4 } }),
}));

import { SheetTopBarLayout } from '../SheetTopBarLayout';

afterEach(cleanup);

it('has no balancing spacers at the start, so an action that comes or goes never moves the title', () => {
  const { rerender } = render(<SheetTopBarLayout center="4 selected" />);
  expect(screen.queryAllByTestId(/-balance$/)).toHaveLength(2);
  rerender(<SheetTopBarLayout center="4 selected" titleAlign="start" />);
  expect(screen.queryAllByTestId(/-balance$/)).toHaveLength(0);
  expect(screen.queryByTestId('sheet-top-bar-accent')).toBeNull();
});
