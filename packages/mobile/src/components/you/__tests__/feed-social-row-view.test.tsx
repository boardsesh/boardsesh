// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').at(-1) }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string }) =>
    createElement('button', { 'aria-label': accessibilityLabel }, children),
}));

import { FeedSocialRowView } from '../FeedSocialRowView';

const words = (count: number, commentCount: number, isLabelled?: boolean) => {
  render(
    <FeedSocialRowView
      voted={false}
      count={count}
      commentCount={commentCount}
      isLabelled={isLabelled}
      onVote={vi.fn()}
      onOpenComments={vi.fn()}
    />,
  );
  return screen.getAllByRole('button').map(({ textContent }) => textContent);
};
afterEach(cleanup);

it('is numbers alone, and nothing for none', () => {
  expect(words(9, 0)).toEqual(['9', '']);
});

it('says what each button is on a card with the room, with no zero', () => {
  expect(words(9, 0, true)).toEqual(['like · 9', 'commentsTitle']);
});
