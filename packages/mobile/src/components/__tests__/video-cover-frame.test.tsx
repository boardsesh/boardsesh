// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

type Container = { children?: ReactNode };
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children, style }: Container & { style: { backgroundColor?: string }[] }) => (
    <div data-testid="frame" data-ground={style[0].backgroundColor}>
      {children}
    </div>
  ),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47 }) }));
vi.mock('../../providers/theme-provider', () => ({
  AlwaysDark: ({ children }: Container) => <>{children}</>,
}));
vi.mock('../ReadableColumn', () => ({ ReadableColumn: ({ children }: Container) => <>{children}</> }));
vi.mock('../SheetTopBar', () => ({
  SheetTopBar: ({ title, leading }: { title: string; leading: { onPress: () => void } }) => (
    <button onClick={leading.onPress}>{title}</button>
  ),
}));

import { storyColors } from '../story-player/story-palette';
import { VideoCoverFrame } from '../VideoCoverFrame';

afterEach(cleanup);

it('has its ground, its title and a way out before the screen itself is loaded', () => {
  const onClose = vi.fn();
  render(<VideoCoverFrame title="Videos" onClose={onClose} />);
  expect(screen.getByTestId('frame').dataset.ground).toBe(storyColors.ground);
  fireEvent.click(screen.getByText('Videos'));
  expect(onClose).toHaveBeenCalledOnce();
});
