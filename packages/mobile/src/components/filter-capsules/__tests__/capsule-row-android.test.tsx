// @vitest-environment jsdom
// Descriptor → Compose chip mapping for the Android capsule row. The Compose
// tree can't mount under Vitest, so each primitive renders as a tagged DOM node:
// enough to tell a chip from a menu item and to drive the controlled menus.
import { fireEvent, render, within } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Capsule } from '../CapsuleRow.types';

type ChildrenProps = { children?: ReactNode };

vi.mock('@expo/ui', () => ({
  Host: ({ children }: ChildrenProps) => createElement('div', { 'data-host': true }, children),
}));
vi.mock('@expo/ui/jetpack-compose', () => {
  const slot = (name: string) => (props: ChildrenProps) =>
    createElement('div', { [`data-${name}`]: true }, props.children);
  const FilterChip = Object.assign(
    ({
      children,
      selected,
      onClick,
      colors,
      border,
      modifiers,
    }: ChildrenProps & {
      selected: boolean;
      onClick?: () => void;
      colors?: Record<string, string>;
      border?: { width: number; color: string };
      modifiers?: unknown;
    }) =>
      createElement(
        'button',
        {
          'data-chip': true,
          'data-selected': String(selected),
          'data-container': colors?.selectedContainerColor,
          'data-label-color': colors?.selectedLabelColor,
          'data-idle-label-color': colors?.labelColor,
          'data-idle-icon-color': colors?.iconColor,
          'data-border': border ? `${border.width}:${border.color}` : undefined,
          'data-modifiers': JSON.stringify(modifiers),
          onClick,
        },
        children,
      ),
    { LeadingIcon: slot('leading-icon'), Label: slot('chip-label'), TrailingIcon: slot('trailing-icon') },
  );
  const DropdownMenu = Object.assign(
    ({ children, expanded }: ChildrenProps & { expanded?: boolean }) =>
      createElement('div', { 'data-menu': true, 'data-expanded': String(Boolean(expanded)) }, children),
    { Trigger: slot('trigger'), Items: slot('items') },
  );
  const DropdownMenuItem = Object.assign(
    ({ children, onClick }: ChildrenProps & { onClick?: () => void }) =>
      createElement('button', { 'data-menu-item': true, onClick }, children),
    { LeadingIcon: slot('item-icon'), Text: slot('item-text') },
  );
  return {
    FilterChip,
    DropdownMenu,
    DropdownMenuItem,
    Row: ({ children, modifiers }: ChildrenProps & { modifiers?: unknown }) =>
      createElement('div', { 'data-row': true, 'data-row-modifiers': JSON.stringify(modifiers) }, children),
    Text: ({ children, color }: ChildrenProps & { color?: string }) =>
      createElement('span', { 'data-text-color': color }, children),
    Icon: ({ source, tint }: { source?: unknown; tint?: string }) =>
      createElement('i', { 'data-icon': String(source), 'data-tint': tint }),
    Badge: ({
      children,
      containerColor,
      contentColor,
    }: ChildrenProps & { containerColor?: string; contentColor?: string }) =>
      createElement(
        'span',
        { 'data-badge': true, 'data-background': containerColor, 'data-color': contentColor },
        children,
      ),
    HorizontalDivider: () => createElement('hr'),
    Spacer: () => createElement('span', { 'data-spacer': true }),
  };
});
vi.mock('@expo/ui/jetpack-compose/modifiers', () => ({
  fillMaxWidth: () => ({}),
  horizontalScroll: () => ({}),
  padding: (start: number, top: number, end: number, bottom: number) => ({
    modifier: 'padding',
    arg: [start, top, end, bottom],
  }),
  semantics: (arg: unknown) => ({ modifier: 'semantics', arg }),
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: <T,>(styles: T): T => styles },
  Platform: { OS: 'android', select: (options: { android?: unknown }) => options.android },
  PlatformColor: (name: string) => name,
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    brandColors: { primary: '#A78BFA', primaryFill: '#7C3AED', onPrimary: '#FFFFFF', error: '#F87171' },
    m3: { outline: '#8A8A8A', onSurfaceVariant: '#B0B0B0' },
    // ComposeHost maps these onto the Compose surface roles.
    m3SurfaceContainers: { lowest: '#121212', low: '#161616', base: '#1A1A1A', high: '#262626', highest: '#2E2E2E' },
    systemColors: { label: '#EEEEEE' },
    colorScheme: 'dark',
  }),
}));
vi.mock('../capsule-icons.android', () => ({
  CAPSULE_ICON_SOURCE: { filters: 'tune', recent: 'history' },
  CHECK_ICON_SOURCE: 'check',
}));

const { CapsuleRow } = await import('../CapsuleRow.android');

function chips(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('[data-chip]')];
}

function chipLabel(chip: Element) {
  return chip.querySelector('[data-chip-label]')?.textContent;
}

describe('CapsuleRow.android', () => {
  it.each([0, 1, 2, 12, 123])('uses a compact icon/count label with full TalkBack wording (%s filters)', (count) => {
    const onPress = vi.fn();
    const label = count ? `Filters · ${count}` : 'Filters';
    const { container } = render(
      createElement(CapsuleRow, {
        capsules: [
          { kind: 'sheet', key: 'filters', label, count, icon: 'filters', presentation: 'iconBadge', onPress },
        ],
      }),
    );
    const [chip] = chips(container);
    expect(chip.querySelector('[data-leading-icon]')).toBeNull();
    expect(chip.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('tune');
    expect(JSON.parse(chip.getAttribute('data-modifiers') ?? '[]')).toEqual([
      { modifier: 'semantics', arg: { contentDescription: label } },
    ]);
    const badge = chip.querySelector('[data-badge]');
    if (count === 0) {
      expect(badge).toBeNull();
    } else {
      expect(badge?.textContent).toBe(count > 99 ? '99+' : String(count));
      expect(badge?.getAttribute('data-background')).toBe('#FFFFFF');
      expect(badge?.getAttribute('data-color')).toBe('#7C3AED');
    }
    // The icon sits in the Label slot, out of `iconColor`'s reach, so it is
    // tinted directly: brand tint while idle, on-fill once a filter is set.
    expect(chip.querySelector('[data-icon]')?.getAttribute('data-tint')).toBe(count ? '#FFFFFF' : '#A78BFA');
    expect(chip.textContent).not.toContain('Filters');
    fireEvent.click(chip);
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('speaks a labelled chip by its own label and leaves an unlabelled one to its text', () => {
    const { container } = render(
      createElement(CapsuleRow, {
        capsules: [
          { kind: 'sheet', key: 'angle', label: '40°', accessibilityLabel: 'Board angle, 40°', onPress: vi.fn() },
          { kind: 'sheet', key: 'setter', label: 'Setter', onPress: vi.fn() },
        ],
      }),
    );
    const [angle, setter] = chips(container);
    expect(chipLabel(angle)).toBe('40°');
    expect(JSON.parse(angle.getAttribute('data-modifiers') ?? '[]')).toEqual([
      { modifier: 'semantics', arg: { contentDescription: 'Board angle, 40°' } },
    ]);
    expect(setter.getAttribute('data-modifiers')).toBeNull();
  });

  it('maps every kind to a FilterChip in order, filled with primaryFill + onPrimary when active', () => {
    const capsules: Capsule[] = [
      { kind: 'sheet', key: 'angle', label: '40°', onPress: vi.fn() },
      { kind: 'sheet', key: 'filters', label: 'Filters · 1', count: 1, icon: 'filters', onPress: vi.fn() },
      { kind: 'rail', key: 'grade', label: 'V4', active: true, expanded: true, onPress: vi.fn() },
      { kind: 'menu', key: 'sort', label: 'Sort', active: false, options: [], selected: undefined, onSelect: vi.fn() },
      { kind: 'toggle', key: 'beta', label: 'Beta', active: false, onPress: vi.fn() },
      { kind: 'toggleMenu', key: 'tall', label: 'Tall', active: true, onPress: vi.fn(), actions: [] },
    ];
    const { container } = render(createElement(CapsuleRow, { capsules }));
    expect(container.querySelectorAll('[data-host]')).toHaveLength(1);
    const row = chips(container);
    expect(row.map(chipLabel)).toEqual(['40°', 'Filters · 1', 'V4', 'Sort', 'Beta', 'Tall']);
    expect(row.map((chip) => chip.getAttribute('data-selected'))).toEqual([
      'false',
      'true',
      'true',
      'false',
      'false',
      'true',
    ]);
    expect(row[1].getAttribute('data-container')).toBe('#7C3AED');
    expect(row[1].getAttribute('data-label-color')).toBe('#FFFFFF');
    // Idle chips name their own label, icon and border so none of them falls back
    // to the wallpaper palette (#6919); a selected chip clears it explicitly so a
    // chip toggled on loses its outline.
    expect(row[0].getAttribute('data-idle-label-color')).toBe('#B0B0B0');
    expect(row[0].getAttribute('data-idle-icon-color')).toBe('#A78BFA');
    expect(row.map((chip) => chip.getAttribute('data-border'))).toEqual([
      '1:#8A8A8A',
      '0:transparent',
      '0:transparent',
      '1:#8A8A8A',
      '1:#8A8A8A',
      '0:transparent',
    ]);
    // Only the Filters opener carries an icon; the rail has no chevron on Android.
    expect(row.map((chip) => chip.querySelector('[data-icon]')?.getAttribute('data-icon') ?? null)).toEqual([
      null,
      'tune',
      null,
      null,
      null,
      null,
    ]);
    // Only the menu capsule anchors a dropdown.
    expect(container.querySelectorAll('[data-menu]')).toHaveLength(1);
  });

  it('runs onPress on tap for sheet, rail, toggle and toggleMenu (no long-press menu)', () => {
    const handlers = { sheet: vi.fn(), rail: vi.fn(), toggle: vi.fn(), toggleMenu: vi.fn(), lock: vi.fn() };
    const { container } = render(
      createElement(CapsuleRow, {
        capsules: [
          { kind: 'sheet', key: 'filters', label: 'Filters', onPress: handlers.sheet },
          { kind: 'rail', key: 'grade', label: 'Grade', active: false, expanded: false, onPress: handlers.rail },
          { kind: 'toggle', key: 'beta', label: 'Beta', active: false, onPress: handlers.toggle },
          {
            kind: 'toggleMenu',
            key: 'tall',
            label: 'Tall',
            active: false,
            onPress: handlers.toggleMenu,
            actions: [{ key: 'lock', label: 'Lock', onPress: handlers.lock }],
          },
        ],
      }),
    );
    for (const chip of chips(container)) {
      fireEvent.click(chip);
    }
    expect(handlers.sheet).toHaveBeenCalledTimes(1);
    expect(handlers.rail).toHaveBeenCalledTimes(1);
    expect(handlers.toggle).toHaveBeenCalledTimes(1);
    expect(handlers.toggleMenu).toHaveBeenCalledTimes(1);
    // The toggleMenu's actions are unreachable on Android.
    expect(container.textContent).not.toContain('Lock');
    expect(handlers.lock).not.toHaveBeenCalled();
  });

  it('opens a menu chip, checks the selected option, commits and closes', () => {
    const onSelect = vi.fn();
    const onClear = vi.fn();
    const { container } = render(
      createElement(CapsuleRow, {
        capsules: [
          {
            kind: 'menu',
            key: 'recent',
            label: 'Recent',
            active: false,
            icon: 'recent',
            optionStyle: 'commands',
            options: [
              { value: 'a', label: 'Crimpy' },
              { value: 'b', label: 'Slopers' },
            ],
            selected: 'a',
            onSelect,
            actions: [{ key: 'clear', label: 'Clear recent searches', destructive: true, onPress: onClear }],
          },
        ],
      }),
    );
    const menu = () => container.querySelector('[data-menu]') as HTMLElement;
    const [chip] = chips(container);
    expect(chip.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('history');
    expect(menu().getAttribute('data-expanded')).toBe('false');
    fireEvent.click(chip);
    expect(menu().getAttribute('data-expanded')).toBe('true');

    const items = [...menu().querySelectorAll<HTMLElement>('[data-menu-item]')];
    expect(items.map((item) => item.textContent)).toEqual(['Crimpy', 'Slopers', 'Clear recent searches']);
    expect(items.map((item) => item.querySelector('[data-icon]')?.getAttribute('data-icon') ?? null)).toEqual([
      'check',
      null,
      null,
    ]);
    // A divider sits between the options and the actions.
    expect(within(menu()).getByText('Slopers').closest('[data-menu-item]')?.nextElementSibling?.tagName).toBe('HR');
    // The destructive action is red; options keep the scheme's label colour.
    expect(items[2].querySelector('[data-text-color]')?.getAttribute('data-text-color')).toBe('#F87171');
    expect(items[0].querySelector('[data-text-color]')?.getAttribute('data-text-color')).toBe('#EEEEEE');

    fireEvent.click(items[1]);
    expect(onSelect).toHaveBeenCalledWith('b');
    expect(menu().getAttribute('data-expanded')).toBe('false');

    fireEvent.click(chip);
    fireEvent.click([...menu().querySelectorAll<HTMLElement>('[data-menu-item]')][2]);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(menu().getAttribute('data-expanded')).toBe('false');
  });

  it('draws no divider for a menu without actions', () => {
    const { container } = render(
      createElement(CapsuleRow, {
        capsules: [
          {
            kind: 'menu',
            key: 'progress',
            label: 'Unsent',
            active: true,
            options: [
              { value: 'all', label: 'All' },
              { value: 'unsent', label: 'Unsent' },
            ],
            selected: 'unsent',
            onSelect: vi.fn(),
          },
        ],
      }),
    );
    expect(container.querySelector('hr')).toBeNull();
    expect(chips(container)[0].getAttribute('data-selected')).toBe('true');
  });

  describe('dense', () => {
    const rowPadding = (container: HTMLElement) =>
      (JSON.parse(container.querySelector('[data-row]')?.getAttribute('data-row-modifiers') ?? '[]') as unknown[]).find(
        (modifier) => (modifier as { modifier?: string }).modifier === 'padding',
      );
    const capsules: Capsule[] = [{ kind: 'sheet', key: 'filters', label: 'Filters', onPress: () => {} }];

    it('keeps the 8dp vertical padding by default (the Logbook row)', () => {
      const { container } = render(createElement(CapsuleRow, { capsules }));
      expect(rowPadding(container)).toEqual({ modifier: 'padding', arg: [16, 8, 16, 8] });
    });

    it("drops the vertical padding so the chips' 48dp targets are the row's height", () => {
      const { container } = render(createElement(CapsuleRow, { capsules, dense: true }));
      expect(rowPadding(container)).toEqual({ modifier: 'padding', arg: [16, 0, 16, 0] });
    });
  });

  it('checks every value of a menu with several in force (Codex on #8995)', () => {
    const { container } = render(
      createElement(CapsuleRow, {
        capsules: [
          {
            kind: 'menu',
            key: 'more',
            label: 'More',
            active: true,
            optionStyle: 'commands',
            options: [
              { value: 'a', label: 'Decoy' },
              { value: 'b', label: 'Soill' },
              { value: 'c', label: 'Aurora' },
            ],
            selected: undefined,
            selectedValues: ['a', 'b'],
            onSelect: vi.fn(),
          },
        ],
      }),
    );
    fireEvent.click(chips(container)[0]);
    const items = [...container.querySelectorAll<HTMLElement>('[data-menu-item]')];
    const checks = items.map((item) => item.querySelector('[data-icon]')?.getAttribute('data-icon') ?? null);
    expect(checks).toEqual(['check', 'check', null]);
  });
});
