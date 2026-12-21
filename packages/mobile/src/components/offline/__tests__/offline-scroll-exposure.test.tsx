// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, fireEvent, waitFor } from '@testing-library/react';
import { createElement, useImperativeHandle, type ComponentProps, type ReactNode, type Ref } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { CreateDrawer } from '../../create-climb/CreateDrawer';
import { ClimbsView } from '../../climbs/ClimbsView';
import { climbListThumbnailSize } from '../../climb-list-thumbnail-metrics';
import { OfflineCatalogCta } from '../OfflineCatalogCta';

const native = vi.hoisted(() => ({
  top: 800,
  route: {},
  clipHeight: 460,
  resizeClip: () => {},
  measured: vi.fn(),
  track: vi.fn(),
}));

// Native scroll changes window coordinates without firing onLayout on the offer.
// The card / list viewport is smaller than the screen.
type ViewProps = {
  ref?: Ref<unknown>;
  children?: ReactNode;
  testID?: string;
  onScroll?: () => void;
  onLayout?: () => void;
};
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
  Dimensions: { get: () => ({ width: 320, height: 720 }) },
  useWindowDimensions: () => ({ width: 320, height: 720 }),
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  View: ({ ref, children, testID, onScroll, onLayout }: ViewProps) => {
    if (ref && !testID && onLayout) {
      native.resizeClip = onLayout;
    }
    useImperativeHandle(ref, () => ({
      measureInWindow: (report: (...bounds: number[]) => void) => {
        if (testID === 'create-heatmap-download' || testID === 'offline-catalog-cta') {
          native.measured();
          report(0, native.top, 320, 40);
        } else {
          report(0, 80, 320, native.clipHeight);
        }
      },
    }));
    return createElement('div', { 'data-testid': testID, onScroll }, children);
  },
}));
vi.mock('react-native-gesture-handler', async () => {
  const { View } = (await import('react-native')) as unknown as { View: (props: ViewProps) => ReactNode };
  return {
    GestureHandlerRootView: View,
    ScrollView: ({ children, onScroll, ref }: ViewProps) =>
      createElement(View, { testID: 'editor-scroll', onScroll, ref }, children),
  };
});
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ onScroll, ListEmptyComponent }: { onScroll?: () => void; ListEmptyComponent: ReactNode }) =>
    createElement('div', { 'data-testid': 'climbs-scroll', onScroll }, ListEmptyComponent),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 0 }) }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../../hooks/use-keyboard-height', () => ({ useKeyboardHeight: () => 0 }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: {}, borderRadius: { lg: 12 }, opacity: { disabled: 0.5 } }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({}) }));
vi.mock('../../../lib/spray/use-spray-wall-is-public', () => ({ useSprayWallIsPublic: () => false }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../ble/BleControlSheetHost', () => ({ BleControlSheetHost: () => null }));
vi.mock('../../board/HeatmapOverlay', () => ({ HeatmapOverlay: () => null, useHeatLayer: () => ({}) }));
vi.mock('../../board/HeatmapLegend', () => ({ HeatmapLegend: () => null }));
vi.mock('../../create-climb/CreateDrawerActionBar', () => ({
  CreateDrawerActionBar: ({ heatmapLine }: { heatmapLine: ReactNode }) => heatmapLine,
}));
vi.mock('../../create-climb/use-create-my-climbs-placement', () => ({
  useCreateMyClimbsPlacement: () => ({ myClimbsHeight: 0 }),
}));
vi.mock('../../create-climb/use-authoring-wall-lights', () => ({ useAuthoringWallLights: () => ({}) }));
vi.mock('../../create-climb/CreateWallButton', () => ({ CreateWallButton: () => null }));
vi.mock('../../create-climb/AccessibleHoldList', () => ({ AccessibleHoldList: () => null }));
vi.mock('../../create-climb/InteractiveCreateBoard', () => ({ InteractiveCreateBoard: () => null }));
vi.mock('../../create-climb/CreateDrawerHeader', () => ({ CreateDrawerHeader: () => null }));
vi.mock('../../create-climb/CreateAddHoldsRow', () => ({ CreateAddHoldsRow: () => null }));
vi.mock('../../create-climb/CreateDetailsStep', () => ({ CreateDetailsStep: () => null }));
vi.mock('../../create-climb/CreateSaveSheet', () => ({ CreateSaveSheet: () => null }));
vi.mock('../../create-climb/CreateMyClimbsShelf', () => ({ CreateMyClimbsShelf: () => null }));
vi.mock('../../create-climb/CreateRoutePlaybackSlot', () => ({ CreateRoutePlaybackSlot: () => null }));
vi.mock('../../create-climb/LostHoldGhostLayer', () => ({ LostHoldGhostLayer: () => null }));
vi.mock('../../create-climb/InlineConfirmBanner', () => ({ InlineConfirmBanner: () => null }));
vi.mock('../../create-climb/DuplicateBanner', () => ({ DuplicateBanner: () => null }));

vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => native.route }));
vi.mock('../../../lib/auth-store', () => ({
  subscribeAuthCredentialGenerationChanges: () => () => {},
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/analytics', () => ({ track: native.track }));
vi.mock('../../../offline/use-confirm-board-download', () => ({ useConfirmBoardDownload: () => ({}) }));
vi.mock('../../../offline/use-downloaded-scope-keys', () => ({ useDownloadedScopeKeys: () => ({}) }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useOfflineDownloadsEnabled: () => true }));
vi.mock('../../../settings', () => ({
  offlineBoardKeyForBoard: () => 'tension:8:25',
  useSetting: (key: string) => [key === 'syncEnabledBoards' ? [] : false],
}));
vi.mock('../../../lib/offline-nudges/nudge-storage', async () => {
  const { emptyNudgeState } = await import('../../../lib/offline-nudges/nudge-policy');
  return { loadNudgeState: async () => emptyNudgeState(), updateNudgeState: async () => {} };
});

const board = { uuid: 'garage', name: 'Gym wall', boardType: 'tension', layoutId: 8, sizeId: 25 } as UserBoard;
const drawer = {
  board: { boardName: 'tension', layoutId: 8, sizeId: 25, setIds: '1', angle: 40 },
  boardHolds: { holdTargets: [], boardWidth: 650, boardHeight: 1000 },
  controller: { name: 'New climb', wallControl: {}, litUpHoldsMap: {}, frameCount: 1, currentFrameIndex: 0 },
  myClimbs: { visible: false },
  presentation: 'card',
  heatmap: { active: true, status: 'download', downloadBoard: board },
} as unknown as ComponentProps<typeof CreateDrawer>;

beforeEach(() => {
  vi.clearAllMocks();
  native.route = {};
  native.clipHeight = 460;
  native.resizeClip = () => {};
  native.top = 800;
});
afterEach(cleanup);

async function scrollIntoView(scroll: HTMLElement, surface: string) {
  await waitFor(() => expect(native.measured).toHaveBeenCalled());
  expect(native.track).not.toHaveBeenCalled();
  native.top = 560;
  fireEvent.scroll(scroll);
  expect(native.track).not.toHaveBeenCalled();
  native.top = 300;
  fireEvent.scroll(scroll);
  fireEvent.scroll(scroll);
  expect(native.track).toHaveBeenCalledTimes(1);
  expect(native.track).toHaveBeenCalledWith(SHARED_EVENTS.OfflineNudgeShown, expect.objectContaining({ surface }));
}

describe('offline offers below the fold', () => {
  it('counts the heatmap line after scrolling the editor, without tapping', async () => {
    const rendered = render(<CreateDrawer {...drawer} step="board" />);
    await scrollIntoView(rendered.getByTestId('editor-scroll'), 'hold_heatmap');
  });

  it('does not count the board behind Details', async () => {
    native.top = 300;
    const rendered = render(<CreateDrawer {...drawer} step="details" />);
    expect(rendered.queryByTestId('create-heatmap-download')).toBeNull();
    rendered.rerender(<CreateDrawer {...drawer} step="board" />);
    await waitFor(() => expect(native.track).toHaveBeenCalledTimes(1));
  });

  it('counts the stationary catalog offer when the list grows after keyboard dismissal', async () => {
    native.top = 560;
    const onClipLayout = vi.fn();
    render(
      <ClimbsView
        thumbnailSize={climbListThumbnailSize(1)}
        onClipLayout={onClipLayout}
        listProps={{ data: [], renderItem: () => null, ListEmptyComponent: <OfflineCatalogCta board={board} /> }}
      />,
    );
    await waitFor(() => expect(native.measured).toHaveBeenCalled());
    expect(native.track).not.toHaveBeenCalled();
    native.clipHeight = 600;
    act(() => native.resizeClip());
    expect(onClipLayout).toHaveBeenCalledTimes(1);
    expect(native.track).toHaveBeenCalledTimes(1);
  });

  it('counts the catalog offer in an empty list and preserves the original scroll handler', async () => {
    const onScroll = vi.fn();
    const rendered = render(
      <ClimbsView
        thumbnailSize={climbListThumbnailSize(1)}
        listProps={{
          data: [],
          renderItem: () => null,
          onScroll,
          ListEmptyComponent: <OfflineCatalogCta board={board} />,
        }}
      />,
    );
    await scrollIntoView(rendered.getByTestId('climbs-scroll'), 'no_catalog');
    expect(onScroll).toHaveBeenCalledTimes(3);
  });
});
