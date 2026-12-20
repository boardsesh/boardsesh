// @vitest-environment jsdom
// The grade chart's columns: a bar's length is its share of one shared track, so the grade and
// count columns beside it must be the same width on every row. The react-native stand-in reports a
// cell's natural width as ten points per character and prints the min width a cell was given.
import { cleanup, render } from '@testing-library/react';
import { createElement, useLayoutEffect, useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type HostProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  style?: unknown;
  onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
};

function minWidthOf(style: unknown): number | undefined {
  if (Array.isArray(style)) {
    return style.reduce<number | undefined>((found, entry) => minWidthOf(entry) ?? found, undefined);
  }
  return style && typeof style === 'object' && 'minWidth' in style ? (style.minWidth as number) : undefined;
}

function host(tag: string) {
  return function Host({ children, accessibilityLabel, style, onLayout }: HostProps) {
    const ref = useRef<HTMLElement>(null);
    useLayoutEffect(() => {
      onLayout?.({ nativeEvent: { layout: { width: (ref.current?.textContent ?? '').length * 10 } } });
    });
    return createElement(tag, { ref, 'aria-label': accessibilityLabel, 'data-min-width': minWidthOf(style) }, children);
  };
}

vi.mock('react-native', () => ({
  View: host('div'),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
}));
// Text prints no min width of its own: only the columns' cells are compared.
vi.mock('../../Text', () => {
  const Span = host('span');
  return { Text: ({ style: _style, ...rest }: HostProps) => createElement(Span, rest) };
});
vi.mock('../../../theme/tokens', () => ({ borderRadius: { sm: 4 }, spacing: [0, 4, 8, 12, 16] }));
vi.mock('../use-profile-format', () => ({
  useProfileFormat: () => ({
    t: (key: string, options: Record<string, unknown>) => `${key} ${JSON.stringify(options)}`,
    count: (kind: string, value: number) => `${value} ${kind}`,
  }),
}));

import { GradePyramid } from '../GradePyramid';

afterEach(cleanup);

const bars = [
  { label: 'V12', difficulty: 26, sends: 2, flashes: 1 },
  { label: 'V4', difficulty: 18, sends: 15, flashes: 0 },
  { label: 'V3', difficulty: 17, sends: 2, flashes: 0 },
];

/** Each row's [grade column, count column] min widths, in row order. */
function columns(container: HTMLElement): number[][] {
  return [...container.querySelectorAll('[aria-label]')].map((row) =>
    [...row.querySelectorAll('[data-min-width]')].map((cell) => Number(cell.getAttribute('data-min-width'))),
  );
}

describe('GradePyramid columns', () => {
  it('gives every row the same count column when one row also prints its flashes', () => {
    const { container } = render(<GradePyramid bars={bars} showFlashes />);
    // "2" plus the flash key's "1" is the widest count cell: 2 characters.
    expect(columns(container)).toEqual([
      [40, 28],
      [40, 28],
      [40, 28],
    ]);
    const counts = columns(container).map(([, count]) => count);
    expect(new Set(counts).size).toBe(1);
  });

  it('widens every row to the widest cell, not just the row that holds it', () => {
    const wide = [
      { label: 'V12', difficulty: 26, sends: 1234, flashes: 567 },
      { label: 'V4', difficulty: 18, sends: 3, flashes: 0 },
    ];
    const { container } = render(<GradePyramid bars={wide} showFlashes />);
    // "1234" and "567": 7 characters, so 70 on both rows.
    expect(columns(container)).toEqual([
      [40, 70],
      [40, 70],
    ]);
  });
});
