// @vitest-environment jsdom
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { createElement, forwardRef, useImperativeHandle, type ReactNode } from 'react';
const themeVariant = vi.hoisted(() => ({ current: 'liquidGlass' as 'liquidGlass' | 'material' }));

// The header owns the ⋯ menu, and the menu reports a POSITION. The row set
// changes with editor state — Woods drops the route rows, a one-frame route has
// no frame to delete — so a stale index-to-action assumption would quietly fire
// the wrong command. These pin that the header resolves a tap through the rows
// it actually rendered.

type ViewMockProps = { children?: ReactNode; testID?: string };
vi.mock('react-native', () => ({
  View: ({ children, testID }: ViewMockProps) => createElement('div', { 'data-testid': testID }, children),
  TextInput: forwardRef(function TextInputMock(_props: unknown, ref) {
    useImperativeHandle(ref, () => ({ focus: () => undefined }));
    return createElement('input');
  }),
  StyleSheet: {
    create: (styles: Record<string, unknown>) => styles,
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
  },
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ title, style, children }: { title: string; style?: unknown; children: ReactNode }) =>
    createElement('div', { 'data-viewer-title': title, 'data-style': JSON.stringify(style) }, children),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, number | string>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));
vi.mock('../../Text', () => ({
  Text: ({
    children,
    testID,
    maxFontSizeMultiplier,
  }: {
    children?: ReactNode;
    testID?: string;
    maxFontSizeMultiplier?: number;
  }) => createElement('span', { 'data-testid': testID, 'data-max-scale': maxFontSizeMultiplier }, children),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name?: string }) => createElement('span', { 'data-icon': name }) }));
// One button per row, in the order the header handed them over — enough to fire
// a specific POSITION, which is the thing under test.
vi.mock('../../AppMenu', () => ({
  AppMenu: ({
    actions,
    onSelectIndex,
    accessibilityLabel,
    iconAppearance,
    style,
  }: {
    actions: { label: string; disabled?: boolean }[];
    onSelectIndex: (index: number) => void;
    accessibilityLabel?: string;
    iconAppearance?: string;
    style?: unknown;
  }) =>
    createElement(
      'div',
      {
        'data-node': 'overflow',
        'data-label': accessibilityLabel,
        'data-appearance': iconAppearance,
        'data-style': JSON.stringify(Object.assign({}, ...[style].flat(10).filter(Boolean))),
      },
      actions.map((action, index) =>
        createElement('button', {
          key: action.label,
          'data-row': action.label,
          'data-disabled': action.disabled ? 'true' : 'false',
          onClick: () => onSelectIndex(index),
        }),
      ),
    ),
}));
// The trailing Save, drawn as a plain button carrying what the header handed it.
vi.mock('../../SheetTopBar', () => ({
  SheetTopBarLayout: ({ leading, center, trailing }: { leading: ReactNode; center: ReactNode; trailing: ReactNode }) =>
    createElement(
      'div',
      null,
      createElement('div', { 'data-flank': 'leading' }, leading),
      createElement('div', { 'data-node': 'name' }, center),
      createElement('div', { 'data-flank': 'trailing' }, trailing),
    ),
  // The X, drawn as a plain button carrying what the header handed it.
  SheetTopBarLeadingButton: ({
    kind,
    onPress,
    accessibilityLabel,
    accessibilityHint,
  }: {
    kind: string;
    onPress: () => void;
    accessibilityLabel?: string;
    accessibilityHint?: string;
  }) =>
    createElement('button', {
      'data-node': 'close',
      'data-kind': kind,
      'data-label': accessibilityLabel,
      'data-hint': accessibilityHint,
      onClick: onPress,
    }),
  SheetTopBarTrailingButton: ({
    label,
    accessibilityLabel,
    onPress,
    disabled,
    loading,
    prominent,
    icon,
    accessibilityHint,
    kind,
  }: {
    kind?: string;
    label: string;
    accessibilityLabel?: string;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
    prominent?: boolean;
    icon?: string;
    accessibilityHint?: string;
  }) =>
    createElement('button', {
      'data-node': 'next',
      'data-kind': kind,
      'data-label': accessibilityLabel,
      'data-loading': loading ? 'true' : 'false',
      'data-prominent': prominent ? 'true' : 'false',
      'data-icon': icon,
      'data-hint': accessibilityHint,
      disabled: disabled || loading,
      onClick: onPress,
      children: label,
    }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: themeVariant.current,
    textStyles: { body: { fontSize: 17, lineHeight: 22, fontWeight: '400' } },
    systemColors: { label: '#000', secondaryLabel: '#666', fill: '#EEE' },
    brandColors: { error: '#C81E1E', warning: '#B45309' },
  }),
}));
vi.mock('../../chrome/GlassActionToolbar', () => ({
  GlassActionToolbar: ({
    children,
    actionCount,
    actionSize,
  }: {
    children: ReactNode;
    actionCount: number;
    actionSize: number;
  }) => createElement('div', { 'data-group': 'true', 'data-count': actionCount, 'data-size': actionSize }, children),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 } }));

import { CreateDrawerHeader } from '../CreateDrawerHeader';
import type { DraftStatusView } from '../draft-status-view';
import type { SaveButtonState } from '../use-create-climb-screen';

function renderHeader(
  overflow: Partial<Parameters<typeof CreateDrawerHeader>[0]['overflow']> = {},
  {
    saveState = 'ready',
    climbReady = true,
    status = null,
    title = 'Test climb',
  }: { saveState?: SaveButtonState; climbReady?: boolean; status?: DraftStatusView | null; title?: string } = {},
) {
  const onSelectOverflowAction = vi.fn();
  const onNext = vi.fn();
  const onClose = vi.fn();
  const { container } = render(
    createElement(CreateDrawerHeader, {
      title,
      status,
      onClose,
      overflow: { supportsMultiFrame: true, routeMode: false, frameCount: 1, holdListVisible: false, ...overflow },
      onSelectOverflowAction,
      saveState,
      onNext,
      climbReady,
    }),
  );
  // Looked up by scanning rather than a CSS selector: a label may carry
  // interpolated JSON, whose quotes and braces are not selector-safe.
  const row = (label: string) =>
    (Array.from(container.querySelectorAll('[data-row]')).find((node) => node.getAttribute('data-row') === label) ??
      null) as HTMLButtonElement | null;
  const next = container.querySelector('[data-node="next"]') as HTMLButtonElement;
  const close = container.querySelector('[data-node="close"]') as HTMLButtonElement;
  return { container, onSelectOverflowAction, onNext, onClose, row, next, close };
}

describe('CreateDrawerHeader overflow menu', () => {
  beforeEach(() => {
    themeVariant.current = 'liquidGlass';
  });
  it('labels the anchor, which is the only text a glyph trigger has', () => {
    const { container } = renderHeader();
    expect(container.querySelector('[data-node="overflow"]')?.getAttribute('data-label')).toBe(
      'mobile.create.routeMenu.open',
    );
  });

  it('fires Make it a route from a boulder', () => {
    const { onSelectOverflowAction, row } = renderHeader();
    row('mobile.create.routeMenu.makeRoute')?.click();
    expect(onSelectOverflowAction).toHaveBeenCalledWith('makeRoute');
  });

  it('resolves a tap through the rows the CURRENT state rendered', () => {
    // A boulder's first row is Make it a route; a route's is Make it a boulder.
    // Resolving by position against a stale row set would fire the wrong one.
    const { onSelectOverflowAction, row } = renderHeader({ routeMode: true, frameCount: 4 });

    expect(row('mobile.create.routeMenu.makeRoute')).toBeNull();

    row('mobile.create.wizard.discard.menu')?.click();
    expect(onSelectOverflowAction).toHaveBeenLastCalledWith('newClimb');
  });

  it('resolves the FIRST row on a board that renders fewer of them', () => {
    // With the frame commands gone, Woods is the only state whose menu is a
    // different LENGTH — two rows where every other state has three. Index 0 there
    // is toggleHoldList, not the makeRoute that sits at 0 elsewhere, so this is
    // what guards the header's index-to-action mapping against a stale row set.
    const { onSelectOverflowAction, container } = renderHeader({ supportsMultiFrame: false });
    const rows = Array.from(container.querySelectorAll('[data-row]')) as HTMLButtonElement[];

    expect(rows).toHaveLength(2);
    rows[0]?.click();
    expect(onSelectOverflowAction).toHaveBeenLastCalledWith('toggleHoldList');
    rows[1]?.click();
    expect(onSelectOverflowAction).toHaveBeenLastCalledWith('newClimb');
  });

  it('marks the blocked route-to-boulder row disabled rather than dropping it', () => {
    const { row, onSelectOverflowAction } = renderHeader({ routeMode: true, frameCount: 4 });
    expect(row('mobile.create.routeMenu.makeBoulderBlocked')?.getAttribute('data-disabled')).toBe('true');
    row('mobile.create.routeMenu.makeBoulderBlocked')?.click();
    expect(onSelectOverflowAction).not.toHaveBeenCalled();
    row('mobile.boardAccessibility.showList')?.click();
    expect(onSelectOverflowAction).toHaveBeenCalledWith('toggleHoldList');
  });

  it('offers no route rows on a board that can only hold one frame', () => {
    const { row } = renderHeader({ supportsMultiFrame: false });
    expect(row('mobile.create.routeMenu.makeRoute')).toBeNull();
    expect(row('mobile.create.wizard.discard.menu')).not.toBeNull();
  });

  it('maps the way back from the list through the current menu rows', () => {
    const { row, onSelectOverflowAction } = renderHeader({ holdListVisible: true });
    expect(row('mobile.boardAccessibility.showList')).toBeNull();
    row('mobile.boardAccessibility.showBoard')?.click();
    expect(onSelectOverflowAction).toHaveBeenCalledWith('toggleHoldList');
  });
});

// The name is typed on Details now, so this bar holds no text field: the X,
// the title with its status, the ⋯ in its own glass circle, then Next.
describe('CreateDrawerHeader contents', () => {
  it('holds only close, the title, the overflow menu and Next', () => {
    const { container } = renderHeader();
    const bar = container.firstElementChild as HTMLElement;
    expect(bar.querySelector('[data-flank="leading"] [data-node="close"]')).not.toBeNull();
    expect(bar.querySelector('[data-node="name"]')?.textContent).toContain('Test climb');
    expect(bar.querySelector('input')).toBeNull();
    const group = bar.querySelector('[data-flank="trailing"] [data-group]');
    expect(group?.getAttribute('data-size')).toBe('44');
    expect(group?.getAttribute('data-count')).toBe('1');
    expect(group?.querySelector('[data-node="overflow"]')?.getAttribute('data-appearance')).toBe('plain');
    // Next sits beside the circle, not inside it.
    expect(group?.querySelector('[data-node="next"]')).toBeNull();
    expect(bar.querySelector('[data-flank="trailing"] [data-node="next"]')).not.toBeNull();
    expect(container.querySelector('[data-ble]')).toBeNull();
  });

  it('keeps the Material menu at 48dp with no glass circle', () => {
    themeVariant.current = 'material';
    const { container } = renderHeader();
    expect(container.querySelector('[data-group]')).toBeNull();
    const menu = container.querySelector('[data-node="overflow"]');
    expect(JSON.parse(menu?.getAttribute('data-style') ?? '{}')).toMatchObject({ width: 48, height: 48 });
    expect(menu?.getAttribute('data-appearance')).toBeNull();
    themeVariant.current = 'liquidGlass';
  });

  it('shows the save status under the title, and nothing when there is none', () => {
    const quiet = renderHeader();
    expect(quiet.container.querySelector('[data-testid="create-header-status"]')).toBeNull();

    const saved = renderHeader(
      {},
      { status: { text: 'mobile.create.autosave.onDevice', tone: 'muted', announce: false } },
    );
    expect(saved.container.querySelector('[data-testid="create-header-status"]')?.textContent).toBe(
      'mobile.create.autosave.onDevice',
    );
  });

  it('caps the name and its status with the rest of the bar, and shows both large on a long press', () => {
    const { container } = renderHeader(
      {},
      { status: { text: 'mobile.create.autosave.onDevice', tone: 'muted', announce: false } },
    );
    const viewer = container.querySelector('[data-node="name"] [data-viewer-title]');
    expect(viewer?.getAttribute('data-viewer-title')).toBe('Test climb\nmobile.create.autosave.onDevice');
    // Without it a long name runs over ⋯ and Next in a browser.
    expect(JSON.parse(viewer?.getAttribute('data-style') ?? '{}').maxWidth).toBe('100%');
    const lines = [...(viewer?.querySelectorAll('span') ?? [])];
    expect(lines.map((line) => line.getAttribute('data-max-scale'))).toEqual(['1.2', '1.2']);
  });
});

// A modal task's way out is an X on the leading edge (HIG): leaving loses
// nothing, because the draft stays on this phone. There is no minimise any more.
describe('CreateDrawerHeader X', () => {
  it('is the top bar close X, not a collapse chevron, and says the draft is kept', () => {
    const { close } = renderHeader();
    expect(close.getAttribute('data-kind')).toBe('close');
    expect(close.getAttribute('data-label')).toBe('mobile.create.actions.close');
    expect(close.getAttribute('data-hint')).toBe('mobile.create.actions.closeHint');
  });

  it('leaves through onClose', () => {
    const { close, onClose } = renderHeader();
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('CreateDrawerHeader Next', () => {
  it('puts Next last in the header as the prominent forward capsule, and fires it', () => {
    const { container, next, onNext } = renderHeader();
    expect(next.getAttribute('data-prominent')).toBe('true');
    expect(next.getAttribute('data-kind')).toBe('forward');
    expect(next.textContent).toBe('mobile.create.wizard.next');
    const buttons = Array.from(container.querySelectorAll('button, [data-ble]'));
    expect(buttons[buttons.length - 1]).toBe(next);
    next.click();
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('stays disabled until the climb has a start and a finish, and says why', () => {
    const notReady = renderHeader({}, { climbReady: false });
    expect(notReady.next.disabled).toBe(true);
    expect(notReady.next.getAttribute('data-hint')).toBe('mobile.create.wizard.nextHint');
    notReady.next.click();
    expect(notReady.onNext).not.toHaveBeenCalled();

    const ready = renderHeader({}, { climbReady: true });
    expect(ready.next.disabled).toBe(false);
    expect(ready.next.getAttribute('data-hint')).toBeNull();
  });

  it('marks a climb past its edit window with a lock and says why', () => {
    const { next } = renderHeader({}, { saveState: 'editLocked' });
    expect(next.disabled).toBe(true);
    expect(next.getAttribute('data-icon')).toBe('lock');
    expect(next.getAttribute('data-hint')).toBe('createClimbForm.alerts.editWindowExpired');

    // Not ready is plain: no lock, so the two never look alike.
    const notReady = renderHeader({}, { climbReady: false });
    expect(notReady.next.getAttribute('data-icon')).toBeNull();
  });
});
