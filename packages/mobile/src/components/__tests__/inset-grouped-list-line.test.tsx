// @vitest-environment jsdom
// The line between two rows: one pixel, also in a sheet that iOS draws smaller than it is laid out.
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../test/flatten-style');
  return {
    Platform: { OS: 'ios' },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    StyleSheet: { create: <T,>(styles: T): T => styles, hairlineWidth: 1 / 3 },
    View: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
      createElement('div', { 'data-style': JSON.stringify(flattenStyle(style)) }, children),
  };
});
vi.mock('../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
}));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { separator: '#SEPARATOR' } }),
}));

import { InsetGroupedList } from '../InsetGroupedList';

/** What a sheet of about half the screen was drawn at on iOS 26.5: rows 145 pixels apart came out at 139.25. */
const LOW_SHEET = 139.25 / 145;
const PIXELS_PER_POINT = 3;

afterEach(cleanup);

it('covers a whole pixel in a low sheet, and never two on a screen', () => {
  const { container } = render(
    <InsetGroupedList>
      <p>one</p>
      <p>two</p>
    </InsetGroupedList>,
  );
  const line = container.querySelector('[data-style*="#SEPARATOR"]');
  const style = JSON.parse(line?.getAttribute('data-style') ?? '{}') as {
    height: number;
    transform?: { scaleY: number }[];
  };
  const drawn = style.height * PIXELS_PER_POINT * (style.transform?.[0].scaleY ?? 1);
  expect(drawn * LOW_SHEET).toBeGreaterThanOrEqual(1);
  expect(drawn).toBeLessThan(1.5);
});
