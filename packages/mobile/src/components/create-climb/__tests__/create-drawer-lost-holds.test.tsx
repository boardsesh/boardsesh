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
vi.mock('../../ble/BleControlSheetHost', () => ({ BleControlSheetHost: () => null }));
vi.mock('../CreateWallButton', () => ({ CreateWallButton: () => null }));
vi.mock('../AccessibleHoldList', () => ({ AccessibleHoldList: () => null }));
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
import { fireEvent, render } from '@testing-library/react';
import { createElement, forwardRef, useImperativeHandle, type ReactNode } from 'react';

// A remix of a climb that lost holds: the drawer hands the board the grey rings
// as tap targets, and holds Save back with a line saying why until the climber
// has tapped every ring away. Harness shared with create-drawer-grade-prompt.

type ViewMockProps = { children?: ReactNode; testID?: string };

vi.mock('react-native', () => ({
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) =>
    createElement('button', { onClick: disabled ? undefined : onPress, 'aria-label': accessibilityLabel }, children),
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
  View: ({ children, testID }: ViewMockProps) => createElement('div', { 'data-testid': testID }, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
  useWindowDimensions: () => ({ width: 405, height: 900 }),
  Platform: { OS: 'ios' },
  Keyboard: { addListener: () => ({ remove: () => undefined }) },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 0 }) }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 48 }));

const scroll = vi.hoisted(() => ({ scrollTo: vi.fn() }));
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  ScrollView: forwardRef(function ScrollViewMock({ children }: { children?: ReactNode }, ref) {
    useImperativeHandle(ref, () => scroll);
    return createElement('div', null, children);
  }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ systemColors: { secondaryBackground: '#221A33' } }),
}));
vi.mock('../../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24 },
}));
vi.mock('../../board/HeatmapOverlay', () => ({
  HeatmapOverlay: () => null,
  useHeatLayer: () => ({ cells: [], codeColors: {}, legend: { kind: 'count', edgeValues: [], total: 0 } }),
}));
vi.mock('../../board/HeatmapLegend', () => ({ HeatmapLegend: () => null }));
vi.mock('../../board/HeatmapDownloadLine', () => ({ HeatmapDownloadLine: () => null }));
const captured = vi.hoisted(() => ({
  board: null as null | Record<string, unknown>,
  actionBar: null as null | Record<string, unknown>,
  header: null as null | Record<string, unknown>,
}));
vi.mock('../InteractiveCreateBoard', () => ({
  InteractiveCreateBoard: (props: Record<string, unknown>) => {
    captured.board = props;
    return createElement('div', { 'data-node': 'board' });
  },
}));
vi.mock('../CreateDrawerHeader', () => ({
  CreateDrawerHeader: (props: Record<string, unknown>) => {
    captured.header = props;
    return createElement('div', { 'data-node': 'header' });
  },
}));
vi.mock('../CreateDrawerActionBar', () => ({
  CreateDrawerActionBar: (props: Record<string, unknown>) => {
    captured.actionBar = props;
    return createElement('div', { 'data-node': 'action-bar' });
  },
}));
// The lost-hold ring layer draws through react-native-svg and has its own suite.
vi.mock('../LostHoldGhostLayer', () => ({ LostHoldGhostLayer: () => null }));
vi.mock('../InlineConfirmBanner', () => ({
  InlineConfirmBanner: () => createElement('div', { 'data-node': 'banner' }),
}));
vi.mock('../DuplicateBanner', () => ({ DuplicateBanner: () => createElement('div', { 'data-node': 'banner' }) }));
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

import type { LostHoldGhostsState } from '../use-lost-hold-ghosts';

const board = { boardName: 'spray' as const, layoutId: 9001, sizeId: 9001, setIds: '1', angle: 25 };
const boardHolds = { holdTargets: [], boardWidth: 650, boardHeight: 1000 };

type Controller = Parameters<typeof CreateDrawer>[0]['controller'];

const controller = {
  wallControl: {
    available: false,
    connected: false,
    pending: false,
    onPress: vi.fn(),
    controlsVisible: false,
    closeControls: vi.fn(),
    controlClimbTarget: null,
  },
  name: 'Old blue remix',
  setName: vi.fn(),
  focusNameSignal: 0,
  litUpHoldsMap: {},
  frameCount: 1,
  currentFrameIndex: 0,
  blankClimbEpoch: 0,
  supportsMultiFrame: true,
  routeMode: false,
  showRouteTransport: false,
  playback: {},
  saveState: 'ready',
  handleSave: vi.fn(),
  publishBlocked: false,
  canSave: true,
  canPublish: true,
  draftStatus: null,
  pendingNewClimb: false,
  publishDuplicateError: null,
  isDraft: false,
} as unknown as Controller;

function drawerWith(lostHolds: Omit<LostHoldGhostsState, 'dismissMissingGhosts'> | undefined) {
  return createElement(CreateDrawer, {
    board,
    controller,
    boardHolds,
    onLongPressHold: vi.fn(),
    presentation: 'fullScreen' as const,
    step: 'board' as const,
    onChangeStep: vi.fn(),
    myClimbs,
    onOpenDraft: vi.fn(),
    onSeeAllDrafts: vi.fn(),
    onClose: vi.fn(),
    onViewDuplicate: vi.fn(),
    lostHolds: lostHolds ? { ...lostHolds, dismissMissingGhosts: vi.fn() } : undefined,
  });
}

const ring = { id: 42, cx: 100, cy: 120, r: 10 };

describe('CreateDrawer with a remix that lost holds', () => {
  it('hands the board the rings, and holds Save back with a reason while any is up', () => {
    const dismissGhost = vi.fn();
    render(drawerWith({ ghosts: [ring], ghostTargets: [ring], dismissGhost }));

    expect(captured.board?.ghostTargets).toEqual([ring]);
    expect(captured.board?.onGhostPress).toBe(dismissGhost);
    expect(captured.header?.climbReady).toBe(false);
    expect(captured.actionBar?.saveBlockedLine).not.toBeNull();
  });

  it('gives Save back once the last ring is tapped away', () => {
    const dismissGhost = vi.fn();
    const { rerender } = render(drawerWith({ ghosts: [ring], ghostTargets: [ring], dismissGhost }));
    rerender(drawerWith({ ghosts: [], ghostTargets: [], dismissGhost }));

    expect(captured.header?.climbReady).toBe(true);
    expect(captured.actionBar?.saveBlockedLine).toBeNull();
  });

  it('leaves Save alone outside a remix', () => {
    render(drawerWith(undefined));
    expect(captured.header?.climbReady).toBe(true);
    expect(captured.actionBar?.saveBlockedLine).toBeNull();
    expect(captured.board?.ghostTargets).toBeUndefined();
  });
});

describe('visible hold-maintenance controls', () => {
  it('restores ordinary status when edit access hides the failed handoff entry', () => {
    const saved = { text: 'saved', tone: 'muted' as const, announce: false, savedReassurance: true };
    const element = drawerWith(undefined);
    const props = { ...element.props, controller: { ...controller, draftStatus: saved }, holdEditorOpenFailed: true };
    const view = render(createElement(CreateDrawer, { ...props, onAddHolds: async () => undefined }));
    expect(captured.header?.status).toBeNull();
    expect(view.getByText('mobile.create.holds.openFailed')).toBeTruthy();
    view.rerender(createElement(CreateDrawer, props));
    expect(captured.header?.status).toBe(saved);
    expect(view.queryByText('mobile.create.holds.openFailed')).toBeNull();
  });

  it('keeps Add holds after the painting tools and outside their height budget', () => {
    const element = drawerWith(undefined);
    const view = render(createElement(CreateDrawer, { ...element.props, onAddHolds: async () => undefined }));
    const addHolds = view.getByRole('button', { name: 'mobile.create.holds.add' });
    const actionBar = view.container.querySelector('[data-node="action-bar"]');
    if (!actionBar) {
      throw new Error('Expected painting tools');
    }
    expect(actionBar.compareDocumentPosition(addHolds) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.container.querySelector('[data-testid="create-drawer-board-block"]')?.contains(addHolds)).toBe(false);
  });

  it('labels the entry and calls it directly from below the painting controls', () => {
    const onAddHolds = vi.fn(async () => {});
    const element = drawerWith(undefined);
    const view = render(createElement(CreateDrawer, { ...element.props, onAddHolds }));
    fireEvent.click(view.getByRole('button', { name: 'mobile.create.holds.add' }));
    expect(onAddHolds).toHaveBeenCalledOnce();
    expect(view.getByText('mobile.create.holds.hint')).toBeTruthy();
  });

  it('explains removed selections and offers one acknowledgement', () => {
    const removeMissingHolds = vi.fn();
    const element = drawerWith(undefined);
    const view = render(
      createElement(CreateDrawer, {
        ...element.props,
        controller: { ...controller, missingHoldCount: 1, removeMissingHolds },
      }),
    );
    expect(captured.header?.climbReady).toBe(false);
    expect(view.getByText('mobile.create.holds.missing')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'mobile.create.holds.removeMissing' }));
    expect(removeMissingHolds).toHaveBeenCalledOnce();
  });
});
