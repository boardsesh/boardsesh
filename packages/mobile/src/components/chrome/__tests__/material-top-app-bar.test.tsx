// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const safeArea = vi.hoisted(() => ({ top: 24, bottom: 0, left: 0, right: 0 }));

type ViewMockProps = {
  children?: ReactNode;
  style?: unknown;
  testID?: string;
  onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void;
};

vi.mock('react-native', () => ({
  View: ({ children, style, testID, onLayout }: ViewMockProps) =>
    createElement(
      'div',
      {
        'data-testid': testID,
        'data-style': JSON.stringify(Object.assign({}, ...[style].flat(10).filter(Boolean))),
        onClick: onLayout ? () => onLayout({ nativeEvent: { layout: { height: 112 } } }) : undefined,
      },
      children,
    ),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => safeArea,
}));
vi.mock('react-native-paper', () => ({
  Appbar: {
    Header: ({ children, elevated }: { children?: ReactNode; elevated?: boolean }) =>
      createElement('div', { 'data-appbar': 'true', 'data-elevated': String(elevated) }, children),
  },
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { background: '#0F0B16' },
  }),
}));

import { MaterialTopAppBar } from '../MaterialTopAppBar';
import { HorizontalSafeAreaApplied } from '../../../hooks/use-horizontal-safe-area';

const bandStyle = (root: HTMLElement) =>
  JSON.parse(root.querySelector('[data-testid="bar"]')?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;

describe('MaterialTopAppBar', () => {
  beforeEach(() => {
    safeArea.left = 0;
    safeArea.right = 0;
  });

  it('keeps the band controls clear of the side safe area without doubling ancestor padding', () => {
    safeArea.left = 12;
    safeArea.right = 84;
    const { container, rerender } = render(
      <MaterialTopAppBar testID="bar" onHeightChange={vi.fn()}>
        <span>Title</span>
      </MaterialTopAppBar>,
    );
    expect(bandStyle(container)).toMatchObject({ paddingLeft: 12, paddingRight: 84 });
    rerender(
      <HorizontalSafeAreaApplied>
        <MaterialTopAppBar testID="bar" onHeightChange={vi.fn()}>
          <span>Title</span>
        </MaterialTopAppBar>
      </HorizontalSafeAreaApplied>,
    );
    expect(bandStyle(container)).toMatchObject({ paddingLeft: 0, paddingRight: 0 });
  });

  it('is the page colour with no divider, under the status bar', () => {
    const { container } = render(
      <MaterialTopAppBar testID="bar" onHeightChange={vi.fn()}>
        <span>Title</span>
      </MaterialTopAppBar>,
    );
    expect(bandStyle(container)).toMatchObject({ backgroundColor: '#0F0B16', paddingTop: 24 });
    expect(bandStyle(container)).not.toHaveProperty('borderBottomWidth');
    expect(container.querySelector('[data-appbar]')?.getAttribute('data-elevated')).toBe('false');
  });

  it('reports the measured band height and renders rows below the bar', () => {
    const onHeightChange = vi.fn();
    const { container } = render(
      <MaterialTopAppBar testID="bar" onHeightChange={onHeightChange} below={<span data-below="true" />}>
        <span>Title</span>
      </MaterialTopAppBar>,
    );
    fireEvent.click(container.querySelector('[data-testid="bar"]')!);
    expect(onHeightChange).toHaveBeenCalledWith(112);
    expect(container.querySelector('[data-appbar] [data-below]')).toBeNull();
    expect(container.querySelector('[data-below]')).not.toBeNull();
  });
});
