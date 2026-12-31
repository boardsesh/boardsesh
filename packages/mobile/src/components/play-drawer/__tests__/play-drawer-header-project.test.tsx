// @vitest-environment jsdom
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

// react-native isn't satisfiable under jsdom; stub the surface the header touches.
// See play-drawer-header-copy-name.test.tsx for the same pattern.
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: unknown) => styles,
  },
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  // The header reads fontScale to decide whether the crowd's second grade line
  // fits (#4796); default Dynamic Type here.
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  Pressable: ({
    children,
    onLongPress,
    disabled,
  }: {
    children?: ReactNode;
    onLongPress?: () => void;
    disabled?: boolean;
  }) => createElement('button', { onClick: () => onLongPress?.(), disabled }, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('react-i18next', () => ({
  // Real-enough interpolation so the test can assert the marker carries the
  // STATS angle, not the browsed one, without asserting against the raw key.
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && 'angle' in options ? `${key}:${String(options.angle)}` : key,
  }),
}));
vi.mock('@boardsesh/board-constants/grade-colors', () => ({
  getGradeColor: () => '#abcdef',
  DEFAULT_GRADE_COLOR: '#000000',
}));
vi.mock('../../../lib/format-climb-stats', () => ({
  formatSends: (count: number) => `${count} sends`,
  formatQuality: (value: string) => value,
}));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ systemColors: { secondaryLabel: 'secondaryLabel' } }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, variant }: { children?: ReactNode; variant?: string }) =>
    createElement('span', { 'data-variant': variant }, children),
}));
vi.mock('../../MarqueeText', () => ({
  MarqueeText: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../DrawerHeader', () => ({
  // Render both slots so the trailing grade column (where the marker lives) is
  // in the tree.
  DrawerHeader: ({ center, trailing }: { center?: ReactNode; trailing?: ReactNode }) =>
    createElement('div', null, center, trailing),
}));
vi.mock('../../ClimbAttributeIcons', () => ({ ClimbAttributeIcons: () => createElement('i', null) }));

// The real chip reads the theme provider, which this suite does not stand up.
vi.mock('../../DraftChip', () => ({ DraftChip: () => createElement('i', { 'data-chip': 'draft' }) }));
vi.mock('../../ProjectChip', () => ({
  ProjectChip: ({ grade }: { grade: string }) => createElement('i', { 'data-chip': 'project' }, grade),
}));

import { PlayDrawerHeader } from '../PlayDrawerHeaderView';

const baseProps = {
  name: 'Garage project',
  boardName: 'spray' as const,
  qualityAverage: '0',
  ascensionistCount: 0,
  setterUsername: '',
};

const chip = (container: HTMLElement) => container.querySelector('[data-chip="project"]');

describe('PlayDrawerHeader project chip (#5971)', () => {
  it('shows Project in the grade slot for a published climb with no grade', () => {
    const { container } = render(createElement(PlayDrawerHeader, { ...baseProps, difficulty: '' }));
    expect(chip(container)).not.toBeNull();
  });

  it('includes the attempt grade in the chip before the first send', () => {
    const { container } = render(createElement(PlayDrawerHeader, { ...baseProps, difficulty: 'V6' }));
    expect(chip(container)?.textContent).toBe('V6');
  });

  it('shows the grade alone after the first send', () => {
    const { container } = render(
      createElement(PlayDrawerHeader, { ...baseProps, ascensionistCount: 1, difficulty: 'V4' }),
    );
    expect(chip(container)).toBeNull();
    expect(container.textContent).toContain('V4');
  });

  it('keeps the send count without a Project chip on an ungraded MoonBoard angle (#9447)', () => {
    const { container } = render(
      createElement(PlayDrawerHeader, {
        ...baseProps,
        boardName: 'moonboard',
        angle: 25,
        statsAngle: 25,
        difficulty: '',
        ascensionistCount: 2,
      }),
    );
    expect(container.textContent).toContain('2 sends');
    expect(chip(container)).toBeNull();
  });

  it('leaves a Kilter climb with no stats yet blank, not a project', () => {
    const { container } = render(
      createElement(PlayDrawerHeader, { ...baseProps, boardName: 'kilter', difficulty: '', statsAngle: null }),
    );
    expect(chip(container)).toBeNull();
  });

  it('leaves an ungraded draft to its Draft chip', () => {
    const { container } = render(createElement(PlayDrawerHeader, { ...baseProps, difficulty: '', isDraft: true }));
    expect(chip(container)).toBeNull();
  });
});
