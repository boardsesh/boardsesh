// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({ phone: { fontScale: 1 } }));
type Styled = { children?: ReactNode; style?: unknown };
const flat = (style: unknown) => JSON.stringify(Object.assign({}, ...[style].flat().filter(Boolean)));

vi.mock('react-native', () => ({
  View: ({ children, style }: Styled) => createElement('div', { 'data-style': flat(style) }, children),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => phone,
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
}));
vi.mock('../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children) }));
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('../PressableSurface', () => ({
  PressableSurface: ({ children, style, accessibilityLabel }: Styled & { accessibilityLabel?: string }) =>
    createElement('button', { 'aria-label': accessibilityLabel, 'data-style': flat(style) }, children),
}));
vi.mock('../SectionDisclosureChevron', () => ({
  SectionDisclosureChevron: () => createElement('i', { 'data-testid': 'chevron' }),
}));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'material' as const,
    systemColors: {},
    m3: {},
    sectionCaption: { uppercase: false, opacity: 1, letterSpacing: 0 },
  }),
}));

import { SectionHeader } from '../SectionHeader';

const show = (fontScale: number) => {
  phone.fontScale = fontScale;
  const { container } = render(
    createElement(SectionHeader, {
      title: 'Beta videos',
      actionLabel: 'See all',
      onActionPress: vi.fn(),
      disclosure: { expanded: true, onToggle: vi.fn() },
    }),
  );
  const styleOf = (element: Element | null) => JSON.parse(element?.getAttribute('data-style') ?? '{}');
  return {
    header: styleOf(container.firstElementChild),
    title: styleOf(screen.getByLabelText('Beta videos')),
    action: styleOf(screen.getByLabelText('See all')),
  };
};

afterEach(cleanup);

describe('SectionHeader at large text', () => {
  it('shares one row at the default size', () => {
    const { header, title, action } = show(1);
    expect(header.flexDirection).toBe('row');
    expect(title.flex).toBe(1);
    expect(action.alignSelf).toBeUndefined();
  });

  it('gives the title its own row and puts the action below, trailing', () => {
    const { header, title, action } = show(2.6);
    expect(header.flexDirection).toBeUndefined();
    expect(title.flex).toBeUndefined();
    expect(action.alignSelf).toBe('flex-end');
    expect(screen.getByLabelText('Beta videos').contains(screen.getByTestId('chevron'))).toBe(true);
  });
});
