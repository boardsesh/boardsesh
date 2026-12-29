// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const platform = vi.hoisted(() => ({ os: 'ios' }));
const gestureRoot = vi.hoisted(() => ({ style: undefined as unknown }));

type HostProps = { children?: ReactNode; style?: unknown };

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return platform.os;
    },
    select: (options: Record<string, unknown>) => options[platform.os] ?? options.default,
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children, style }: HostProps) => {
    gestureRoot.style = style;
    return createElement('div', { 'data-testid': 'gesture-root' }, children);
  },
}));
vi.mock('../../sheet-presentation', () => ({
  BottomSheetModal: ({ children }: HostProps) => createElement('div', { 'data-testid': 'sheet' }, children),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ sheet: { handleStyle: {} }, sheetSurface: '#202020' }),
}));
vi.mock('../../../hooks/use-effective-surface-mode', () => ({ useEffectiveSurfaceMode: () => 'material' }));
vi.mock('../../use-ios-sheet-background-style', () => ({ useIosSheetBackgroundStyle: () => undefined }));

import { BoardSheetView } from '../BoardSheetView';

const renderSheet = () =>
  render(
    <BoardSheetView onChange={() => {}} onFullyDismissed={() => {}}>
      <div data-testid="history" />
    </BoardSheetView>,
  );

describe('BoardSheetView gesture root', () => {
  beforeEach(() => {
    gestureRoot.style = undefined;
  });

  it('puts the Android content in its own gesture root, inside the sheet window', () => {
    platform.os = 'android';
    const { getByTestId } = renderSheet();
    const root = getByTestId('gesture-root');
    expect(getByTestId('sheet').contains(root)).toBe(true);
    expect(root.contains(getByTestId('history'))).toBe(true);
    // The history list needs a bounded height to scroll.
    expect(gestureRoot.style).toEqual({ flex: 1 });
  });

  it.each(['ios', 'web'])('adds no extra root on %s', (os) => {
    platform.os = os;
    const { getByTestId, queryByTestId } = renderSheet();
    expect(queryByTestId('gesture-root')).toBeNull();
    expect(getByTestId('sheet').contains(getByTestId('history'))).toBe(true);
  });
});
