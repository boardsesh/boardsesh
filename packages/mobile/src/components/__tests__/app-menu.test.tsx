// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import {
  paletteRowCount,
  androidAnchorIcon,
  anchorGlyphForIcon,
  isMenuActionSelectable,
  resolveMenuAction,
  resolveMenuActions,
} from '../AppMenu.logic';
import type { AppMenuAction } from '../AppMenu.types';

// AppMenu's per-platform rendering is native (@expo/ui SwiftUI `Menu` / Compose
// `DropdownMenu`) and can't mount under vitest. Two complementary suites:
//   1. the pure resolver every impl shares (icon / check / destructive / index order);
//   2. the interaction contract, exercised through the faithful test stub.

describe('AppMenu.logic — resolveMenuAction', () => {
  it('marks the selected row with a checkmark (the active marker replaces its scope glyph) and a check on Android', () => {
    const resolved = resolveMenuAction({ label: 'My crew', selected: true, systemIcon: 'person.2.fill' });
    expect(resolved.iosSystemImage).toBe('checkmark');
    expect(resolved.showCheck).toBe(true);
  });

  it("keeps an unselected row's own systemIcon on iOS and shows no check", () => {
    const resolved = resolveMenuAction({ label: 'Everyone', systemIcon: 'globe' });
    expect(resolved.iosSystemImage).toBe('globe');
    expect(resolved.showCheck).toBe(false);
  });

  it('leaves the iOS symbol undefined when an unselected row has no systemIcon', () => {
    expect(resolveMenuAction({ label: 'Find a gym' }).iosSystemImage).toBeUndefined();
  });

  it('treats an explicit selected: false the same as unselected (no check, keeps its icon)', () => {
    const resolved = resolveMenuAction({ label: 'Everyone', selected: false, systemIcon: 'globe' });
    expect(resolved.showCheck).toBe(false);
    expect(resolved.iosSystemImage).toBe('globe');
  });

  it('flags destructive rows and leaves normal rows unmarked', () => {
    expect(resolveMenuAction({ label: 'Delete', destructive: true }).isDestructive).toBe(true);
    expect(resolveMenuAction({ label: 'Keep' }).isDestructive).toBe(false);
  });

  it('flags disabled rows and leaves the rest selectable', () => {
    expect(resolveMenuAction({ label: 'Save', disabled: true }).isDisabled).toBe(true);
    expect(resolveMenuAction({ label: 'Save', disabled: false }).isDisabled).toBe(false);
    expect(resolveMenuAction({ label: 'Save' }).isDisabled).toBe(false);
  });

  it('keeps a disabled row otherwise intact — it still shows its label, check and icon', () => {
    const resolved = resolveMenuAction({ label: 'Save', disabled: true, selected: true, systemIcon: 'tray' });
    expect(resolved.label).toBe('Save');
    expect(resolved.showCheck).toBe(true);
    expect(resolved.iosSystemImage).toBe('checkmark');
  });
});

describe('AppMenu.logic — resolveMenuActions', () => {
  it('preserves order and length so the tapped index maps back to the action', () => {
    const actions: AppMenuAction[] = [
      { label: 'My crew', selected: true, systemIcon: 'person.2.fill' },
      { label: 'Everyone' },
      { label: 'Find a gym', systemIcon: 'mappin.and.ellipse' },
    ];
    const resolved = resolveMenuActions(actions);
    expect(resolved.map((action) => action.label)).toEqual(['My crew', 'Everyone', 'Find a gym']);
    expect(resolved.map((action) => action.showCheck)).toEqual([true, false, false]);
    expect(resolved[2].iosSystemImage).toBe('mappin.and.ellipse');
  });

  it('keeps a disabled row in its slot so the indices after it do not shift', () => {
    const actions: AppMenuAction[] = [
      { label: 'Undo' },
      { label: 'Save', disabled: true },
      { label: 'Delete', destructive: true },
    ];
    const resolved = resolveMenuActions(actions);
    expect(resolved.map((action) => action.label)).toEqual(['Undo', 'Save', 'Delete']);
    expect(resolved.map((action) => action.isDisabled)).toEqual([false, true, false]);
    // The row after the disabled one still answers to its own index.
    expect(resolved[2].isDestructive).toBe(true);
  });
});

describe('AppMenu.logic — dividers', () => {
  it('opens a group with a divider above the row that asks for one', () => {
    const resolved = resolveMenuActions([{ label: 'Queue' }, { label: 'Playlist', dividerBefore: true }]);
    expect(resolved.map((action) => action.dividerBefore)).toEqual([false, true]);
  });

  it('never draws one above the first row, where there is no group to close', () => {
    expect(resolveMenuActions([{ label: 'Queue', dividerBefore: true }])[0]?.dividerBefore).toBe(false);
  });

  it('adds no row: a divider takes no index', () => {
    const actions: AppMenuAction[] = [{ label: 'A' }, { label: 'B', dividerBefore: true }, { label: 'C' }];
    expect(resolveMenuActions(actions)).toHaveLength(actions.length);
  });
});

describe('AppMenu.logic — isMenuActionSelectable', () => {
  const RESOLVED = resolveMenuActions([{ label: 'Undo' }, { label: 'Save', disabled: true }]);

  it('blocks a disabled row and allows the rest', () => {
    expect(isMenuActionSelectable(RESOLVED, 0)).toBe(true);
    expect(isMenuActionSelectable(RESOLVED, 1)).toBe(false);
  });

  it('blocks an index past the end rather than throwing', () => {
    expect(isMenuActionSelectable(RESOLVED, 2)).toBe(false);
  });

  it('is the guard each impl runs before calling onSelectIndex', () => {
    const onSelectIndex = vi.fn();
    // What every platform's row handler does: guard, then report the tapped index.
    [0, 1].forEach((index) => {
      if (!isMenuActionSelectable(RESOLVED, index)) {
        return;
      }
      onSelectIndex(index);
    });
    expect(onSelectIndex).toHaveBeenCalledTimes(1);
    expect(onSelectIndex).toHaveBeenCalledWith(0);
  });
});

describe('AppMenu.logic — anchorGlyphForIcon', () => {
  it('maps the overflow family to its matching text glyph', () => {
    expect(anchorGlyphForIcon('more')).toBe('⋯');
    expect(anchorGlyphForIcon('more.vertical')).toBe('⋮');
  });

  it('falls back to the horizontal ellipsis for an icon with no text stand-in', () => {
    expect(anchorGlyphForIcon('settings')).toBe('⋯');
  });

  it('draws a + for the plus anchor', () => {
    expect(anchorGlyphForIcon('plus')).toBe('+');
  });
});

describe('AppMenu.logic — androidAnchorIcon', () => {
  it.each([
    { iconName: 'more', expected: 'more_vert' },
    { iconName: 'more.actions', expected: 'more_vert' },
    { iconName: 'more.vertical', expected: 'more_vert' },
    { iconName: 'plus', expected: 'add' },
    { iconName: 'share', expected: 'share' },
    { iconName: 'settings', expected: null },
  ] as const)('$iconName → $expected', ({ iconName, expected }) => {
    expect(androidAnchorIcon(iconName)).toBe(expected);
  });
});

// Map the stub's RN primitives onto DOM nodes so it renders under jsdom.
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
  Pressable: ({
    children,
    onPress,
    accessibilityRole,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityRole?: string;
    accessibilityLabel?: string;
  }) =>
    createElement(
      'button',
      { onClick: onPress, 'data-role': accessibilityRole, 'aria-label': accessibilityLabel },
      children,
    ),
}));

// Resolves to test/app-menu-stub.tsx via the vite alias — the same double every indirect
// screen test renders, so this guards its anchor + per-action wiring (label, button role,
// index → onSelectIndex) without a native env.
import { AppMenu } from '../AppMenu';

const ACTIONS: AppMenuAction[] = [
  { label: 'My crew', selected: true, systemIcon: 'person.2.fill' },
  { label: 'Everyone' },
  { label: 'Find a gym', systemIcon: 'mappin.and.ellipse' },
];

describe('AppMenu stub — interaction contract', () => {
  it('renders a labelled anchor button plus one button per action', () => {
    const { container, getByLabelText } = render(
      createElement(AppMenu, {
        label: 'My crew',
        actions: ACTIONS,
        onSelectIndex: () => {},
        accessibilityLabel: 'Scope: My crew',
      }),
    );
    // The anchor carries the explicit accessibility label.
    expect(getByLabelText('Scope: My crew')).toBeTruthy();
    // Anchor + one button per action.
    expect(container.querySelectorAll('button[data-role="button"]').length).toBe(ACTIONS.length + 1);
  });

  it('fires onSelectIndex with the tapped action index', () => {
    const onSelectIndex = vi.fn();
    const { getByText } = render(createElement(AppMenu, { label: 'My crew', actions: ACTIONS, onSelectIndex }));
    fireEvent.click(getByText('Everyone'));
    expect(onSelectIndex).toHaveBeenCalledWith(1);
    fireEvent.click(getByText('Find a gym'));
    expect(onSelectIndex).toHaveBeenCalledWith(2);
  });

  it('draws a divider between groups and still reports each row by its own index', () => {
    const onSelectIndex = vi.fn();
    const { container, getByText } = render(
      createElement(AppMenu, {
        label: 'My crew',
        actions: [
          { label: 'Queue', dividerBefore: true },
          { label: 'Playlist', dividerBefore: true },
          { label: 'Share' },
        ],
        onSelectIndex,
      }),
    );
    expect(container.querySelectorAll('hr')).toHaveLength(1);
    expect(container.querySelector('hr')?.nextElementSibling?.textContent).toBe('Playlist');
    fireEvent.click(getByText('Share'));
    expect(onSelectIndex).toHaveBeenCalledWith(2);
  });

  it('takes an icon anchor with no label, naming it by its required accessibilityLabel', () => {
    const { container, getByLabelText } = render(
      createElement(AppMenu, {
        iconName: 'more',
        actions: ACTIONS,
        onSelectIndex: () => {},
        accessibilityLabel: 'More actions',
      }),
    );
    const anchor = getByLabelText('More actions');
    // A glyph anchor has no visible text, so the a11y label is its only name.
    expect(anchor.textContent).toBe('');
    // The rows are unaffected by which anchor the menu wears.
    expect(container.querySelectorAll('button[data-role="button"]').length).toBe(ACTIONS.length + 1);
  });
});

describe('AppMenu.logic — paletteRowCount', () => {
  const row = (palette?: true): AppMenuAction => ({ label: 'x', palette });
  it('counts the leading run, capped at 3', () => {
    expect(paletteRowCount([row(true), row(true), row(true), row(true)])).toBe(3);
    expect(paletteRowCount([row(true), row(true), row()])).toBe(2);
  });
  it('is 0 for a lone row, a run not at the top, or no palette rows', () => {
    expect(paletteRowCount([row(true), row()])).toBe(0);
    expect(paletteRowCount([row(), row(true), row(true)])).toBe(0);
    expect(paletteRowCount([row(), row()])).toBe(0);
  });
});
