// @vitest-environment jsdom
vi.mock('../CreateAddHoldsRow', () => ({
  CreateAddHoldsRow: ({
    onPress,
    disabled,
    opening,
    failed,
  }: {
    onPress: () => void;
    disabled?: boolean;
    opening?: boolean;
    failed?: boolean;
  }) =>
    createElement(
      'div',
      null,
      createElement(
        'button',
        { onClick: onPress, disabled: disabled || opening },
        opening ? 'mobile.create.holds.opening' : 'mobile.create.holds.add',
      ),
      createElement('span', null, 'mobile.create.holds.hint'),
      failed ? createElement('span', null, 'mobile.create.holds.openFailed') : null,
    ),
}));
const sheetHost = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('../../ble/BleControlSheetHost', () => ({
  BleControlSheetHost: (props: Record<string, unknown>) => {
    sheetHost.props = props;
    return null;
  },
}));
vi.mock('../CreateWallButton', () => ({
  CreateWallButton: ({
    input,
    onTap,
    onLongPress,
  }: {
    input: unknown;
    onTap: (action: string) => void;
    onLongPress: () => void;
  }) =>
    createElement('button', {
      'data-node': 'wall-button',
      'data-input': JSON.stringify(input),
      onClick: () => onTap('put_on_wall'),
      onContextMenu: onLongPress,
    }),
}));
vi.mock('../AccessibleHoldList', () => ({
  AccessibleHoldList: ({ roles, onPaint }: { roles: unknown; onPaint: (id: number) => void }) =>
    createElement(
      'div',
      { 'data-node': 'hold-list', 'data-roles': JSON.stringify(roles) },
      createElement('button', { 'data-paint': 'list', onClick: () => onPaint(2) }),
    ),
}));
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
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, useState, type ReactNode } from 'react';
import type { LitUpHoldsMap } from '@boardsesh/shared-schema';

// New climb is a full-height modal route now, not a bottom sheet with a peek.
// What these cases pin: the top bar (X, title, Next) is pinned ABOVE the scroll,
// so it never moves with the content or the keyboard; everything else scrolls
// under it; Details is laid over the board; and the editor pads for the status
// bar wherever it runs full screen, never inside an iPad card.

const platform = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android', isPad: false }));
const windowSize = vi.hoisted(() => ({ width: 405, height: 900 }));
const keyboard = vi.hoisted(() => ({ height: 0 }));
type ViewMockProps = { children?: ReactNode; testID?: string; style?: unknown };
const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : ((style as Record<string, unknown>) ?? {});
vi.mock('react-native', () => ({
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    testID,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    testID?: string;
  }) =>
    createElement(
      'button',
      { onClick: disabled ? undefined : onPress, 'aria-label': accessibilityLabel, 'data-testid': testID },
      children,
    ),
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
  View: ({ children, testID, style }: ViewMockProps) =>
    createElement(
      'div',
      { 'data-testid': testID, 'data-padding-top': flatten(style).paddingTop as number | undefined },
      children,
    ),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
  useWindowDimensions: () => windowSize,
  Platform: {
    get OS() {
      return platform.OS;
    },
    get isPad() {
      return platform.isPad;
    },
  },
}));
vi.mock('../../../hooks/use-keyboard-height', () => ({
  useKeyboardHeight: (enabled = true) => (enabled ? keyboard.height : 0),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 0 }) }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 48 }));
type ScrollMockProps = {
  children?: ReactNode;
  automaticallyAdjustKeyboardInsets?: boolean;
  contentContainerStyle?: { paddingBottom?: number };
};
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  ScrollView: ({ children, automaticallyAdjustKeyboardInsets, contentContainerStyle }: ScrollMockProps) =>
    createElement(
      'div',
      {
        'data-scroll': 'true',
        'data-keyboard-insets': automaticallyAdjustKeyboardInsets ? 'true' : undefined,
        'data-padding-bottom': contentContainerStyle?.paddingBottom,
      },
      children,
    ),
}));
// Records which namespace each lookup went through. Every other CreateDrawer
// suite mocks `t` as a bare identity, which is exactly why a key looked up in
// the wrong namespace shipped: identity returns the key, and a raw key looks
// like a rendered string to a structural assertion.
type TranslateCall = { ns: unknown; key: string; options?: Record<string, unknown> };
const translateCalls = vi.hoisted(() => [] as TranslateCall[]);
vi.mock('react-i18next', () => ({
  useTranslation: (ns?: unknown) => ({
    t: (key: string, options?: Record<string, unknown>) => {
      translateCalls.push({ ns, key, options });
      return key;
    },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ systemColors: { secondaryBackground: '#221A33' } }),
}));
vi.mock('../../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24 },
}));
// The heat layer pulls in the native renderer hook and the download flow; the
// drawer's own layout is what these cases are about.
vi.mock('../../board/HeatmapOverlay', () => ({
  HeatmapOverlay: () => null,
  useHeatLayer: () => ({ cells: [], codeColors: {}, legend: { kind: 'count', edgeValues: [], total: 0 } }),
}));
vi.mock('../../board/HeatmapLegend', () => ({ HeatmapLegend: () => null }));
vi.mock('../../board/HeatmapDownloadLine', () => ({ HeatmapDownloadLine: () => null }));
vi.mock('../InteractiveCreateBoard', () => ({
  InteractiveCreateBoard: ({
    litUpHoldsMap,
    onPaint,
    viewport,
    renderWidth,
    renderHeight,
  }: {
    litUpHoldsMap: unknown;
    onPaint: (id: number) => void;
    viewport?: unknown;
    renderWidth: number;
    renderHeight: number;
  }) =>
    createElement(
      'div',
      {
        'data-node': 'board',
        'data-roles': JSON.stringify(litUpHoldsMap),
        'data-viewport': JSON.stringify(viewport),
        'data-render-width': renderWidth,
        'data-render-height': renderHeight,
      },
      createElement('button', { 'data-paint': 'board', onClick: () => onPaint(1) }),
    ),
}));
const header = vi.hoisted(() => ({ onClose: null as (() => void) | null, onNext: null as (() => void) | null }));
vi.mock('../CreateDrawerHeader', () => ({
  CreateDrawerHeader: ({
    onClose,
    overflow,
    onSelectOverflowAction,
    title,
    onNext,
  }: {
    onClose: () => void;
    overflow: { holdListVisible: boolean };
    onSelectOverflowAction: (action: string) => void;
    title: string;
    onNext: () => void;
  }) => {
    header.onClose = onClose;
    header.onNext = onNext;
    return createElement(
      'div',
      { 'data-node': 'header', 'data-name': title },
      createElement('button', {
        'data-toggle-hold-list': true,
        'aria-label': overflow.holdListVisible
          ? 'mobile.boardAccessibility.showBoard'
          : 'mobile.boardAccessibility.showList',
        onClick: () => onSelectOverflowAction('toggleHoldList'),
      }),
    );
  },
}));
vi.mock('../CreateDrawerActionBar', () => ({
  CreateDrawerActionBar: ({ line, wallButton }: { line?: ReactNode; wallButton?: ReactNode }) =>
    createElement('div', { 'data-node': 'action-bar' }, wallButton, line),
}));
// The lost-hold ring layer draws through react-native-svg and has its own suite.
vi.mock('../LostHoldGhostLayer', () => ({ LostHoldGhostLayer: () => null }));
vi.mock('../InlineConfirmBanner', () => ({
  InlineConfirmBanner: () => createElement('div', { 'data-node': 'confirm-banner' }),
}));
vi.mock('../DuplicateBanner', () => ({
  DuplicateBanner: () => createElement('div', { 'data-node': 'duplicate-banner' }),
}));
// The real slot mounts PlaybackControls at 2+ frames, which drags Reanimated and
// a GestureDetector into jsdom. What matters here is only WHERE it sits.
vi.mock('../CreateRoutePlaybackSlot', () => ({
  CreateRoutePlaybackSlot: () => createElement('div', { 'data-node': 'route-slot' }),
}));

const wizard = vi.hoisted(() => ({
  details: null as null | Record<string, unknown>,
  saveSheet: null as null | Record<string, unknown>,
  myClimbsShelf: null as null | { onOpenDraft: (entry: unknown) => void; onSeeAll: () => void },
}));
vi.mock('../CreateDetailsStep', () => ({
  CreateDetailsStep: (props: Record<string, unknown>) => {
    wizard.details = props;
    return createElement('div', { 'data-node': 'details' });
  },
}));
vi.mock('../CreateSaveSheet', () => ({
  CreateSaveSheet: (props: Record<string, unknown>) => {
    wizard.saveSheet = props;
    return null;
  },
}));
vi.mock('../CreateMyClimbsShelf', () => ({
  CreateMyClimbsShelf: (props: { onOpenDraft: (entry: unknown) => void; onSeeAll: () => void }) => {
    wizard.myClimbsShelf = props;
    return createElement('button', {
      'data-node': 'my-climbs',
      'data-load-draft': 'true',
      onClick: () => props.onOpenDraft({ kind: 'account', key: 'account:draft-1', climb: { uuid: 'draft-1' } }),
    });
  },
  CreateMyClimbsStatusLine: ({ draftCount, onPress }: { draftCount: number | null; onPress: () => void }) =>
    createElement('button', { 'data-node': 'my-climbs-status-line', onClick: onPress }, `my climbs ${draftCount}`),
}));
vi.mock('../../../lib/spray/use-spray-wall-is-public', () => ({ useSprayWallIsPublic: () => false }));

import { CreateDrawer } from '../CreateDrawer';

const myClimbs = {
  visible: true,
  draftCount: 2,
  entries: [],
  body: { kind: 'empty' as const },
  expanded: false,
  toggle: vi.fn(),
};

const board = { boardName: 'kilter' as const, layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const boardHolds = { holdTargets: [], boardWidth: 650, boardHeight: 1000 };

type Controller = Parameters<typeof CreateDrawer>[0]['controller'];

function makeController(overrides: Record<string, unknown>): Controller {
  return {
    name: '',
    setName: vi.fn(),
    startingCount: 0,
    finishCount: 0,
    focusNameSignal: 0,
    wallControl: {
      available: false,
      connected: false,
      pending: false,
      pressAction: 'connect',
      explicitSlots: false,
      hasClimb: false,
      onPress: vi.fn(),
      openControls: vi.fn(),
      controlsVisible: false,
      closeControls: vi.fn(),
      controlClimbTarget: null,
      relight: vi.fn(),
    },
    litUpHoldsMap: {},
    handlePaint: vi.fn(),
    selectedBrush: 'HAND',
    setSelectedBrush: vi.fn(),
    canUndo: false,
    canRedo: false,
    undo: vi.fn(),
    redo: vi.fn(),
    handleClearHolds: vi.fn(),
    handleNewClimb: vi.fn(),
    supportsMultiFrame: true,
    frameCount: 1,
    currentFrameIndex: 0,
    duplicateFrame: vi.fn(),
    deleteFrame: vi.fn(),
    handedOff: false,
    playback: {
      isPlaying: false,
      speed: 1,
      paceMs: 750,
      play: vi.fn(),
      pause: vi.fn(),
      seek: vi.fn(),
      setSpeed: vi.fn(),
    },
    putOnWallPending: false,
    handleWallTap: vi.fn(),
    handleSetActive: vi.fn(),
    saveState: 'ready',
    handleSave: vi.fn(),
    publishBlocked: false,
    draftStatus: null,
    pendingNewClimb: false,
    confirmNewClimb: vi.fn(),
    cancelNewClimb: vi.fn(),
    publishDuplicateError: null,
    dismissDuplicateError: vi.fn(),
    description: '',
    setDescription: vi.fn(),
    noMatch: false,
    setNoMatch: vi.fn(),
    isDraft: true,
    setIsDraft: vi.fn(),
    setShowAllHolds: vi.fn(),
    ...overrides,
  } as unknown as Controller;
}

type DrawerProps = Parameters<typeof CreateDrawer>[0];

function renderDrawer(
  overrides: Record<string, unknown>,
  onClose: () => void = vi.fn(),
  props: Partial<DrawerProps> = {},
) {
  const { container } = render(
    createElement(CreateDrawer, {
      board,
      controller: makeController(overrides),
      boardHolds,
      onLongPressHold: vi.fn(),
      presentation: 'fullScreen',
      step: 'board',
      onChangeStep: vi.fn(),
      myClimbs,
      onOpenDraft: vi.fn(),
      onSeeAllDrafts: vi.fn(),
      onClose,
      onViewDuplicate: vi.fn(),
      ...props,
    }),
  );
  const scroll = container.querySelector('[data-scroll="true"]');
  return {
    container,
    scroll,
    node: (name: string) => container.querySelector(`[data-node="${name}"]`),
    scrolls: (name: string) => scroll?.contains(container.querySelector(`[data-node="${name}"]`)) ?? false,
  };
}

describe('CreateDrawer as a full-height modal', () => {
  it('gives the editor the full card width while centering its original fitted board', () => {
    const { node } = renderDrawer({});
    const boardNode = node('board');
    const width = Number(boardNode?.getAttribute('data-render-width'));
    const height = Number(boardNode?.getAttribute('data-render-height'));
    expect(width).toBeLessThanOrEqual(405 - 32);
    expect(JSON.parse(boardNode?.getAttribute('data-viewport') ?? '{}')).toEqual({
      width: 405,
      height,
      offsetX: (405 - width) / 2,
      offsetY: 0,
      bandStartX: 0,
      bandEndX: 405,
      bandStartY: 0,
      bandEndY: height,
    });
  });
  beforeEach(() => {
    translateCalls.length = 0;
    platform.OS = 'ios';
    platform.isPad = false;
    keyboard.height = 0;
  });

  it('pins the top bar above the scroll, and scrolls the board and tools under it', () => {
    const result = renderDrawer({});
    expect(result.node('header')).toBeTruthy();
    expect(result.scrolls('header')).toBe(false);
    for (const name of ['board', 'route-slot', 'action-bar']) {
      expect(result.scrolls(name), name).toBe(true);
    }
    // Step 1 is the board and nothing else: no form under it.
    expect(result.node('details')).toBeNull();
  });

  it('steps to Details through Next, and lays Details over the board outside its scroll', () => {
    const onChangeStep = vi.fn();
    renderDrawer({}, vi.fn(), { onChangeStep });
    header.onNext?.();
    expect(onChangeStep).toHaveBeenCalledWith('details');

    const details = renderDrawer({}, vi.fn(), { step: 'details' });
    expect(details.node('details')).not.toBeNull();
    expect(details.scrolls('details')).toBe(false);
    // The board stays mounted under it, so Back finds the same climb.
    expect(details.node('board')).not.toBeNull();
    (wizard.details?.onBack as () => void)();
  });

  it('opens the Save sheet from Details, and sends a pick to the save', () => {
    const handleSave = vi.fn();
    renderDrawer({ handleSave }, vi.fn(), { step: 'details' });
    expect(wizard.saveSheet?.visible).toBe(false);
    act(() => (wizard.details?.onSave as () => void)());
    expect(wizard.saveSheet?.visible).toBe(true);
    act(() => (wizard.saveSheet?.onPick as (target: string) => void)('draft'));
    expect(handleSave).toHaveBeenCalledWith('draft');
  });

  it('sends a signed-out Save straight to sign-in, with no sheet', () => {
    const handleSave = vi.fn();
    renderDrawer({ handleSave, saveState: 'login' }, vi.fn(), { step: 'details' });
    act(() => (wizard.details?.onSave as () => void)());
    expect(wizard.saveSheet?.visible).toBe(false);
    expect(handleSave).toHaveBeenCalledWith();
  });

  it('shows My climbs in the scroll under the tools, painted board or not', () => {
    const empty = renderDrawer({});
    expect(empty.scrolls('my-climbs')).toBe(true);

    const painted = renderDrawer({ litUpHoldsMap: { 1: { state: 'HAND', color: '#0f0', displayColor: '#0f0' } } });
    expect(painted.node('my-climbs')).toBeTruthy();
  });

  it('hides My climbs signed out, and hands the board the row back', () => {
    const shown = renderDrawer({});
    const hidden = renderDrawer({}, vi.fn(), { myClimbs: { ...myClimbs, visible: false } });
    expect(hidden.node('my-climbs')).toBeNull();
    const shownHeight = Number(shown.node('board')?.getAttribute('data-render-height'));
    const hiddenHeight = Number(hidden.node('board')?.getAttribute('data-render-height'));
    // The closed row's 44 plus its 8 of padding, whenever the board is height-bound.
    expect(hiddenHeight - shownHeight).toBe(52);
  });

  it('keeps the closed row under the tools on a route where it fits, with no status-line copy', () => {
    const { node } = renderDrawer({ showRouteTransport: true, frameCount: 2 });
    expect(node('my-climbs')).toBeTruthy();
    expect(node('my-climbs-status-line')).toBeNull();
  });

  describe('on a route on the smallest phone', () => {
    beforeEach(() => {
      windowSize.width = 375;
      windowSize.height = 667;
    });
    afterEach(() => {
      windowSize.width = 405;
      windowSize.height = 900;
    });

    it('moves "My climbs · N" into the status line and hands the board the row back', () => {
      const route = renderDrawer({ showRouteTransport: true, frameCount: 2 });
      const signedOut = renderDrawer({ showRouteTransport: true, frameCount: 2 }, vi.fn(), {
        myClimbs: { ...myClimbs, visible: false },
      });
      expect(route.node('my-climbs-status-line')?.textContent).toBe('my climbs 2');
      expect(route.node('action-bar')?.contains(route.node('my-climbs-status-line'))).toBe(true);
      // The row waits below the fold; the board reserves nothing for it.
      expect(route.node('my-climbs')).toBeTruthy();
      expect(route.node('board')?.getAttribute('data-render-height')).toBe(
        signedOut.node('board')?.getAttribute('data-render-height'),
      );
    });

    it('opens the shelf from the status line', () => {
      const toggle = vi.fn();
      const { node } = renderDrawer({ showRouteTransport: true, frameCount: 2 }, vi.fn(), {
        myClimbs: { ...myClimbs, toggle },
      });
      act(() => (node('my-climbs-status-line') as HTMLButtonElement).click());
      expect(toggle).toHaveBeenCalledTimes(1);
    });

    it('scrolls to an open shelf from the status line without closing it', () => {
      const toggle = vi.fn();
      const { node } = renderDrawer({ showRouteTransport: true, frameCount: 2 }, vi.fn(), {
        myClimbs: { ...myClimbs, expanded: true, toggle },
      });
      act(() => (node('my-climbs-status-line') as HTMLButtonElement).click());
      expect(toggle).not.toHaveBeenCalled();
    });

    it('keeps the row under the tools on a boulder', () => {
      const { node } = renderDrawer({});
      expect(node('my-climbs-status-line')).toBeNull();
    });
  });

  it('passes My climbs picks and See all through, dropping the zoom on a pick', () => {
    const onOpenDraft = vi.fn();
    const onSeeAllDrafts = vi.fn();
    renderDrawer({}, vi.fn(), { onOpenDraft, onSeeAllDrafts });
    const entry = { kind: 'account', key: 'account:draft-1', climb: { uuid: 'draft-1' } };
    act(() => wizard.myClimbsShelf?.onOpenDraft(entry));
    expect(onOpenDraft).toHaveBeenCalledWith(entry);
    act(() => wizard.myClimbsShelf?.onSeeAll());
    expect(onSeeAllDrafts).toHaveBeenCalledTimes(1);
  });

  it('draws Put on board under the brushes, fed from the authoring wall control', () => {
    const handleWallTap = vi.fn();
    const openControls = vi.fn();
    const relight = vi.fn();
    const { node } = renderDrawer({
      handedOff: true,
      putOnWallPending: true,
      handleWallTap,
      wallControl: {
        available: true,
        connected: true,
        pending: false,
        pressAction: 'disconnect',
        explicitSlots: false,
        hasClimb: true,
        onPress: vi.fn(),
        openControls,
        controlsVisible: false,
        closeControls: vi.fn(),
        controlClimbTarget: null,
        relight,
      },
    });
    // The board sheet lights only the editor's target, and Re-light is the editor's.
    expect(sheetHost.props).toMatchObject({ targetOnly: true, onRelight: relight });
    const button = node('wall-button') as HTMLElement;
    expect(node('action-bar')?.contains(button)).toBe(true);
    expect(JSON.parse(button.getAttribute('data-input') ?? '{}')).toEqual({
      lights: true,
      explicitSlots: false,
      connected: true,
      pending: false,
      puttingUp: true,
      pressAction: 'disconnect',
      onWall: true,
      hasClimb: true,
    });
    fireEvent.click(button);
    expect(handleWallTap).toHaveBeenCalledWith('put_on_wall');
    fireEvent.contextMenu(button);
    expect(openControls).toHaveBeenCalledOnce();
  });

  it('hands the header X the route close, so leaving goes through the screen', () => {
    const onClose = vi.fn();
    renderDrawer({}, onClose);
    header.onClose?.();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('switches the editor through the overflow menu without losing the name or painted holds', () => {
    function EditableDrawer() {
      const [roles, setRoles] = useState<LitUpHoldsMap>({});
      const controller = makeController({
        name: 'Existing draft',
        litUpHoldsMap: roles,
        handlePaint: (id: number) =>
          setRoles((previous) => ({
            ...previous,
            [id]: { state: 'HAND', color: '#0f0', displayColor: '#0f0' },
          })),
      });
      return createElement(CreateDrawer, {
        board,
        boardHolds,
        controller,
        onLongPressHold: vi.fn(),
        presentation: 'fullScreen',
        step: 'board',
        onChangeStep: vi.fn(),
        myClimbs,
        onOpenDraft: vi.fn(),
        onSeeAllDrafts: vi.fn(),
        onClose: vi.fn(),
        onViewDuplicate: vi.fn(),
      });
    }
    const { container, getByLabelText } = render(createElement(EditableDrawer));
    const node = (name: string) => container.querySelector(`[data-node="${name}"]`);

    fireEvent.click(container.querySelector('[data-paint="board"]') as Element);
    fireEvent.click(getByLabelText('mobile.boardAccessibility.showList'));
    expect(node('board')).toBeNull();
    expect(node('hold-list')).not.toBeNull();
    expect(node('hold-list')?.getAttribute('data-roles')).toContain('"1":{"state":"HAND"');
    // The header owns the only list shortcut; no full-width standalone action remains.
    expect(getByLabelText('mobile.boardAccessibility.showBoard').closest('[data-node="header"]')).not.toBeNull();

    fireEvent.click(container.querySelector('[data-paint="list"]') as Element);
    fireEvent.click(getByLabelText('mobile.boardAccessibility.showBoard'));
    expect(node('hold-list')).toBeNull();
    expect(JSON.parse(node('board')?.getAttribute('data-roles') ?? '{}')).toMatchObject({
      1: { state: 'HAND' },
      2: { state: 'HAND' },
    });
    expect(node('header')?.getAttribute('data-name')).toBe('Existing draft');
  });

  it('puts the transient banners in the scroll, under the pinned bar', () => {
    const confirm = renderDrawer({ pendingNewClimb: true });
    expect(confirm.scrolls('confirm-banner')).toBe(true);
    const duplicate = renderDrawer({
      publishDuplicateError: { existingClimbUuid: 'x', existingClimbName: 'Other climb' },
    });
    expect(duplicate.scrolls('duplicate-banner')).toBe(true);
  });

  it('lets iOS lift the scroll over the keyboard', () => {
    expect(renderDrawer({}).scroll?.getAttribute('data-keyboard-insets')).toBe('true');
  });

  it('starts inside the iPad editing card below the status bar', () => {
    platform.isPad = true;
    const { container } = renderDrawer({}, vi.fn(), { presentation: 'card' });
    expect(container.firstElementChild?.getAttribute('data-padding-top')).toBe('0');
  });

  it('pads the scroll by the keyboard on Android, on top of the window inset', () => {
    platform.OS = 'android';
    keyboard.height = 300;
    // 48 window inset + 16 + 300: RN's height already leaves out the nav bar.
    expect(renderDrawer({}).scroll?.getAttribute('data-padding-bottom')).toBe('364');
  });

  it('leaves the keyboard to iOS, which lifts the scroll itself', () => {
    keyboard.height = 300;
    expect(renderDrawer({}).scroll?.getAttribute('data-padding-bottom')).toBe('64');
  });

  it('clears the status bar full screen on an iPhone', () => {
    const { container } = renderDrawer({});
    expect(container.firstElementChild?.getAttribute('data-padding-top')).toBe('24');
  });

  it('clears the status bar on Android, where the full-screen dialog draws under it', () => {
    platform.OS = 'android';
    const { container } = renderDrawer({}, vi.fn(), { presentation: 'androidDialog' });
    expect(container.firstElementChild?.getAttribute('data-padding-top')).toBe('24');
  });

  it('looks the wall-state chip up in the session namespace it actually lives in', () => {
    // `playView.wallState.onWall` is in session.json; every other key this file
    // renders is in climbs.json. It used to be read through
    // `useTranslation(['climbs', 'session'])`, and with an ARRAY i18next resolves
    // against the first namespace only — so the chip rendered the raw key on a
    // real device while every identity-`t` test stayed green.
    // `pendingNewClimb` too, so this render exercises a climbs key and the one
    // session key side by side — otherwise the climbs half below asserts nothing.
    renderDrawer({ handedOff: true, pendingNewClimb: true });

    const namespaceFor = (key: string) => {
      const call = translateCalls.find((entry) => entry.key === key);
      expect(call, `no lookup recorded for ${key}`).toBeTruthy();
      // Either shape is correct — a `session`-scoped hook or an explicit ns
      // option. What must never hold again is a lookup that only reaches climbs.
      return call?.options?.ns ?? call?.ns;
    };

    expect(namespaceFor('playView.wallState.onWall')).toBe('session');
    // ...and the keys that DO live in climbs must not drift the other way.
    expect(namespaceFor('createClimbForm.dismiss')).toBe('climbs');
    expect(namespaceFor('mobile.create.wizard.discard.confirmTitle')).toBe('climbs');
  });

  it('renders no wall-state chip while the creator still drives the wall', () => {
    renderDrawer({ handedOff: false });
    expect(translateCalls.some((call) => call.key === 'playView.wallState.onWall')).toBe(false);
  });
});
