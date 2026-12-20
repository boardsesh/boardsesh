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
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement, useEffect, type ReactNode, type RefObject } from 'react';
import type { CreateBoardControls } from '../InteractiveCreateBoard';

// One spy standing in for the board's zoom handle, so the drawer's auto-resets
// can be asserted without a real gesture stack.
const resetZoomSpy = vi.hoisted(() => vi.fn());
// The transport's seek, so the frame-navigation path can be driven end to end.
const seekSpy = vi.hoisted(() => vi.fn());

type ViewMockProps = { children?: ReactNode; onLayout?: unknown; testID?: string };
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
  View: ({ children }: ViewMockProps) => createElement('div', null, children),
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
// The drawer scrolls in RNGH's own ScrollView (so the board's pinch can declare
// a relation with it), so the real RNGH module is in this file's import graph.
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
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

// Publishes the handle the drawer calls, the same way the real board's
// useImperativeHandle does.
// The heat layer pulls in the native renderer hook and the download flow; the
// drawer's own layout is what these cases are about.
vi.mock('../../board/HeatmapOverlay', () => ({
  HeatmapOverlay: () => null,
  useHeatLayer: () => ({ cells: [], codeColors: {}, legend: { kind: 'count', edgeValues: [], total: 0 } }),
}));
vi.mock('../../board/HeatmapLegend', () => ({ HeatmapLegend: () => null }));
vi.mock('../../board/HeatmapDownloadLine', () => ({ HeatmapDownloadLine: () => null }));
vi.mock('../InteractiveCreateBoard', () => ({
  InteractiveCreateBoard: ({ controlRef }: { controlRef?: RefObject<CreateBoardControls | null> }) => {
    useEffect(() => {
      if (controlRef) {
        controlRef.current = { resetZoom: resetZoomSpy };
      }
    }, [controlRef]);
    return createElement('div', { 'data-node': 'board' });
  },
}));
// "Start a new climb" moved off the action bar into the header's overflow menu,
// so the button that stands in for it lives on the header mock now.
vi.mock('../CreateDrawerHeader', () => ({
  CreateDrawerHeader: ({ onSelectOverflowAction }: { onSelectOverflowAction?: (action: string) => void }) =>
    createElement('button', { 'data-new-climb': 'true', onClick: () => onSelectOverflowAction?.('newClimb') }),
}));
vi.mock('../CreateDrawerActionBar', () => ({
  CreateDrawerActionBar: () => createElement('div', { 'data-node': 'action-bar' }),
}));
// The lost-hold ring layer draws through react-native-svg and has its own suite.
vi.mock('../LostHoldGhostLayer', () => ({ LostHoldGhostLayer: () => null }));
vi.mock('../InlineConfirmBanner', () => ({
  InlineConfirmBanner: ({ onConfirm }: { onConfirm?: () => void }) =>
    createElement('button', { 'data-confirm-new': 'true', onClick: onConfirm }),
}));
vi.mock('../DuplicateBanner', () => ({ DuplicateBanner: () => createElement('div') }));
// Stands in for the route slot, exposing its seek so the transport path — the
// only frame navigation left, now that the action bar's stepper is gone — can be
// driven from here. The real one mounts PlaybackControls (Reanimated, a
// GestureDetector) at 2+ frames.
type SlotMockProps = { playback?: { seek: (index: number) => void } };
vi.mock('../CreateRoutePlaybackSlot', () => ({
  CreateRoutePlaybackSlot: ({ playback }: SlotMockProps) =>
    createElement('button', { 'data-seek': 'true', onClick: () => playback?.seek(1) }),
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

function makeController(overrides: Record<string, unknown> = {}): Controller {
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
      onPress: vi.fn(),
      controlsVisible: false,
      closeControls: vi.fn(),
      controlClimbTarget: null,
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
      seek: seekSpy,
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
    blankClimbEpoch: 0,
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

const onOpenDraft = vi.fn();
const drawer = (controllerOverrides: Record<string, unknown> = {}) =>
  createElement(CreateDrawer, {
    board,
    controller: makeController(controllerOverrides),
    boardHolds,
    onLongPressHold: vi.fn(),
    presentation: 'fullScreen' as const,
    step: 'board' as const,
    onChangeStep: vi.fn(),
    myClimbs,
    onOpenDraft,
    onSeeAllDrafts: vi.fn(),
    onClose: vi.fn(),
    onViewDuplicate: vi.fn(),
  });

/**
 * Zoom is a view of ONE frame of ONE climb. Carrying it across a frame or climb
 * change leaves the climber staring at a magnified corner of something they
 * didn't ask for. Both sibling surfaces already dropped it on these events
 * (SwipeBoardCarousel, PlayDrawer); the create board dropped it on none.
 */
describe('CreateDrawer auto-reset zoom', () => {
  beforeEach(() => {
    resetZoomSpy.mockClear();
    seekSpy.mockClear();
    onOpenDraft.mockClear();
  });

  it('drops the zoom when the frame changes', () => {
    const { rerender } = render(drawer({ frameCount: 2, currentFrameIndex: 0 }));
    resetZoomSpy.mockClear();

    rerender(drawer({ frameCount: 2, currentFrameIndex: 1 }));
    expect(resetZoomSpy).toHaveBeenCalledTimes(1);
  });

  it('drops the zoom when the transport seeks to another frame', () => {
    // The action bar's prev/next stepper is gone — the transport under the board
    // is the only frame navigation left, so the reset has to survive that path.
    const { container, rerender } = render(drawer({ frameCount: 3, currentFrameIndex: 0 }));
    resetZoomSpy.mockClear();

    (container.querySelector('[data-seek="true"]') as HTMLButtonElement).click();
    expect(seekSpy).toHaveBeenCalledWith(1);

    // ...and the controller reports the frame the seek landed on.
    rerender(drawer({ frameCount: 3, currentFrameIndex: 1 }));
    expect(resetZoomSpy).toHaveBeenCalledTimes(1);
  });

  it('drops the zoom when a deleted frame swaps the one under you', () => {
    // DELETE_FRAME clamps, so removing the middle of three leaves the index at
    // 1 pointing at what used to be frame 2. The index alone misses that.
    const { rerender } = render(drawer({ frameCount: 3, currentFrameIndex: 1 }));
    resetZoomSpy.mockClear();

    rerender(drawer({ frameCount: 2, currentFrameIndex: 1 }));
    expect(resetZoomSpy).toHaveBeenCalledTimes(1);
  });

  it('leaves the zoom alone on a re-render that does not change frame', () => {
    const { rerender } = render(drawer({ frameCount: 2, currentFrameIndex: 1 }));
    resetZoomSpy.mockClear();

    rerender(drawer({ frameCount: 2, currentFrameIndex: 1 }));
    expect(resetZoomSpy).not.toHaveBeenCalled();
  });

  it('drops the zoom when a blank climb actually starts', () => {
    const { rerender } = render(drawer({ blankClimbEpoch: 0 }));
    resetZoomSpy.mockClear();

    rerender(drawer({ blankClimbEpoch: 1 }));
    expect(resetZoomSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps the zoom while New Climb is only ASKING to start one', () => {
    // With unsaved work the press raises the confirmation and returns; the
    // epoch does not move until the reset lands. Keying this on the press
    // instead threw away the zoom of a climb the climber then kept.
    const handleNewClimb = vi.fn();
    const { container, rerender } = render(drawer({ handleNewClimb }));
    resetZoomSpy.mockClear();

    (container.querySelector('[data-new-climb="true"]') as HTMLButtonElement).click();
    expect(handleNewClimb).toHaveBeenCalledTimes(1);
    expect(resetZoomSpy).not.toHaveBeenCalled();

    // ...and cancelling leaves it untouched too.
    rerender(drawer({ pendingNewClimb: false, handleNewClimb }));
    expect(resetZoomSpy).not.toHaveBeenCalled();
  });

  it('drops the zoom when a draft is picked on the My climbs shelf', () => {
    render(drawer());
    resetZoomSpy.mockClear();

    const entry = { kind: 'account', key: 'account:draft-1', climb: { uuid: 'draft-1' } };
    act(() => wizard.myClimbsShelf?.onOpenDraft(entry));
    expect(resetZoomSpy).toHaveBeenCalledTimes(1);
    expect(onOpenDraft).toHaveBeenCalledWith(entry);
  });
});
