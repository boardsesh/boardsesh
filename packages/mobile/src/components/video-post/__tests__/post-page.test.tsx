// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => ({
  ...(await import('./fake-native')).reactNative,
  ScrollView: ({ children }: { children?: ReactNode }) => <div data-testid="scroll">{children}</div>,
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children, testID }: { children?: ReactNode; testID?: string }) => <p data-testid={testID}>{children}</p>,
}));
vi.mock('../use-page-top', () => ({ usePageTop: () => 0 }));

import { PostPage } from '../PostPage';
import { native, resetNative } from './fake-native';

afterEach(() => {
  cleanup();
  resetNative();
});

it.each([
  [1, false],
  [1.2, true],
])('scrolls the words under the bar with the page from large text, at %f', (fontScale, isScrolled) => {
  native.fontScale = fontScale;
  render(
    <PostPage bar={{ title: 'Climb' }} about={['V6 · 40°']}>
      <span>card</span>
    </PostPage>,
  );
  expect(screen.getByTestId('scroll').contains(screen.getByTestId('post-about'))).toBe(isScrolled);
});
