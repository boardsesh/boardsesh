// @vitest-environment jsdom
// The Start here rows as drawn: real en-US words, what trails each, and the tap.
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import boards from '@boardsesh/i18n/locales/en-US/boards.json';

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], boards) as string,
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 4: 16 } }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: Children) => createElement('div', null, children),
  insetGroupedRowStyles: {},
}));
vi.mock('../../ShelfHeader', () => ({
  ShelfSection: ({ title, children }: Children & { title: string }) =>
    createElement('section', null, createElement('h2', null, title), children),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    accessibilityRole,
  }: Children & { onPress: () => void; accessibilityRole: string }) =>
    createElement('button', { type: 'button', onClick: onPress, 'data-role': accessibilityRole }, children),
}));

import type { GymPageActions } from '../GymPageSections';
import { GymStartHereSection } from '../GymStaffSections';

afterEach(cleanup);

describe('GymStartHereSection', () => {
  it('walks staff from the boards to the TV, with the website steps marked as links', () => {
    const onStartRow = vi.fn();
    const actions = { onStartRow } as unknown as GymPageActions;
    render(<GymStartHereSection rows={['boards', 'hours', 'picks', 'poster', 'tv']} actions={actions} />);
    const steps = screen.getAllByRole('button');
    expect(steps.map((step) => [step.textContent, step.getAttribute('data-role')])).toEqual([
      ['Check the boards', 'button'],
      ['Add opening hours', 'button'],
      ['Pick lists for new climbers', 'button'],
      ['Print your poster', 'link'],
      ['Put the wall on a TV', 'link'],
    ]);
    fireEvent.click(steps[2]);
    fireEvent.click(steps[3]);
    expect(onStartRow.mock.calls).toEqual([['picks'], ['poster']]);
  });
});
