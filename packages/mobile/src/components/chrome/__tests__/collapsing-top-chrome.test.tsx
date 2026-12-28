// @vitest-environment jsdom
vi.mock('../../../hooks/use-native-root-bar-items', () => ({ useNativeRootBarItems: () => ctrl.nativeBarItems }));
// The live item hooks have their own suite; here they hand back labelled stand-ins
// so the chrome's ordering and gating can be read off the items it passes UIKit.
vi.mock('../use-root-bar-items', () => {
  const stub = (label: string, identifier?: string) => ({
    type: 'button' as const,
    label,
    onPress: () => undefined,
    ...(identifier ? { identifier } : {}),
  });
  return {
    useAccountRailItem: () => stub('account'),
    useAngleBarItem: ({ onPickerOpenChange }: { onPickerOpenChange?: (open: boolean) => void } = {}) => {
      // The chrome's listener, so a test can open and close the picker it would mount.
      ctrl.anglePickerOpenChange = onPickerOpenChange ?? null;
      return {
        item: ctrl.board?.isAngleAdjustable ? { ...stub('40°'), accessibilityLabel: 'Board angle, 40°' } : null,
        picker: createElement('div', { 'data-native-angle-picker': 'true' }),
      };
    },
    useBoardSwitcherBarItem: () => (ctrl.board ? stub('board') : null),
    useClimbListBarItems: ({ createRow }: { createRow?: { label: string; onPress: () => void } | null }) => {
      ctrl.climbListCreateRow = createRow ?? null;
      return [stub('history', 'root.boardHistory'), stub('list-menu')];
    },
    useLightbulbBarItem: () => (ctrl.bluetooth ? stub('lightbulb') : null),
    useBarItemsOnRail: () => ctrl.onRail,
  };
});
// The list actions have their own suite (climb-list-board-actions.test.tsx); here
// a stand-in records what the trailing island hands them.
vi.mock('../ClimbListBoardActions', () => ({
  climbListBoardActionCount: (
    board: { isAngleAdjustable?: boolean } | null | undefined,
    { showAngle = true }: { showAngle?: boolean } = {},
  ) => (showAngle && board?.isAngleAdjustable ? 1 : 0) + (board ? 1 : 0) + 1,
  ClimbListBoardActions: ({
    showAngle,
    createRow,
    showcaseAnchor,
  }: {
    showAngle?: boolean;
    createRow?: { label: string; onPress: () => void };
    showcaseAnchor?: boolean;
  }) =>
    createElement(
      'div',
      {
        'data-climb-list-actions': 'true',
        'data-show-angle': String(showAngle),
        'data-showcase-anchor': String(showcaseAnchor),
      },
      createRow ? createElement('button', { 'data-create-row': createRow.label, onClick: createRow.onPress }) : null,
    ),
}));
vi.mock('../NativeTrailingItemShowcaseAnchor', () => ({
  NativeTrailingItemShowcaseAnchor: ({ name, positionFromEnd }: { name: string; positionFromEnd: number }) =>
    createElement('div', { 'data-native-anchor': name, 'data-position-from-end': positionFromEnd }),
}));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => ctrl.nativeHeader }));
vi.mock('../../chrome/NativeRootHeader', () => ({
  NativeRootHeader: ({
    centerContent,
    centerActionWidths,
    centerItemSides,
    children,
    leftActions,
    leftItems,
    rightActions,
    rightItems,
    scrollEdge,
  }: {
    centerContent?: ReactNode;
    centerActionWidths?: { leading: number; trailing: number };
    centerItemSides?: ItemSides;
    children?: ReactNode;
    leftActions?: ReactNode;
    leftItems?: () => BarItemStandIn[];
    rightActions?: ReactNode;
    rightItems?: () => BarItemStandIn[];
    scrollEdge?: unknown;
  }) => {
    ctrl.nativeRightActions = rightActions;
    ctrl.nativeScrollEdge = scrollEdge;
    ctrl.nativeLeftActions = leftActions;
    ctrl.nativeLeftItems = leftItems?.() ?? null;
    ctrl.nativeRightItems = rightItems?.() ?? null;
    ctrl.nativeCenterActionWidths = centerActionWidths;
    ctrl.nativeCenterItemSides = centerItemSides;
    return createElement(
      'div',
      null,
      createElement('div', { 'data-native-center': 'true' }, centerContent),
      createElement('div', { 'data-native-controls': 'true' }, children),
    );
  },
}));
vi.mock('../../../hooks/use-device-layout', () => ({
  useDeviceLayout: () => ({ isPad: ctrl.isPad, widthClass: ctrl.widthClass }),
}));
vi.mock('../../../hooks/use-board-angle-options', () => ({ useBoardAngleOptions: () => [30, 40] }));
vi.mock('../../navigation/AnchoredPopover', () => ({
  AnchoredPopover: ({ trigger }: { trigger: ReactNode }) => trigger,
}));
vi.mock('../../play-drawer/AngleBoardDiagram', () => ({ AngleBoardDiagram: () => null }));
vi.mock('../../play-drawer/AngleSlider', () => ({ AngleSlider: () => null }));
vi.mock('../../../lib/boards/use-set-board-angle', () => ({ useSetBoardAngle: () => vi.fn() }));
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, fireEvent } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';

type BoardFields = Pick<
  UserBoard,
  'name' | 'angle' | 'boardType' | 'sizeName' | 'layoutName' | 'layoutId' | 'isAngleAdjustable'
>;
type BluetoothCtx = {
  isConnected: boolean;
  connect: () => Promise<boolean>;
  disconnect: () => Promise<void>;
  armUndoWallChangeToast: () => void;
} | null;

type BarSide = { nativeItems?: number; titleItems?: number; customSlots?: number };
type ItemSides = { leading: BarSide; trailing: BarSide };

type BarItemStandIn = {
  type: string;
  label?: string;
  onPress?: () => void;
  visibilityPriority?: string;
  icon?: { type: string; name?: string };
};

const ctrl = vi.hoisted(() => ({
  board: null as BoardFields | null,
  bluetooth: null as BluetoothCtx,
  setActiveBoard: vi.fn(),
  variant: 'liquidGlass' as 'liquidGlass' | 'material',
  nativeHeader: false,
  nativeBarItems: false,
  onRail: false,
  // The navigation stack's frame: the window on a phone, the content beside the sidebar on iPad.
  frameWidth: 402,
  windowWidth: 402,
  isPad: false,
  widthClass: 'compact' as 'compact' | 'regular',
  anglePickerOpenChange: null as ((open: boolean) => void) | null,
  openBoardControls: vi.fn(),
  nativeLeftItems: null as BarItemStandIn[] | null,
  nativeRightItems: null as BarItemStandIn[] | null,
  nativeRightActions: undefined as ReactNode,
  climbListCreateRow: null as { label: string; onPress: () => void } | null,
  // The scroll-edge store the native header was handed.
  nativeScrollEdge: undefined as unknown,
  nativeCenterActionWidths: undefined as { leading: number; trailing: number } | undefined,
  nativeCenterItemSides: undefined as ItemSides | undefined,
  nativeLeftActions: undefined as ReactNode,
}));
const haptics = vi.hoisted(() => ({ light: vi.fn() }));

type ViewMockProps = {
  children?: ReactNode;
  onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void;
};
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children, onLayout }: ViewMockProps) =>
    createElement(
      'div',
      {
        'data-has-layout': onLayout ? 'true' : 'false',
        onClick: onLayout ? () => onLayout({ nativeEvent: { layout: { height: 64 } } }) : undefined,
      },
      children,
    ),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {}, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: ctrl.windowWidth, height: 874, fontScale: 1 }),
}));
vi.mock('expo-router/react-navigation', () => ({
  useFrameSize: (selector: (frame: { width: number; height: number }) => number) =>
    selector({ width: ctrl.frameWidth, height: 874 }),
}));
vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: ReactNode }) =>
    createElement('div', { 'data-gradient': 'true' }, children),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@boardsesh/board-config', () => ({ formatBoardDisplayName: (boardType: string) => `Display:${boardType}` }));

// Material branch renders an M3 Appbar (via react-native-paper). Stub it so the
// jsdom suite doesn't pull in Paper's native runtime.
vi.mock('react-native-paper', () => ({
  Appbar: {
    Header: ({ children }: { children?: ReactNode }) =>
      createElement('div', { 'data-appbar-header': 'true' }, children),
    Content: ({ title }: { title?: ReactNode }) => createElement('span', { 'data-appbar-title': 'true' }, title),
    Action: ({
      icon,
      onPress,
      accessibilityLabel,
    }: {
      icon?: ReactNode | ((props: { color: string; size: number }) => ReactNode);
      onPress?: () => void;
      accessibilityLabel?: string;
    }) =>
      createElement(
        'button',
        { onClick: onPress, 'data-appbar-action': accessibilityLabel ?? '' },
        typeof icon === 'function' ? icon({ color: '#000', size: 24 }) : icon,
      ),
  },
}));

vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: ctrl.variant,
    textStyles: { title3: { fontSize: 20, lineHeight: 25 } },
    systemColors: {
      label: '#000',
      secondaryLabel: '#888',
      separator: '#ccc',
      elevatedSurface: '#fff',
      background: '#fff',
      secondaryBackground: '#fff',
    },
    brandColors: { warning: '#FF9500' },
  }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: ctrl.board }),
  useSetActiveBoard: () => ctrl.setActiveBoard,
}));
vi.mock('../../../providers/bluetooth-provider', () => ({ useOptionalBluetoothContext: () => ctrl.bluetooth }));
vi.mock('../../../providers/quantum-bluetooth-context', () => ({
  useOptionalQuantumBluetoothState: () => null,
  useOptionalQuantumBluetoothActions: () => null,
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../providers/ble-control-sheet-provider', () => ({
  useBleControlSheet: () => ({ open: ctrl.openBoardControls, close: vi.fn() }),
}));
// The shared lightbulb hook also reads board presence + session state. Inert
// defaults here so the bulb follows local BLE (boardId null → session fallback,
// which is false), keeping these tests focused on the chrome layout.
vi.mock('../../../providers/board-presence-provider', () => ({ useBoardPresenceControls: () => ({ boardId: null }) }));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueSessionControls: () => ({ isSessionWallLit: false, sessionId: null }),
}));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../hooks/use-native-glass', () => ({ useNativeGlass: () => false }));
// ProgressiveBlur renders the iOS blur path under this mode (short-circuits the
// native a11y / glass-capability hooks it would otherwise pull in).
vi.mock('../../../hooks/use-effective-surface-mode', () => ({ useEffectiveSurfaceMode: () => 'blur' }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: haptics.light }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 4: 16 }, shadows: { sm: {} } }));
vi.mock('../../../theme/layout', () => ({
  glassSize: { standard: 48, capsule: 44, inline: 44, bar: 38 },
  TOOLBAR_SIDE_MARGIN: 16,
}));

vi.mock('../../GlassSurface', () => ({ GlassSurface: () => createElement('div', { 'data-glass': 'true' }) }));

type PressMockProps = {
  children?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
};
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, onLongPress, accessibilityLabel }: PressMockProps) =>
    createElement(
      'button',
      {
        onClick: onPress,
        // A long press, as far as jsdom can say one.
        onContextMenu: onLongPress,
        'data-pressable': accessibilityLabel ?? '',
        'data-capsule': accessibilityLabel?.includes('•') ? accessibilityLabel : '',
      },
      children,
    ),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({
  Icon: ({ name, color, size }: { name: string; color?: unknown; size?: number }) =>
    createElement('span', {
      'data-icon': name,
      'data-color': typeof color === 'string' ? color : '',
      'data-size': size,
    }),
}));
vi.mock('../../play-drawer/AngleSelectorSheet', () => ({
  AngleSelectorSheet: ({ visible }: { visible: boolean }) =>
    visible ? createElement('div', { 'data-angle-selector': 'true' }) : null,
}));
vi.mock('../../user-drawer/UserAvatarToolbarAction', () => ({
  UserAvatarToolbarAction: ({ variant }: { variant: 'glass' | 'material' }) =>
    createElement('button', { 'data-pressable': 'ariaLabels.userMenu', 'data-avatar-variant': variant }),
}));
// The onboarding reveal badge pulls in reanimated/paper through BoardToolbarAction;
// stub it so this layout suite stays free of the native animation runtime.
vi.mock('../../Badge', () => ({ Badge: () => createElement('span', { 'data-badge-dot': 'true' }) }));

import { CollapsingTopChrome } from '../CollapsingTopChrome';
import { createScrollEdgeBackdrop } from '../../../hooks/use-scroll-edge-backdrop';

function makeProps(over: Partial<Parameters<typeof CollapsingTopChrome>[0]> = {}) {
  return {
    canCreate: false,
    onCreate: vi.fn(),
    createAccessibilityLabel: 'create.label',
    materialTitle: 'Discover',
    onOpenBoardSwitcher: vi.fn(),
    onHeightChange: vi.fn(),
    ...over,
  };
}

const createAction = (root: HTMLElement) =>
  root.querySelector('[data-pressable="create.label"]') as HTMLButtonElement | null;
const lightbulb = (root: HTMLElement) =>
  (root.querySelector('[data-pressable="ble.connectBoard"]') ??
    root.querySelector('[data-pressable="lightControl.disconnect"]')) as HTMLButtonElement | null;
// The board control is the right-toolbar glyph whose VoiceOver label is the full
// board label (e.g. "Display:kilter • M • 40°"), so the '•' marker finds it.
const boardAction = (root: HTMLElement) =>
  root.querySelector('[data-capsule]:not([data-capsule=""])') as HTMLButtonElement | null;

const board: BoardFields = {
  name: '',
  angle: 40,
  boardType: 'kilter',
  sizeName: 'M',
  layoutName: 'Kilter Layout',
  layoutId: 1,
  isAngleAdjustable: true,
};

describe('CollapsingTopChrome', () => {
  it('passes disclosed controls together with the reserved native controls', () => {
    ctrl.nativeHeader = true;
    const { container } = render(
      <CollapsingTopChrome {...makeProps()}>
        <span>Persistent filters</span>
        <button>Grade row</button>
      </CollapsingTopChrome>,
    );
    expect(container.querySelector('[data-native-controls]')?.textContent).toBe('Persistent filtersGrade row');
  });

  it('reserves the actual native action widths as controls are added or removed', () => {
    ctrl.nativeHeader = true;
    const { rerender } = render(<CollapsingTopChrome {...makeProps()} />);
    expect(ctrl.nativeCenterActionWidths).toEqual({ leading: 38, trailing: 0 });
    ctrl.board = board;
    rerender(<CollapsingTopChrome {...makeProps({ canCreate: true })} />);
    // UIKit's 38pt bar slots: avatar + create, then angle + board.
    expect(ctrl.nativeCenterActionWidths).toEqual({ leading: 76, trailing: 76 });
  });

  it.each([
    [true, '21'],
    [false, '24'],
  ])('scales the create glyph to the slot (native header: %s)', (nativeHeader, glyphSize) => {
    ctrl.nativeHeader = nativeHeader;
    const { container } = render(<CollapsingTopChrome {...makeProps({ canCreate: true })} />);
    // The native header's leading group is handed to UIKit, not rendered in place.
    const leading = nativeHeader ? render(<>{ctrl.nativeLeftActions}</>).container : container;
    expect(leading.querySelector('[data-icon="plus"]')?.getAttribute('data-size')).toBe(glyphSize);
  });

  it('speaks the current angle on the Material app-bar angle action too', () => {
    ctrl.variant = 'material';
    ctrl.board = board;
    const { container } = render(<CollapsingTopChrome {...makeProps()} />);
    expect(container.querySelector('[data-appbar-action="mobile.angleSelector.buttonAria"]')?.textContent).toBe('40°');
    expect(container.querySelector('[data-appbar-action="mobile.angleSelector.title"]')).toBeNull();
  });

  it('speaks the current angle on the default angle button', () => {
    ctrl.board = board;
    const { container } = render(<CollapsingTopChrome {...makeProps()} />);
    const angle = container.querySelector('[data-pressable="mobile.angleSelector.buttonAria"]');
    expect(angle?.textContent).toBe('40°');
  });

  it('sizes custom board controls instead of reserving the default angle and board pair', () => {
    ctrl.nativeHeader = true;
    ctrl.board = board;
    render(
      <CollapsingTopChrome
        {...makeProps({ boardControls: { content: <button>List options</button>, actionCount: 1 } })}
      />,
    );
    expect(ctrl.nativeCenterActionWidths).toEqual({ leading: 38, trailing: 38 });
  });

  it('replaces the floating board and angle pair with the supplied controls', () => {
    ctrl.board = board;
    const { container, getByRole } = render(
      <CollapsingTopChrome
        {...makeProps({ boardControls: { content: <button>List options</button>, actionCount: 1 } })}
      />,
    );
    expect(getByRole('button', { name: 'List options' })).not.toBeNull();
    expect(boardAction(container)).toBeNull();
    expect(container.querySelector('[data-pressable="mobile.angleSelector.buttonAria"]')).toBeNull();
  });

  beforeEach(() => {
    ctrl.board = null;
    ctrl.bluetooth = null;
    ctrl.variant = 'liquidGlass';
    ctrl.nativeHeader = false;
    ctrl.nativeScrollEdge = undefined;
    ctrl.nativeCenterActionWidths = undefined;
    ctrl.nativeCenterItemSides = undefined;
    ctrl.nativeLeftActions = undefined;
    ctrl.nativeBarItems = false;
    ctrl.onRail = false;
    ctrl.nativeLeftItems = null;
    ctrl.nativeRightItems = null;
    ctrl.nativeRightActions = undefined;
    ctrl.climbListCreateRow = null;
    ctrl.frameWidth = 402;
    ctrl.windowWidth = 402;
    ctrl.isPad = false;
    ctrl.widthClass = 'compact';
    ctrl.anglePickerOpenChange = null;
    ctrl.openBoardControls.mockClear();
    haptics.light.mockClear();
  });

  it('keeps the current climb in the native center and only search below it', () => {
    ctrl.nativeHeader = true;
    const onOpenClimb = vi.fn();
    const { container, getByRole } = render(
      <CollapsingTopChrome
        {...makeProps({
          centerContent: (
            <button aria-label="On the wall: Fugue state" onClick={onOpenClimb}>
              Fugue state
            </button>
          ),
        })}
      >
        <span>Search</span>
      </CollapsingTopChrome>,
    );

    const climbButton = getByRole('button', { name: 'On the wall: Fugue state' });
    expect(container.querySelector('[data-native-center]')?.contains(climbButton)).toBe(true);
    expect(container.querySelector('[data-native-controls]')?.textContent).toBe('Search');
    expect(container.querySelectorAll('button')).toHaveLength(1);
    fireEvent.click(climbButton);
    expect(onOpenClimb).toHaveBeenCalledOnce();
  });

  it("hands the native header the screen's scroll-edge store, untouched", () => {
    ctrl.nativeHeader = true;
    const scrollEdge = createScrollEdgeBackdrop();
    const { rerender } = render(
      <CollapsingTopChrome {...makeProps({ scrollEdge })}>
        <span>Filter chips</span>
      </CollapsingTopChrome>,
    );
    expect(ctrl.nativeScrollEdge).toBe(scrollEdge);

    rerender(
      <CollapsingTopChrome {...makeProps()}>
        <span>Filter chips</span>
      </CollapsingTopChrome>,
    );
    expect(ctrl.nativeScrollEdge).toBeUndefined();
  });

  it('renders the board glyph for the active board, labelled with the board', () => {
    ctrl.board = board;
    const { container } = render(<CollapsingTopChrome {...makeProps()} />);
    expect(boardAction(container)?.getAttribute('data-capsule')).toBe('Display:kilter • M • 40°');
    // It's a glyph (the boards icon), not the old centred text pill.
    expect(boardAction(container)?.querySelector('[data-icon="boards"]')).not.toBeNull();
  });

  it('renders no board glyph when there is no active board', () => {
    const { container } = render(<CollapsingTopChrome {...makeProps()} />);
    expect(boardAction(container)).toBeNull();
  });

  it('opens the board switcher when the board glyph is pressed', () => {
    ctrl.board = board;
    const onOpenBoardSwitcher = vi.fn();
    const { container } = render(<CollapsingTopChrome {...makeProps({ onOpenBoardSwitcher })} />);
    fireEvent.click(boardAction(container)!);
    expect(onOpenBoardSwitcher).toHaveBeenCalledTimes(1);
  });

  it('gates the create action on canCreate and fires onCreate with its label', () => {
    ctrl.board = board;
    const onCreate = vi.fn();
    const { container, rerender } = render(<CollapsingTopChrome {...makeProps({ canCreate: false, onCreate })} />);
    expect(createAction(container)).toBeNull();
    rerender(<CollapsingTopChrome {...makeProps({ canCreate: true, onCreate })} />);
    fireEvent.click(createAction(container)!);
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('shows the lightbulb only when bluetooth is available', () => {
    ctrl.board = board;
    const { container, rerender } = render(<CollapsingTopChrome {...makeProps()} />);
    expect(lightbulb(container)).toBeNull();

    ctrl.bluetooth = {
      isConnected: true,
      connect: vi.fn(),
      disconnect: vi.fn().mockResolvedValue(undefined),
      armUndoWallChangeToast: vi.fn(),
    };
    rerender(<CollapsingTopChrome {...makeProps()} />);
    expect(lightbulb(container)).not.toBeNull();
    expect(container.querySelector('[data-icon="lightbulb.fill"]')?.getAttribute('data-color')).toBe('#FF9500');
  });

  it('hides the lightbulb when hideLight is set, even with bluetooth available', () => {
    ctrl.board = board;
    ctrl.bluetooth = {
      isConnected: true,
      connect: vi.fn(),
      disconnect: vi.fn().mockResolvedValue(undefined),
      armUndoWallChangeToast: vi.fn(),
    };
    const { container } = render(<CollapsingTopChrome {...makeProps({ hideLight: true })} />);
    expect(lightbulb(container)).toBeNull();
  });

  it('docks a leading action in the left island', () => {
    ctrl.board = board;
    const { container } = render(
      <CollapsingTopChrome
        {...makeProps({
          leadingAction: createElement('button', { 'data-leading': 'invite' }),
          leadingActionCount: 1,
        })}
      />,
    );
    expect(container.querySelector('[data-leading="invite"]')).not.toBeNull();
  });

  it('widens the right island for a multi-slot trailing action (trailingActionCount)', () => {
    const { container } = render(
      <CollapsingTopChrome
        {...makeProps({
          trailingAction: createElement('button', { 'data-trailing': 'stop' }),
          trailingActionCount: 2,
        })}
      />,
    );
    // The two-slot count widens the right toolbar past zero, so the Stop pill renders.
    expect(container.querySelector('[data-trailing="stop"]')).not.toBeNull();
  });

  it('respects an explicit trailingActionCount of 0 (the ?? guard, not ||)', () => {
    const { container } = render(
      <CollapsingTopChrome
        {...makeProps({
          trailingAction: createElement('button', { 'data-trailing': 'stop' }),
          trailingActionCount: 0,
        })}
      />,
    );
    // A `||` instead of `??` would let the phantom element widen the toolbar to one
    // slot and render; `??` honours the explicit 0, so the right island stays empty.
    expect(container.querySelector('[data-trailing="stop"]')).toBeNull();
  });

  it('renders the children slot (e.g. the search row)', () => {
    const { container } = render(
      <CollapsingTopChrome {...makeProps()}>
        {createElement('div', { 'data-testid': 'search-row' })}
      </CollapsingTopChrome>,
    );
    expect(container.querySelector('[data-testid="search-row"]')).not.toBeNull();
  });

  it('reports its measured height through onHeightChange', () => {
    const onHeightChange = vi.fn();
    const { container } = render(<CollapsingTopChrome {...makeProps({ onHeightChange })} />);
    fireEvent.click(container.querySelector('[data-has-layout="true"]') as HTMLElement);
    expect(onHeightChange).toHaveBeenCalledWith(64);
  });

  describe('Material variant', () => {
    beforeEach(() => {
      ctrl.variant = 'material';
    });

    it('renders an M3 app bar (avatar + board switcher) instead of the floating glass islands', () => {
      ctrl.board = board;
      const { container } = render(<CollapsingTopChrome {...makeProps()} />);
      // The M3 small app bar replaces the floating glass islands.
      expect(container.querySelector('[data-appbar-header]')).not.toBeNull();
      expect(container.querySelector('[data-avatar-variant="material"]')).not.toBeNull();
      // The board switcher carries the board label (a `•`-bearing PressableSurface)
      // as the subtitle under the screen's title.
      expect(boardAction(container)).not.toBeNull();
      // No floating GlassSurface island on Material.
      expect(container.querySelector('[data-glass]')).toBeNull();
    });

    it('titles the app bar with the screen name over the board', () => {
      ctrl.board = board;
      const { container } = render(<CollapsingTopChrome {...makeProps({ materialTitle: 'Discover' })} />);
      expect(boardAction(container)?.getAttribute('data-capsule')).toMatch(/^Discover, /);
    });

    it('reports the app bar height through onHeightChange', () => {
      const onHeightChange = vi.fn();
      const { container } = render(<CollapsingTopChrome {...makeProps({ onHeightChange })} />);
      fireEvent.click(container.querySelector('[data-has-layout="true"]') as HTMLElement);
      expect(onHeightChange).toHaveBeenCalledWith(64);
    });
  });

  describe('native bar items (iOS 26 iPhone and iPad)', () => {
    beforeEach(() => {
      ctrl.nativeHeader = true;
      ctrl.nativeBarItems = true;
    });

    const labels = (items: BarItemStandIn[] | null) => items?.map((item) => item.label ?? item.type) ?? null;
    const connected = () => ({
      isConnected: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      armUndoWallChangeToast: vi.fn(),
    });
    const climbList = { onOpenHistory: vi.fn(), badge: false };

    const angleButton = (root: HTMLElement) =>
      root.querySelector('[data-pressable="mobile.angleSelector.buttonAria"]') as HTMLElement | null;
    const leadingIsland = () => render(<>{ctrl.nativeLeftActions}</>).container;
    const trailingIsland = () => render(<>{ctrl.nativeRightActions}</>).container;

    describe('in an iPhone horizontal bar', () => {
      it('puts the glass 40° beside the avatar, with + after it on Discover, and the board and bulb in a matching island', () => {
        ctrl.board = board;
        ctrl.bluetooth = connected();
        const { container } = render(<CollapsingTopChrome {...makeProps({ canCreate: true })} />);
        expect(ctrl.nativeLeftItems).toBeNull();
        const leading = leadingIsland();
        expect(leading.querySelector('[data-pressable="ariaLabels.userMenu"]')).not.toBeNull();
        expect(angleButton(leading)).not.toBeNull();
        expect(createAction(leading)).not.toBeNull();
        // The trailing group is a glass island of the same 38pt slots, not native items.
        expect(ctrl.nativeRightItems).toBeNull();
        const trailing = trailingIsland();
        expect(boardAction(trailing)).not.toBeNull();
        expect(lightbulb(trailing)).not.toBeNull();
        expect(angleButton(trailing)).toBeNull();
        // The glass angle owns its picker; the native item's is not mounted.
        expect(container.querySelector('[data-native-angle-picker]')).toBeNull();
        expect(ctrl.nativeCenterItemSides).toEqual({ leading: { customSlots: 3 }, trailing: { customSlots: 2 } });
      });

      it('moves + into ⋯ on Climbs, so two 38pt slots sit each side of the capsule (#7281)', () => {
        ctrl.board = board;
        const onCreate = vi.fn();
        render(
          <CollapsingTopChrome
            {...makeProps({ canCreate: true, onCreate, hideLight: true, climbListBarActions: climbList })}
            centerContent={<button>On the wall</button>}
          />,
        );
        const leading = leadingIsland();
        expect(angleButton(leading)).not.toBeNull();
        expect(createAction(leading)).toBeNull();
        const actions = trailingIsland().querySelector('[data-climb-list-actions]') as HTMLElement;
        expect(actions.getAttribute('data-show-angle')).toBe('false');
        const createRow = actions.querySelector('[data-create-row]') as HTMLElement;
        expect(createRow.getAttribute('data-create-row')).toBe('create.label');
        fireEvent.click(createRow);
        expect(onCreate).toHaveBeenCalledTimes(1);
        expect(ctrl.nativeRightItems).toBeNull();
        expect(ctrl.nativeCenterItemSides).toEqual({ leading: { customSlots: 2 }, trailing: { customSlots: 2 } });
      });

      it('gives a fixed-angle board the angle slot back', () => {
        ctrl.board = { ...board, isAngleAdjustable: false };
        render(
          <CollapsingTopChrome {...makeProps({ canCreate: true, hideLight: true, climbListBarActions: climbList })} />,
        );
        expect(angleButton(leadingIsland())).toBeNull();
        expect(ctrl.nativeCenterItemSides).toEqual({ leading: { customSlots: 1 }, trailing: { customSlots: 2 } });
      });

      it("keeps the glass bulb's long press to Board controls in the trailing island", () => {
        ctrl.board = board;
        ctrl.bluetooth = connected();
        render(<CollapsingTopChrome {...makeProps()} />);
        const bulbButton = trailingIsland().querySelector('[data-pressable="lightControl.disconnect"]') as HTMLElement;
        fireEvent.contextMenu(bulbButton);
        expect(ctrl.openBoardControls).toHaveBeenCalledWith(expect.objectContaining({ surface: 'toolbar' }));
      });

      it("anchors the showcase callout on the island's own history, with no native anchor", () => {
        ctrl.board = board;
        const { container } = render(
          <CollapsingTopChrome
            {...makeProps({ hideLight: true, climbListBarActions: climbList, anchorBoardButton: true })}
          />,
        );
        const actions = trailingIsland().querySelector('[data-climb-list-actions]') as HTMLElement;
        expect(actions.getAttribute('data-showcase-anchor')).toBe('true');
        expect(container.querySelector('[data-native-anchor]')).toBeNull();
      });
    });

    describe('on a compact-width iPad (Split View under 700pt)', () => {
      beforeEach(() => {
        ctrl.isPad = true;
        ctrl.widthClass = 'compact';
        ctrl.frameWidth = 507;
        ctrl.windowWidth = 507;
      });

      it('keeps native items trailing, with Create a climb first in ⋯ and the glass 40° leading', () => {
        ctrl.board = board;
        render(
          <CollapsingTopChrome {...makeProps({ canCreate: true, hideLight: true, climbListBarActions: climbList })} />,
        );
        expect(labels(ctrl.nativeRightItems)).toEqual(['history', 'list-menu']);
        expect(ctrl.climbListCreateRow).toMatchObject({ label: 'create.label' });
        const leading = leadingIsland();
        expect(angleButton(leading)).not.toBeNull();
        expect(createAction(leading)).toBeNull();
        expect(ctrl.nativeCenterItemSides).toEqual({
          leading: { customSlots: 2 },
          trailing: { nativeItems: 2, titleItems: 0 },
        });
      });
    });

    describe('on a regular-width iPad', () => {
      beforeEach(() => {
        ctrl.isPad = true;
        ctrl.widthClass = 'regular';
        // iPad Pro 11" landscape: a 1210pt window, 930pt of it the content column beside the sidebar.
        ctrl.windowWidth = 1210;
        ctrl.frameWidth = 930;
      });

      it('keeps + and the glass 40° (its popover anchor) in the leading island, native history and ⋯ trailing', () => {
        ctrl.board = board;
        const { container } = render(
          <CollapsingTopChrome {...makeProps({ canCreate: true, hideLight: true, climbListBarActions: climbList })} />,
        );
        const leading = leadingIsland();
        expect(angleButton(leading)).not.toBeNull();
        expect(createAction(leading)).not.toBeNull();
        expect(ctrl.climbListCreateRow).toBeNull();
        expect(labels(ctrl.nativeRightItems)).toEqual(['history', 'list-menu']);
        expect(container.querySelector('[data-native-angle-picker]')).toBeNull();
        expect(ctrl.nativeCenterItemSides).toEqual({
          leading: { customSlots: 3 },
          trailing: { nativeItems: 2, titleItems: 0 },
        });
      });

      it('anchors the showcase callout on the native history item, second from the end', () => {
        ctrl.board = board;
        const { container } = render(
          <CollapsingTopChrome
            {...makeProps({ hideLight: true, climbListBarActions: climbList, anchorBoardButton: true })}
          />,
        );
        const anchor = container.querySelector('[data-native-anchor="board-history-button"]');
        expect(anchor?.getAttribute('data-position-from-end')).toBe('1');
      });

      it('keeps the board switcher native and the glass bulb last on Discover', () => {
        ctrl.board = board;
        ctrl.bluetooth = connected();
        render(<CollapsingTopChrome {...makeProps({ canCreate: true })} />);
        expect(labels(ctrl.nativeRightItems)).toEqual(['board', 'custom']);
      });

      it('uses native items alone for a fixed-angle board', () => {
        ctrl.board = { ...board, isAngleAdjustable: false };
        render(<CollapsingTopChrome {...makeProps({ hideLight: true, climbListBarActions: climbList })} />);
        expect(labels(ctrl.nativeRightItems)).toEqual(['history', 'list-menu']);
        expect(angleButton(leadingIsland())).toBeNull();
      });
    });

    describe('on the iPhone Duo rail', () => {
      beforeEach(() => {
        ctrl.onRail = true;
      });

      it('hands UIKit every action as a native item, the bulb included', () => {
        ctrl.board = board;
        ctrl.bluetooth = connected();
        render(<CollapsingTopChrome {...makeProps({ canCreate: true })} />);
        expect(labels(ctrl.nativeLeftItems)).toEqual(['account', 'create.label']);
        expect(labels(ctrl.nativeRightItems)).toEqual(['40°', 'board', 'lightbulb']);
        // The symbol items move to the rail; the title-only angle stays beside the capsule.
        expect(ctrl.nativeCenterItemSides).toEqual({
          leading: {},
          trailing: { nativeItems: 1, titleItems: 1 },
        });
      });

      it('gives + an SF Symbol, its label and the highest visibility priority, and fires onCreate', () => {
        const onCreate = vi.fn();
        render(<CollapsingTopChrome {...makeProps({ canCreate: true, onCreate })} />);
        const create = ctrl.nativeLeftItems?.[1];
        expect(create).toMatchObject({
          type: 'button',
          label: 'create.label',
          icon: { type: 'sfSymbol', name: 'plus' },
          visibilityPriority: 'high',
        });
        create?.onPress?.();
        expect(onCreate).toHaveBeenCalledTimes(1);
      });

      it('leaves out + without canCreate and the bulb when hideLight is set', () => {
        ctrl.bluetooth = connected();
        render(<CollapsingTopChrome {...makeProps({ hideLight: true })} />);
        expect(labels(ctrl.nativeLeftItems)).toEqual(['account']);
        expect(ctrl.nativeRightItems).toBeNull();
      });

      it("keeps an open picker's trigger through a move onto the rail until the picker closes itself", () => {
        ctrl.onRail = false;
        ctrl.board = board;
        const props = makeProps({ canCreate: true, hideLight: true, climbListBarActions: climbList });
        const { rerender } = render(<CollapsingTopChrome {...props} />);
        expect(angleButton(leadingIsland())).not.toBeNull();
        act(() => ctrl.anglePickerOpenChange?.(true));
        // The Duo moves to the rail while the sheet is up: the bar, and its glass angle, stay.
        ctrl.onRail = true;
        rerender(<CollapsingTopChrome {...props} />);
        expect(ctrl.nativeLeftItems).toBeNull();
        expect(angleButton(leadingIsland())).not.toBeNull();
        // The sheet closes; only then does the rail take over, with the native title item.
        act(() => ctrl.anglePickerOpenChange?.(false));
        expect(labels(ctrl.nativeLeftItems)).toEqual(['account']);
        expect(labels(ctrl.nativeRightItems)).toEqual(['40°', 'history', 'list-menu']);
      });

      it('moves + into ⋯ on Climbs, so the rail items stay clear of the tab bar', () => {
        ctrl.board = board;
        const onCreate = vi.fn();
        render(
          <CollapsingTopChrome
            {...makeProps({ canCreate: true, onCreate, hideLight: true, climbListBarActions: climbList })}
          />,
        );
        expect(labels(ctrl.nativeLeftItems)).toEqual(['account']);
        expect(labels(ctrl.nativeRightItems)).toEqual(['40°', 'history', 'list-menu']);
        expect(ctrl.climbListCreateRow).toMatchObject({ label: 'create.label' });
        ctrl.climbListCreateRow?.onPress();
        expect(onCreate).toHaveBeenCalledTimes(1);
      });

      it('reserves the angle beside the capsule, and logs no rail history anchor', () => {
        ctrl.frameWidth = 375;
        ctrl.board = board;
        const { container } = render(
          <CollapsingTopChrome
            {...makeProps({ hideLight: true, climbListBarActions: climbList, anchorBoardButton: true })}
            centerContent={<button>On the wall</button>}
          />,
        );
        expect(labels(ctrl.nativeRightItems)).toEqual(['40°', 'history', 'list-menu']);
        expect(ctrl.nativeCenterItemSides).toEqual({
          leading: {},
          trailing: { nativeItems: 1, titleItems: 1 },
        });
        expect(container.querySelector('[data-native-anchor]')).toBeNull();
      });

      it('gives a fixed-angle board the full bar width beside the rail', () => {
        ctrl.board = { ...board, isAngleAdjustable: false };
        render(
          <CollapsingTopChrome
            {...makeProps({ hideLight: true, climbListBarActions: climbList })}
            centerContent={<button>On the wall</button>}
          />,
        );

        expect(labels(ctrl.nativeRightItems)).toEqual(['history', 'list-menu']);
        expect(ctrl.nativeCenterItemSides).toEqual({ leading: {}, trailing: {} });
      });
    });

    it('keeps an interactive centre capsule as a custom view', () => {
      const { getByRole } = render(
        <CollapsingTopChrome {...makeProps({ centerContent: <button>On the wall</button> })} />,
      );
      expect(getByRole('button', { name: 'On the wall' })).toBeTruthy();
    });
  });
});
