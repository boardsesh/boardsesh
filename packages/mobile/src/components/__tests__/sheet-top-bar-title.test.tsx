// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ OS: 'ios', fontScale: 3.571 }));
vi.mock('react-native', () => ({
  Platform: phone,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: phone.fontScale }),
}));
vi.mock('../../providers/theme-provider', () => {
  const textStyles = { headline: { fontSize: 17, lineHeight: 22 }, footnote: { fontSize: 13, lineHeight: 18 } };
  return { useTheme: () => ({ systemColors: { secondaryLabel: '#666' }, textStyles }) };
});
type TextProps = {
  children: ReactNode;
  style?: unknown;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
};
vi.mock('../Text', () => ({
  Text: ({ children, style, numberOfLines, allowFontScaling, maxFontSizeMultiplier }: TextProps) => (
    <span
      data-lines={numberOfLines}
      data-scaling={String(allowFontScaling)}
      data-max-scale={maxFontSizeMultiplier}
      data-style={JSON.stringify(Object.assign({}, ...[style].flat(3).filter(Boolean)))}
    >
      {children}
    </span>
  ),
}));
vi.mock('../LargeContentViewer', () => ({
  LargeContentViewer: ({ title, children }: { title: string; children: ReactNode }) => (
    <div data-testid="viewer" data-title={title}>
      {children}
    </div>
  ),
}));

import { SheetTopBarTitle } from '../SheetTopBarTitle';

beforeEach(() => {
  phone.OS = 'ios';
});
afterEach(cleanup);

const bar = (props: Partial<Parameters<typeof SheetTopBarTitle>[0]> = {}) =>
  render(<SheetTopBarTitle title="3 selected" wrapSubtitle={false} isAtStart={false} {...props} />);

it('caps both lines on an iPhone, and shows their words large on a long press', () => {
  bar({ subtitle: '2 attempts stay private' });
  for (const words of ['3 selected', '2 attempts stay private']) {
    expect(screen.getByText(words).getAttribute('data-max-scale')).toBe('1.2');
    expect(screen.getByText(words).getAttribute('data-lines')).toBe('1');
  }
  expect(screen.getByTestId('viewer').getAttribute('data-title')).toBe('3 selected\n2 attempts stay private');
});

it('shows the title alone large where there is no second line', () => {
  bar();
  expect(screen.getByTestId('viewer').getAttribute('data-title')).toBe('3 selected');
});

it('caps the line height with the text on Android', () => {
  phone.OS = 'android';
  bar();
  const title = screen.getByText('3 selected');
  const { fontSize, lineHeight } = JSON.parse(title.getAttribute('data-style') ?? '{}');
  expect(title.getAttribute('data-scaling')).toBe('false');
  expect(fontSize).toBeCloseTo(17 * 1.2);
  expect(lineHeight).toBeCloseTo(22 * 1.2);
});

it('gives a second line that must not be cut the lines it needs', () => {
  bar({ subtitle: '2 attempts stay private', wrapSubtitle: true });
  expect(screen.getByText('2 attempts stay private').getAttribute('data-lines')).toBeNull();
});
