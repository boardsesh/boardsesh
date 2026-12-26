// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Theme } from '../../../../src/providers/theme-provider';

const theme = vi.hoisted(() => ({ current: null as Theme | null }));

vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../../test/flatten-style');
  return {
    Platform: { OS: 'android' },
    StyleSheet: { create: (styles: unknown) => styles },
    View: ({ style, testID, children }: { style?: unknown; testID?: string; children?: ReactNode }) =>
      createElement('div', { 'data-testid': testID, 'data-bg': flattenStyle(style).backgroundColor }, children),
  };
});
vi.mock('../../../../src/providers/theme-provider', () => ({ useTheme: () => theme.current }));
vi.mock('../../../../src/hooks/use-has-been-focused', () => ({ useHasBeenFocused: () => true }));
vi.mock('../../../../src/components/session-screen/SessionScreen', () => ({ SessionScreen: () => null }));

import { makeThemeMock } from '../../../../src/test/theme-mock';
import RecordIndex from '../index';

describe('Record tab background', () => {
  // The Material app bar rests on `systemColors.background`; the card colour here
  // put a white body under a grey bar.
  it.each(['light', 'dark'] as const)('is the page ground, not the card colour, on Material %s', (colorScheme) => {
    const material = makeThemeMock({ variant: 'material', colorScheme });
    theme.current = material;
    const background = render(<RecordIndex />)
      .getByTestId('record-screen')
      .getAttribute('data-bg');
    expect(background).toBe(material.systemColors.background);
    expect(background).not.toBe(material.systemColors.secondaryBackground);
  });
});
