// @vitest-environment jsdom
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
//
// The add-a-wall wizard, mounted (epic #5346, SW-09b).
//
// The pure pieces are covered elsewhere (`resume-draft`, `add-wall-machine`, and
// the native hook in `use-spray-wizard-leave-guard`). What none of them can see
// is the wiring inside the screen, and two guards live only there:
//
//  - the resume question waits for a `mySprayWalls` fetch that SETTLED after
//    this screen mounted. A cached empty list served while a refetch runs would
//    otherwise latch the prompt away and let the flow create a second wall;
//  - every way out hands `confirmLeave` to the native guard, so the swipe, the
//    header X and Android Back all ask the same question;
//  - the header shows the step's way back or out and its forward action.
//
// The guard hook is stubbed to capture `confirmLeave`; its own contract is
// pinned by use-spray-wizard-leave-guard.test.tsx.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type WallsQuery = {
  data: unknown;
  isFetching: boolean;
  dataUpdatedAt: number;
  errorUpdatedAt: number;
};

const wallsQuery = vi.hoisted(() => ({
  current: { data: undefined, isFetching: true, dataUpdatedAt: 0, errorUpdatedAt: 0 } as WallsQuery,
}));
const alertMock = vi.hoisted(() => vi.fn());
const fetchVersionsMock = vi.hoisted(() => vi.fn());
const guard = vi.hoisted(() => ({ confirmLeave: null as null | ((onConfirm: () => void) => void) }));
const editorProps = vi.hoisted(() => ({
  last: null as null | {
    onDirtyChange?: (dirty: boolean) => void;
    onHandoverChange?: (handingOver: boolean) => void;
    onCommitted?: (summary: { written: number; removed: number; holdCount: number }) => void;
  },
}));
/** What the stubbed look step was last given. */
type LookChoice = { selectedId: string; dim: number | null; background: string; backgroundTouched: boolean };
const lookProps = vi.hoisted(() => ({
  last: null as null | {
    phase: 'background' | 'look';
    forwardLabel: string;
    confirmWithoutLabel: string;
    initialChoice?: LookChoice;
    onBackgroundConfirmed: () => void;
    onConfirmed: (choice: LookChoice) => void;
  },
}));
/** The rename sheet as the details step last drew it. */
const nameSheet = vi.hoisted(() => ({ last: null as null | { visible: boolean; onDone: (name: string) => void } }));
const createWallMock = vi.hoisted(() => vi.fn());
const updateDetailsMock = vi.hoisted(() => vi.fn());
const publishMock = vi.hoisted(() => vi.fn());
const uploadPhotoMock = vi.hoisted(() => vi.fn());
const createVersionMock = vi.hoisted(() => vi.fn());
const updateVisibilityMock = vi.hoisted(() => vi.fn(async () => ({})));
const trackMock = vi.hoisted(() => vi.fn());
const detectionProps = vi.hoisted(() => ({ last: null as null | { onManual: () => void } }));
const confirmDiscardMock = vi.hoisted(() => vi.fn());
const resetWallMock = vi.hoisted(() => vi.fn());
const discardDraftMock = vi.hoisted(() => vi.fn(async () => true));
const routerMock = vi.hoisted(() => ({
  back: vi.fn(),
  replace: vi.fn(),
  dismissTo: vi.fn(),
  canGoBack: vi.fn(() => true),
}));
/** What the screen last put in its header, through `useHeaderActions`. */
type HeaderLeading = { kind: string; onPress: () => void; disabled?: boolean } | null | undefined;
type HeaderTrailing =
  | { label: string; onPress: () => void; disabled?: boolean; loading?: boolean; prominent?: boolean }
  | null
  | undefined;
const header = vi.hoisted(() => ({
  leading: null as HeaderLeading,
  trailing: null as HeaderTrailing,
  accessory: null as unknown,
}));
const setOptionsMock = vi.hoisted(() => vi.fn());
/** The fail-soft lifecycle list: which walls are a reset's clone. */
const lifecycleQuery = vi.hoisted(() => ({
  current: { data: undefined as unknown, isFetching: false },
}));
/** The `enabled` flag each list hook was called with, per render. */
const listEnabled = vi.hoisted(() => ({ walls: [] as unknown[], lifecycle: [] as unknown[] }));
/** Android Back: the focus effect the screen registers, and the handler it adds. */
const hardwareBack = vi.hoisted(() => ({
  focusEffect: null as null | (() => void | (() => void)),
  handler: null as null | (() => boolean),
  adjustProps: null as null | { onDone: (edit: unknown) => void },
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: vi.fn(async () => false),
    addEventListener: () => ({ remove() {} }),
    announceForAccessibility: vi.fn(),
  },
  Alert: { alert: alertMock },
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      hardwareBack.handler = handler;
      return {
        remove: () => {
          hardwareBack.handler = null;
        },
      };
    },
  },
  Platform: { OS: 'ios' },
  // Pressable: what the photo tile and the details form's rows are drawn with.
  Pressable: ({
    children,
    onPress,
    disabled,
    testID,
    accessibilityRole,
    accessibilityLabel,
    accessibilityState,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    testID?: string;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityState?: { selected?: boolean };
  }) =>
    createElement(
      'div',
      {
        'data-testid': testID,
        role: accessibilityRole,
        'aria-label': accessibilityLabel,
        'aria-checked': accessibilityState?.selected,
        onClick: disabled ? undefined : onPress,
      },
      children,
    ),
  Switch: () => null,
  Text: ({ children }: { children?: ReactNode }) => createElement('span', {}, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', {}, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    hairlineWidth: 1,
    absoluteFill: {},
    absoluteFillObject: {},
    create: (styles: unknown) => styles,
  },
  View: ({
    children,
    testID,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityLabel?: string;
  }) => createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  useWindowDimensions: () => ({ width: 400, height: 800 }),
}));
vi.mock('expo-image', () => ({
  Image: ({ testID }: { testID?: string }) => createElement('img', { 'data-testid': testID }),
}));
vi.mock('expo-router', () => ({
  useRouter: () => routerMock,
  useNavigation: () => ({ getParent: () => undefined, setOptions: setOptionsMock }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    hardwareBack.focusEffect = effect;
  },
}));
// Records what the screen asks for, the way the real hook writes it: a slot
// left out keeps its last value, and the right side (confirm plus accessory)
// is written whole whenever either is passed. A test with the real hook is
// SprayWallWizardScreen.header.test.tsx.
vi.mock('../../../hooks/use-header-actions', () => ({
  ownHeaderRight: (headerRight: unknown) => ({ headerRight, unstable_headerRightItems: undefined }),
  useHeaderActions: (actions: { leading?: HeaderLeading; trailing?: HeaderTrailing; trailingAccessory?: unknown }) => {
    if (actions.leading) {
      header.leading = actions.leading;
    }
    if (actions.trailing || actions.trailingAccessory != null) {
      header.trailing = actions.trailing ?? null;
      header.accessory = actions.trailingAccessory ?? null;
    }
  },
}));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
const stableQueryClient = vi.hoisted(() => ({}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => stableQueryClient }));
// `t` is stable across renders, as in the app: the targeted-open effect lists it
// as a dependency, so a fresh function per render would refetch on every render.
const stableT = vi.hoisted(
  () => (key: string, options?: { name?: string }) =>
    key === 'sprayWizard.details.defaultName' ? `${options?.name}'s spray wall` : key,
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: stableT, i18n: { resolvedLanguage: 'en-US', language: 'en-US' } }),
}));
vi.mock('../../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 },
  borderRadius: { lg: 12 },
  cardCorners: { borderRadius: 12 },
}));
vi.mock('../../../theme/colors', () => ({ withAlpha: (color: string) => color }));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    variant: 'liquidGlass',
    brandColors: { primary: '#6D28D9', warning: '#B45309' },
    systemColors: {
      background: '#000',
      secondaryLabel: '#888',
      tertiaryLabel: '#666',
      separator: '#222',
      tertiaryFill: '#333',
      fill: '#444',
      accent: '#a78bfa',
      error: '#f00',
    },
  }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));
vi.mock('@boardsesh/analytics', () => ({
  SHARED_EVENTS: {},
  sprayHoldsReviewed: () => ({ name: 'r', properties: {} }),
  sprayWallPhotoPicked: () => ({ name: 'p', properties: {} }),
  sprayWallUploadFinished: () => ({ name: 'u', properties: {} }),
}));
const trackSprayMock = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/spray/spray-telemetry', () => ({ trackSprayEvent: trackSprayMock }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: vi.fn(), addErrorBreadcrumb: vi.fn() }));
// The photo step's shooting-guide link (#6141). The real module loads
// expo-web-browser, whose native event emitter does not exist under node.
vi.mock('../../../lib/open-url', () => ({ openExternalUrl: vi.fn() }));
vi.mock('../../../lib/graphql/extract-error-message', () => ({
  // What the real one does: hands back the server's own words. The wizard must
  // never show them, so a test error carries some (#6495, raw SQL on screen).
  extractGraphqlMessage: (error: unknown) => (error instanceof Error ? error.message : undefined),
  // A test error names its code directly; the real extraction has its own suite.
  extractGraphqlCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
  isSprayWallVisibilityOwnerOnlyError: (error: unknown) =>
    (error as { code?: string } | null)?.code === 'SPRAY_WALL_VISIBILITY_OWNER_ONLY',
  // A test error names its refusal directly; the real code mapping has its own suite.
  sprayWallLifecycleRefusal: (error: unknown) => (error as { refusal?: string } | null)?.refusal ?? null,
}));
vi.mock('../../../lib/spray/spray-lifecycle-copy', () => ({
  sprayWallLifecycleMessage: (refusal: string) => `lifecycle:${refusal}`,
}));
vi.mock('../../../lib/spray/settle-archived-spray-wall', () => ({ settleArchivedSprayWall: vi.fn() }));
const stableActivateBoard = vi.hoisted(() => () => {});
vi.mock('../../../lib/boards/use-activate-board', () => ({ useActivateBoard: () => stableActivateBoard }));
vi.mock('../../../lib/spray/activate-published-spray-wall', () => ({
  activatePublishedSprayWall: vi.fn(async () => {}),
}));
const resetSourceMock = vi.hoisted(() => vi.fn(async (): Promise<string | null | undefined> => undefined));
vi.mock('../../../lib/spray/spray-wall-loader', () => ({
  invalidateSprayWallRenderData: vi.fn(async () => {}),
  fetchSprayWallResetSource: resetSourceMock,
}));
vi.mock('../../../lib/spray/use-spray-wall-draft', () => ({ prefetchSprayWallDraft: vi.fn() }));
vi.mock('../../../lib/spray/spray-wall-photo-upload', () => ({ uploadSprayWallPhoto: uploadPhotoMock }));
// The default name: "Marco's spray wall", from the localised template.
vi.mock('../../../lib/graphql/hooks', () => ({ useProfile: () => ({ data: { displayName: 'Marco' } }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
/** Whether this build and phone can open the camera; off unless a case turns it on. */
const camera = vi.hoisted(() => ({ available: false }));
vi.mock('../../../lib/spray/camera-capability', () => ({ canPhotographWall: () => camera.available }));
/** The connectivity reason the photo step reads (#5960). */
const connectivity = vi.hoisted(() => ({ reason: null as string | null }));
vi.mock('../../../lib/spray/wall-photo', () => ({
  pickWallPhotoFromLibrary: vi.fn(),
  pickWallPhotoFromCamera: vi.fn(),
  renderWallPhotoEdit: vi.fn(),
  rescalePoint: (point: [number, number]) => point,
}));
vi.mock('../../../lib/spray/discard-local-photo', () => ({ discardLocalPhoto: vi.fn() }));
// The photo step's guide link opens a browser; the native module behind it does
// not exist outside a device.
vi.mock('../../../lib/open-url', () => ({ openExternalUrl: vi.fn() }));
vi.mock('../../../lib/spray/use-create-spray-wall', () => ({
  fetchSprayWallVersions: fetchVersionsMock,
  useMySprayWalls: (options?: { enabled?: boolean }) => {
    listEnabled.walls.push(options?.enabled);
    return { ...wallsQuery.current, refetch: vi.fn() };
  },
  useCreateSprayWall: () => ({ mutateAsync: createWallMock }),
  useCreateSprayWallVersion: () => ({ mutateAsync: createVersionMock }),
  usePublishSprayWallVersion: () => ({ mutateAsync: publishMock }),
  useUpdateSprayWallVisibility: () => ({ mutateAsync: updateVisibilityMock }),
  useUpdateSprayWallDetails: () => ({ mutateAsync: updateDetailsMock }),
  useDiscardSprayWallDraft: () => ({ mutateAsync: discardDraftMock }),
  useResetSprayWall: () => ({ mutateAsync: resetWallMock }),
  useMySprayWallLifecycle: (options?: { enabled?: boolean }) => {
    listEnabled.lifecycle.push(options?.enabled);
    return lifecycleQuery.current;
  },
}));

vi.mock('../../board-discovery/BoardMetaFields', () => ({
  SprayTrainingConsentField: ({ value, onValueChange }: { value: boolean; onValueChange: (next: boolean) => void }) =>
    createElement(
      'button',
      { 'data-testid': 'builder-consent', 'aria-pressed': value, onClick: () => onValueChange(!value) },
      'training consent',
    ),
}));
vi.mock('../SprayWallTrainingConsentRow', () => ({
  SprayWallTrainingConsentRow: ({ wallUuid, isOwner }: { wallUuid: string; isOwner: boolean }) =>
    isOwner ? createElement('div', { 'data-testid': 'server-consent' }, wallUuid) : null,
}));
vi.mock('../../Text', () => ({
  Text: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('span', { 'data-testid': testID }, children),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress?: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('i') }));
// The gym row pushes a route; its own suite covers the handoff.
vi.mock('../../../lib/boards/use-gym-picker-route', () => ({ useGymPickerRoute: () => () => undefined }));
// The rename sheet is a native sheet; here it is a field that hands its value
// straight back, as Done would.
vi.mock('../SprayWallNameSheet', () => ({
  SprayWallNameSheet: (props: { visible: boolean; onDone: (name: string) => void }) => {
    nameSheet.last = props;
    return props.visible
      ? createElement('input', {
          'data-testid': 'wall-name-input',
          onChange: (event: { target: { value: string } }) => props.onDone(event.target.value.trim()),
        })
      : null;
  },
}));
// The upload with the photo on the phone: the scan surface, saying where it is.
vi.mock('../SprayScanPhoto', () => ({
  SprayScanPhoto: ({ message, resumeHint }: { message: string; resumeHint?: string }) =>
    createElement('div', { 'data-testid': 'scan-photo' }, message, resumeHint ? ` ${resumeHint}` : null),
}));
/** Who is driving the flow. The fixtures' walls belong to `me`. */
const viewer = vi.hoisted(() => ({ userId: 'me' as string | null }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => viewer.userId }));
/** The walls with a training switch flip on the wire, as the mutation cache would answer. */
const consentFlips = vi.hoisted(() => ({ savingFor: new Set<string>() }));
vi.mock('../../../lib/spray/use-spray-wall-training-consent', () => {
  const isSaving = (wallUuid: string | null) => wallUuid != null && consentFlips.savingFor.has(wallUuid);
  return {
    // What a render sees, and what a press reads at the moment it lands.
    useSprayWallTrainingConsentSaving: isSaving,
    isSprayWallTrainingConsentSaving: (_queryClient: unknown, wallUuid: string | null) => isSaving(wallUuid),
  };
});
// Online throughout: the upload-notice wording has its own suite (#5960).
vi.mock('../../../lib/connectivity/use-connectivity', () => ({ useConnectivityField: () => connectivity.reason }));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({ getConnectivitySnapshot: () => ({ reason: null }) }));
vi.mock('../SprayCornerStep', () => ({ SprayCornerStep: () => null }));
vi.mock('../SprayPhotoAdjustStep', () => ({
  SprayPhotoAdjustStep: (props: { onDone: (edit: unknown) => void }) => {
    hardwareBack.adjustProps = props;
    return createElement('div', { 'data-testid': 'crop' });
  },
}));
vi.mock('../SprayDetectionStep', () => ({
  SprayDetectionStep: (props: { onManual: () => void }) => {
    detectionProps.last = props;
    return null;
  },
}));
vi.mock('../SprayWallLookStep', () => ({
  SprayWallLookStep: (props: NonNullable<typeof lookProps.last>) => {
    lookProps.last = props;
    return createElement('div', { 'data-testid': 'look' });
  },
}));
vi.mock('../../outline-editor/SprayHoldEditorScreen', () => ({
  confirmDiscardSprayEdits: confirmDiscardMock,
  SprayHoldEditorScreen: (props: NonNullable<typeof editorProps.last>) => {
    editorProps.last = props;
    return createElement('div', { 'data-testid': 'editor' });
  },
}));
vi.mock('../use-spray-wizard-leave-guard', () => ({
  useSprayWizardLeaveGuard: (confirmLeave: (onConfirm: () => void) => void) => {
    guard.confirmLeave = confirmLeave;
  },
}));

const { SprayWallWizardScreen } = await import('../SprayWallWizardScreen');

/** A wall the climber walked away from: created, never published. */
const UNFINISHED_WALL = {
  uuid: 'wall-1',
  layoutId: 7,
  viewerCanEdit: true,
  board: { name: 'Garage wall', ownerId: 'me' },
  currentVersion: null,
};

/** The resume flow's second request: the wall with a draft that already has holds on it. */
const WALL_WITH_SAVED_DRAFT = {
  ...UNFINISHED_WALL,
  versions: [{ id: 'v-1', number: 1, status: 'DRAFT', photo: { url: 'https://img/w.jpg' }, addedHoldCount: 2 }],
};

/** Long after any mount, so `dataUpdatedAt > mountedAt` holds. */
const AFTER_MOUNT = () => Date.now() + 60_000;
/** Long before any mount: a list cached by an earlier visit. */
const BEFORE_MOUNT = 1;

function setWalls(next: Partial<WallsQuery>) {
  wallsQuery.current = { ...wallsQuery.current, ...next };
}

function mountWizard() {
  const view = render(<SprayWallWizardScreen returnTo="/(tabs)/climbs" />);
  return { ...view, rerenderWizard: () => view.rerender(<SprayWallWizardScreen returnTo="/(tabs)/climbs" />) };
}

/** The buttons of the most recent `Alert.alert`, keyed by their label. */
function lastAlertButton(label: string): { onPress: () => void } {
  const buttons = alertMock.mock.calls.at(-1)?.[2] as { text: string; onPress: () => void }[];
  const found = buttons.find((button) => button.text === label);
  if (!found) {
    throw new Error(`no alert button "${label}"`);
  }
  return found;
}

const PICKED_PHOTO = {
  uri: 'file:///wall.jpg',
  width: 4032,
  height: 3024,
  base: { uri: 'file:///wall.jpg', width: 4032, height: 3024 },
  original: { uri: 'file:///wall.heic', longSide: 4032 },
  edit: null,
};

/** Pick a photo through the library button. */
async function pickLibraryPhoto(getByText: (text: string) => HTMLElement) {
  const wallPhoto = await import('../../../lib/spray/wall-photo');
  vi.mocked(wallPhoto.pickWallPhotoFromLibrary).mockResolvedValueOnce({
    outcome: 'picked',
    photo: PICKED_PHOTO,
  } as unknown as Awaited<ReturnType<typeof wallPhoto.pickWallPhotoFromLibrary>>);
  await act(async () => getByText('sprayWizard.photo.heroTitleLibrary').click());
}

beforeEach(() => {
  vi.clearAllMocks();
  wallsQuery.current = { data: undefined, isFetching: true, dataUpdatedAt: 0, errorUpdatedAt: 0 };
  // The lifecycle list answered for the unfinished wall: not a clone.
  lifecycleQuery.current = {
    data: [{ uuid: 'wall-1', layoutId: 7, archivedAt: null, resetOfWallUuid: null, board: null }],
    isFetching: false,
  };
  resetSourceMock.mockReset();
  // Once-queued answers must not leak from one case into the next.
  resetWallMock.mockReset();
  createWallMock.mockReset();
  fetchVersionsMock.mockReset();
  guard.confirmLeave = null;
  viewer.userId = 'me';
  consentFlips.savingFor.clear();
  editorProps.last = null;
  lookProps.last = null;
  nameSheet.last = null;
  camera.available = false;
  connectivity.reason = null;
  updateDetailsMock.mockReset();
  publishMock.mockReset();
  // A publish that never answers: the run stays on the publish step.
  publishMock.mockImplementation(() => new Promise(() => {}));
  uploadPhotoMock.mockReset();
  createVersionMock.mockReset();
  detectionProps.last = null;
  listEnabled.walls = [];
  listEnabled.lifecycle = [];
  header.leading = null;
  header.trailing = null;
  header.accessory = null;
  hardwareBack.focusEffect = null;
  hardwareBack.handler = null;
  hardwareBack.adjustProps = null;
});
afterEach(cleanup);

describe('resume freshness', () => {
  it('opens on the photo step at once, asking behind it rather than behind a spinner', () => {
    const { queryByText } = mountWizard();
    expect(screen.getByTestId('spray-photo-tile')).toBeTruthy();
    expect(queryByText('sprayWizard.resume.checking')).toBeNull();
    expect(listEnabled.walls.at(-1)).toBe(true);
    expect(listEnabled.lifecycle.at(-1)).toBe(true);
  });

  it('does not decide while a fetch is running over a stale cached empty list', () => {
    setWalls({ data: [], isFetching: true, dataUpdatedAt: BEFORE_MOUNT });
    mountWizard();

    expect(alertMock).not.toHaveBeenCalled();
    // Still asking: going on now could create a second wall.
    expect(listEnabled.walls.at(-1)).toBe(true);
  });

  it('does not decide on a cached list that finished before this screen opened', () => {
    // Not fetching, and `data` is present — but it is the list from before this
    // device created a wall. `isPending` alone would have said "answer now".
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: BEFORE_MOUNT });
    mountWizard();

    expect(alertMock).not.toHaveBeenCalled();
    expect(listEnabled.walls.at(-1)).toBe(true);
  });

  it('offers Pick up and Start over once a fresh list shows an unpublished wall', () => {
    setWalls({ data: [], isFetching: true, dataUpdatedAt: BEFORE_MOUNT });
    const { rerenderWizard } = mountWizard();
    expect(alertMock).not.toHaveBeenCalled();

    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    rerenderWizard();

    expect(alertMock).toHaveBeenCalledTimes(1);
    const [title, body, buttons] = alertMock.mock.calls[0] as [string, string, { text: string }[]];
    expect(title).toBe('sprayWizard.resume.title');
    expect(body).toBe('sprayWizard.resume.body');
    expect(buttons.map((button) => button.text)).toEqual(['sprayWizard.resume.startOver', 'sprayWizard.resume.pickUp']);

    // A later render must not stack a second copy of the question.
    rerenderWizard();
    expect(alertMock).toHaveBeenCalledTimes(1);
  });

  it('settles on a new wall when the fresh list holds nothing to resume', () => {
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    mountWizard();

    expect(alertMock).not.toHaveBeenCalled();
    // Answered: the lists are not asked again.
    expect(listEnabled.walls.at(-1)).toBe(false);
  });

  it('keeps Next loading while a picked photo waits for the check, then lets it through', async () => {
    const { rerenderWizard, getByText } = mountWizard();
    await pickLibraryPhoto(getByText);
    expect(header.trailing).toMatchObject({ label: 'sprayWizard.next', disabled: true, loading: true });

    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    rerenderWizard();
    expect(header.trailing).toMatchObject({ label: 'sprayWizard.next', disabled: false, loading: false });
  });

  it('never puts the resume prompt over the photo picker', async () => {
    const wallPhoto = await import('../../../lib/spray/wall-photo');
    let closePicker: (result: unknown) => void = () => {};
    vi.mocked(wallPhoto.pickWallPhotoFromLibrary).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          closePicker = resolve as (result: unknown) => void;
        }),
    );
    const { rerenderWizard, getByText } = mountWizard();
    await act(async () => getByText('sprayWizard.photo.heroTitleLibrary').click());

    // The list lands while the picker is up: no prompt yet.
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    rerenderWizard();
    await act(async () => {});
    expect(alertMock).not.toHaveBeenCalled();

    await act(async () => closePicker({ outcome: 'cancelled' }));
    expect(alertMock).toHaveBeenCalledTimes(1);
    expect(alertMock.mock.calls[0][0]).toBe('sprayWizard.resume.title');
  });
});

describe('the photo step and Help train hold finding', () => {
  function mountAtNewWallForm() {
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    return mountWizard();
  }

  it('shows an enabled switch before picking a new wall photo', () => {
    const { getByText, queryByTestId } = mountAtNewWallForm();
    expect(getByText('sprayWizard.photo.heroTitleLibrary')).toBeTruthy();
    expect(screen.getByTestId('builder-consent').getAttribute('aria-pressed')).toBe('true');
    expect(queryByTestId('server-consent')).toBeNull();
  });

  it('turns training off on the photo step', () => {
    const { getByText, getByTestId } = mountAtNewWallForm();
    act(() => getByTestId('builder-consent').click());

    expect(getByText('sprayWizard.photo.heroTitleLibrary')).toBeTruthy();
    expect(getByTestId('builder-consent').getAttribute('aria-pressed')).toBe('false');
  });

  it("puts a resumed wall's own switch on the photo step", async () => {
    fetchVersionsMock.mockResolvedValue({ ...UNFINISHED_WALL, versions: [] });
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const { getByText, getByTestId } = mountWizard();
    await act(async () => lastAlertButton('sprayWizard.resume.pickUp').onPress());

    expect(getByText('sprayWizard.photo.heroTitleLibrary')).toBeTruthy();
    expect(getByTestId('server-consent').textContent).toBe('wall-1');
  });

  // On Android a tap anywhere on the switch's row flips it and saves at once.
  // Above the buttons, the row arriving late slid "Choose photo" out from under
  // a thumb and took the tap itself. It holds its place now, and stays down here.
  it('draws that switch last on the step, clear of everything else that can be tapped', async () => {
    fetchVersionsMock.mockResolvedValue({ ...UNFINISHED_WALL, versions: [] });
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const view = mountWizard();
    await act(async () => lastAlertButton('sprayWizard.resume.pickUp').onPress());

    const consentRow = () => view.getByTestId('server-consent');
    const drawnBeforeTheRow = (element: Element) =>
      (element.compareDocumentPosition(consentRow()) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(drawnBeforeTheRow(view.getByText('sprayWizard.photo.helpLink'))).toBe(true);
    expect(drawnBeforeTheRow(view.getByTestId('spray-photo-tile'))).toBe(true);

    // With a photo picked, the preview and its crop button come before it too.
    await pickLibraryPhoto(view.getByText);
    expect(drawnBeforeTheRow(view.getByText('sprayWizard.photo.change'))).toBe(true);
    expect(drawnBeforeTheRow(view.getByText('sprayWizard.photo.adjust'))).toBe(true);
    const buttons = [...view.container.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every(drawnBeforeTheRow)).toBe(true);
  });

  it('hides the switch from somebody finishing a wall they can edit but do not own', async () => {
    fetchVersionsMock.mockResolvedValue({
      ...UNFINISHED_WALL,
      board: { name: 'Garage wall', ownerId: 'the-owner' },
      versions: [],
    });
    const { getByText, queryByTestId } = render(<SprayWallWizardScreen returnTo="/(tabs)/climbs" wallUuid="wall-1" />);
    await act(async () => {});

    expect(getByText('sprayWizard.photo.heroTitleLibrary')).toBeTruthy();
    expect(queryByTestId('server-consent')).toBeNull();

    expect(queryByTestId('builder-consent')).toBeNull();
    // Photo is now the first step, so its leading action closes the flow.
    expect(header.leading?.kind).toBe('close');
  });

  it('hides the switch while it is not yet known who is signed in', async () => {
    viewer.userId = null;
    fetchVersionsMock.mockResolvedValue({ ...UNFINISHED_WALL, versions: [] });
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const { getByText, queryByTestId } = mountWizard();
    await act(async () => lastAlertButton('sprayWizard.resume.pickUp').onPress());

    expect(getByText('sprayWizard.photo.heroTitleLibrary')).toBeTruthy();
    expect(queryByTestId('server-consent')).toBeNull();
  });

  it('hides the switch when the wall comes back without an owner', async () => {
    fetchVersionsMock.mockResolvedValue({
      ...UNFINISHED_WALL,
      board: { name: 'Garage wall', ownerId: null },
      versions: [],
    });
    const { getByText, queryByTestId } = render(<SprayWallWizardScreen returnTo="/(tabs)/climbs" wallUuid="wall-1" />);
    await act(async () => {});

    expect(getByText('sprayWizard.photo.heroTitleLibrary')).toBeTruthy();
    expect(queryByTestId('server-consent')).toBeNull();
  });
});

describe('the photo step while a training choice saves', () => {
  async function resumePhoto() {
    fetchVersionsMock.mockResolvedValue({ ...UNFINISHED_WALL, versions: [] });
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const view = mountWizard();
    await act(async () => lastAlertButton('sprayWizard.resume.pickUp').onPress());
    await pickLibraryPhoto(view.getByText);
    alertMock.mockClear();
    hardwareBack.focusEffect?.();
    return view;
  }

  it('disables Next and the X while the resumed wall choice saves, then restores them', async () => {
    const view = await resumePhoto();
    consentFlips.savingFor.add('wall-1');
    view.rerenderWizard();
    expect(header.trailing).toMatchObject({ label: 'sprayWizard.next', disabled: true, loading: true });
    expect(header.leading).toMatchObject({ kind: 'close', disabled: true });
    expect(hardwareBack.handler?.()).toBe(true);
    consentFlips.savingFor.clear();
    view.rerenderWizard();
    expect(header.trailing).toMatchObject({ disabled: false, loading: false });
    expect(header.leading).toMatchObject({ kind: 'close', disabled: false });
    expect(hardwareBack.handler?.()).toBe(false);
  });

  it('holds a stale Next, X, crop and photo picker callback until the save answers', async () => {
    const view = await resumePhoto();
    const next = header.trailing?.onPress;
    const close = header.leading?.onPress;
    const crop = view.getByText('sprayWizard.photo.adjust');
    const change = view.getByText('sprayWizard.photo.change');
    const wallPhoto = await import('../../../lib/spray/wall-photo');
    vi.mocked(wallPhoto.pickWallPhotoFromLibrary).mockClear();
    consentFlips.savingFor.add('wall-1');
    // No rerender: these callbacks still come from before the mutation started.
    act(() => {
      next?.();
      close?.();
      crop.click();
      change.click();
    });
    expect(view.queryByTestId('crop')).toBeNull();
    expect(view.getByTestId('spray-photo-tile')).toBeTruthy();
    expect(routerMock.back).not.toHaveBeenCalled();
    expect(routerMock.dismissTo).not.toHaveBeenCalled();
    expect(wallPhoto.pickWallPhotoFromLibrary).not.toHaveBeenCalled();
    expect(hardwareBack.handler?.()).toBe(true);
    consentFlips.savingFor.clear();
    act(() => next?.());
    expect(view.queryByTestId('spray-photo-tile')).toBeNull();
  });

  it('asks before native navigation leaves a training choice still saving', async () => {
    await resumePhoto();
    consentFlips.savingFor.add('wall-1');
    const onConfirm = vi.fn();
    act(() => guard.confirmLeave?.(onConfirm));
    expect(alertMock).toHaveBeenCalledExactlyOnceWith(
      'sprayWizard.leave.title',
      'sprayWizard.leave.body',
      expect.any(Array),
    );
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => lastAlertButton('sprayWizard.leave.go').onPress());
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

describe('native back guard', () => {
  async function resumeIntoEditor() {
    fetchVersionsMock.mockResolvedValue(WALL_WITH_SAVED_DRAFT);
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const view = mountWizard();
    await act(async () => lastAlertButton('sprayWizard.resume.pickUp').onPress());
    expect(view.queryByTestId('editor')).not.toBeNull();
    alertMock.mockClear();
    return view;
  }

  it('hands the native guard a confirmLeave that is always wired', () => {
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    mountWizard();
    expect(guard.confirmLeave).toBeTypeOf('function');
  });

  it('lets a fresh flow with nothing on the server leave without asking', () => {
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    mountWizard();
    const onConfirm = vi.fn();

    act(() => guard.confirmLeave?.(onConfirm));

    expect(alertMock).not.toHaveBeenCalled();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('asks before leaving a wall that has a draft, and pops only on Leave', async () => {
    await resumeIntoEditor();
    const onConfirm = vi.fn();

    act(() => guard.confirmLeave?.(onConfirm));

    expect(alertMock).toHaveBeenCalledTimes(1);
    expect(alertMock.mock.calls[0][0]).toBe('sprayWizard.leave.title');
    expect(onConfirm).not.toHaveBeenCalled();

    act(() => lastAlertButton('sprayWizard.leave.go').onPress());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('does not pop when the climber picks Keep going', async () => {
    await resumeIntoEditor();
    const onConfirm = vi.fn();

    act(() => guard.confirmLeave?.(onConfirm));
    const stay = (alertMock.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find(
      (button) => button.text === 'sprayWizard.leave.stay',
    );
    act(() => stay?.onPress?.());

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('asks about unwritten hold changes with the discard dialog instead', async () => {
    await resumeIntoEditor();
    act(() => editorProps.last?.onDirtyChange?.(true));
    const onConfirm = vi.fn();

    act(() => guard.confirmLeave?.(onConfirm));

    expect(confirmDiscardMock).toHaveBeenCalledTimes(1);
    expect(alertMock).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();

    // The dialog's discard answer is the screen's `confirmed` closure: it must
    // still apply (nothing started publishing) and pop exactly once.
    const confirmed = confirmDiscardMock.mock.calls[0][1] as () => void;
    act(() => confirmed());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('swallows the removal with no dialog while the editor is handing over to publish', async () => {
    await resumeIntoEditor();
    act(() => editorProps.last?.onHandoverChange?.(true));
    const onConfirm = vi.fn();

    act(() => guard.confirmLeave?.(onConfirm));

    expect(alertMock).not.toHaveBeenCalled();
    expect(confirmDiscardMock).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('a reset (`resetOf`)', () => {
  /** The clone `resetSprayWall` hands back: the old wall's settings, nothing else. */
  const CLONE = {
    uuid: 'clone-1',
    layoutId: 8,
    viewerCanEdit: true,
    currentVersion: null,
    resetOfWallUuid: 'old-wall',
    board: { name: 'Garage wall', ownerId: 'me' },
  };
  const CLONE_WITH_PHOTO = {
    ...CLONE,
    versions: [{ id: 'clone-v1', number: 1, status: 'DRAFT', photo: { url: 'https://img/c.jpg' }, addedHoldCount: 4 }],
  };

  async function mountReset() {
    const view = render(<SprayWallWizardScreen returnTo="/(tabs)/climbs" resetOfWallUuid="old-wall" />);
    await act(async () => {});
    return view;
  }

  it('builds the clone and rejoins it at the photo, never asking for a name or angle', async () => {
    resetWallMock.mockResolvedValue(CLONE);
    fetchVersionsMock.mockResolvedValue({ ...CLONE, versions: [] });
    const { getByText } = await mountReset();

    expect(resetWallMock).toHaveBeenCalledExactlyOnceWith('old-wall');
    expect(fetchVersionsMock).toHaveBeenCalledWith('clone-1');
    // No list-and-prompt: the reset hands back its own clone.
    expect(alertMock).not.toHaveBeenCalled();
    expect(getByText('sprayWizard.reset.heroTitleLibrary')).toBeTruthy();
    // Said under the tile: the reset keeps what the old wall was called.
    expect(getByText('sprayWizard.reset.photoNote')).toBeTruthy();
    expect(screen.getByTestId('server-consent').textContent).toBe('clone-1');
    expect(screen.queryByTestId('builder-consent')).toBeNull();
    expect(listEnabled.walls.every((enabled) => enabled === false)).toBe(true);
  });

  it('shows the full-screen wait while the reset is out, with nothing on the right', () => {
    resetWallMock.mockImplementationOnce(() => new Promise(() => {}));
    const { getByText } = render(<SprayWallWizardScreen returnTo="/(tabs)/climbs" resetOfWallUuid="old-wall" />);
    expect(getByText('sprayWizard.reset.starting')).toBeTruthy();
    expect(header.trailing).toBeNull();
    expect(setOptionsMock).toHaveBeenCalledWith({ headerRight: undefined, unstable_headerRightItems: undefined });
  });

  it('leaves the flow from the photo step', async () => {
    resetWallMock.mockResolvedValue(CLONE);
    fetchVersionsMock.mockResolvedValue({ ...CLONE, versions: [] });
    await mountReset();

    // Nothing behind the photo step, so the header leads with the X.
    expect(header.leading?.kind).toBe('close');
    act(() => header.leading?.onPress());
    expect(routerMock.back).toHaveBeenCalledTimes(1);
  });

  it('asks before rejoining a clone that already has a photo, and picks it up at the editor', async () => {
    resetWallMock.mockResolvedValue(CLONE);
    fetchVersionsMock.mockResolvedValue(CLONE_WITH_PHOTO);
    const { queryByTestId } = await mountReset();

    expect(alertMock).toHaveBeenCalledTimes(1);
    const [title, body] = alertMock.mock.calls[0] as [string, string];
    expect(title).toBe('sprayWizard.reset.resumeTitle');
    expect(body).toBe('sprayWizard.reset.resumeBody');
    await act(async () => lastAlertButton('sprayWizard.resume.pickUp').onPress());
    expect(queryByTestId('editor')).not.toBeNull();
  });

  // Start over throws away the CLONE and starts a fresh one. The wall being
  // replaced is never named in the discard: it stays live.
  it('starts over by deleting the clone only, then building a fresh one', async () => {
    resetWallMock.mockResolvedValueOnce(CLONE).mockResolvedValueOnce({ ...CLONE, uuid: 'clone-2' });
    fetchVersionsMock
      .mockResolvedValueOnce(CLONE_WITH_PHOTO)
      .mockResolvedValueOnce({ ...CLONE, uuid: 'clone-2', versions: [] });
    const { getByText } = await mountReset();

    await act(async () => lastAlertButton('sprayWizard.resume.startOver').onPress());

    expect(discardDraftMock).toHaveBeenCalledExactlyOnceWith({
      versionId: 'clone-v1',
      wallUuid: 'clone-1',
      layoutId: 8,
    });
    expect(JSON.stringify(discardDraftMock.mock.calls)).not.toContain('old-wall');
    expect(resetWallMock).toHaveBeenCalledTimes(2);
    expect(resetWallMock).toHaveBeenLastCalledWith('old-wall');
    expect(getByText('sprayWizard.reset.heroTitleLibrary')).toBeTruthy();
  });

  it('says a failed reset plainly, and Try again asks once more', async () => {
    resetWallMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(CLONE);
    fetchVersionsMock.mockResolvedValue({ ...CLONE, versions: [] });
    const { getByText } = await mountReset();

    expect(getByText('sprayWizard.reset.startFailed')).toBeTruthy();
    await act(async () => getByText('sprayWizard.resume.retry').click());
    expect(resetWallMock).toHaveBeenCalledTimes(2);
    expect(getByText('sprayWizard.reset.heroTitleLibrary')).toBeTruthy();
  });

  it('falls back to a plain sentence for a failure without a code', async () => {
    resetWallMock.mockRejectedValueOnce(new Error('offline'));
    const { getByText } = await mountReset();
    expect(getByText('sprayWizard.reset.startFailed')).toBeTruthy();
    expect(getByText('sprayWizard.back')).toBeTruthy();
  });

  // The reset is counted once per confirm tap, on the board sheet. Reopening
  // a clone with nothing on it yet (one abandoned at the photo) counts nothing.
  it('fires nothing when a draft-less clone is reopened', async () => {
    resetWallMock.mockResolvedValue(CLONE);
    fetchVersionsMock.mockResolvedValue({ ...CLONE, versions: [] });
    const { getByText } = await mountReset();
    expect(getByText('sprayWizard.reset.heroTitleLibrary')).toBeTruthy();
    expect(trackSprayMock).not.toHaveBeenCalled();
  });

  it('does not count reopening an unfinished reset as a new one', async () => {
    resetWallMock.mockResolvedValue(CLONE);
    fetchVersionsMock.mockResolvedValue(CLONE_WITH_PHOTO);
    await mountReset();
    await act(async () => lastAlertButton('sprayWizard.resume.pickUp').onPress());
    expect(trackSprayMock).not.toHaveBeenCalled();
  });

  // The second reset call fails: the climber gets the error with Try again and
  // a way back, and the wall being replaced was never named in a discard.
  it('says why when the fresh clone after Start over cannot be made', async () => {
    resetWallMock.mockResolvedValueOnce(CLONE).mockRejectedValueOnce(new Error('offline'));
    fetchVersionsMock.mockResolvedValueOnce(CLONE_WITH_PHOTO);
    const { getByText } = await mountReset();
    await act(async () => lastAlertButton('sprayWizard.resume.startOver').onPress());
    expect(getByText('sprayWizard.reset.startFailed')).toBeTruthy();
    expect(getByText('sprayWizard.resume.retry')).toBeTruthy();
    expect(getByText('sprayWizard.back')).toBeTruthy();
    expect(JSON.stringify(discardDraftMock.mock.calls)).not.toContain('old-wall');
  });

  // Owner only, archived, never published, the archive cap: asking again would
  // get the same answer, so only the way back is offered.
  it.each(['resetOwnerOnly', 'archived', 'resetSourceUnpublished', 'archiveLimitReached'])(
    'offers no Try again for a %s refusal',
    async (refusal) => {
      resetWallMock.mockRejectedValueOnce({ refusal });
      const { getByText, queryByText } = await mountReset();
      expect(getByText(`lifecycle:${refusal}`)).toBeTruthy();
      expect(queryByText('sprayWizard.resume.retry')).toBeNull();
      expect(getByText('sprayWizard.back')).toBeTruthy();
    },
  );

  it('sends one reset for two fast taps on Try again', async () => {
    resetWallMock.mockRejectedValueOnce(new Error('offline'));
    const { getByText } = await mountReset();
    let answer: (clone: typeof CLONE) => void = () => {};
    resetWallMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    fetchVersionsMock.mockResolvedValue({ ...CLONE, versions: [] });
    const retry = getByText('sprayWizard.resume.retry');
    await act(async () => {
      retry.click();
      retry.click();
    });
    expect(resetWallMock).toHaveBeenCalledTimes(2);
    await act(async () => answer(CLONE));
    expect(getByText('sprayWizard.reset.heroTitleLibrary')).toBeTruthy();
  });

  // The screen went before the server answered: no prompt over whatever the
  // climber moved on to.
  it('raises no prompt when the screen is gone before the reset answers', async () => {
    let answer: (clone: typeof CLONE) => void = () => {};
    resetWallMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    fetchVersionsMock.mockResolvedValue(CLONE_WITH_PHOTO);
    const view = await mountReset();
    view.unmount();
    await act(async () => answer(CLONE));
    expect(alertMock).not.toHaveBeenCalled();
  });
});

describe('a plain "Add a wall" run and reset clones', () => {
  // The full wall payload no longer carries the reset fields; the lifecycle
  // list says which unfinished wall is a reset's clone, and that one is left
  // to its reset.
  it('does not offer a reset clone back as a new wall', () => {
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    lifecycleQuery.current = {
      data: [{ uuid: 'wall-1', layoutId: 7, archivedAt: null, resetOfWallUuid: 'live-wall', board: null }],
      isFetching: false,
    };
    mountWizard();
    expect(alertMock).not.toHaveBeenCalled();
    expect(listEnabled.walls.at(-1)).toBe(false);
  });

  it('waits for the lifecycle list before deciding', () => {
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    lifecycleQuery.current = { data: undefined, isFetching: true };
    mountWizard();
    expect(alertMock).not.toHaveBeenCalled();
  });

  // On a backend without the archive fields the list fails, the one-wall read
  // fails too, and the check behaves as it always did.
  it('still offers an unfinished wall when the lifecycle list failed', async () => {
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    lifecycleQuery.current = { data: undefined, isFetching: false };
    resetSourceMock.mockResolvedValueOnce(undefined);
    mountWizard();
    await act(async () => {});
    expect(alertMock).toHaveBeenCalledTimes(1);
  });

  // A transient list failure must not offer a reset's clone as a new wall: it
  // would publish through the plain path and never archive the wall it replaces.
  it('asks about the one wall when the list failed, and leaves a clone alone', async () => {
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    lifecycleQuery.current = { data: undefined, isFetching: false };
    resetSourceMock.mockResolvedValueOnce('live-wall');
    mountWizard();
    await act(async () => {});
    expect(resetSourceMock).toHaveBeenCalledWith('wall-1');
    expect(alertMock).not.toHaveBeenCalled();
    expect(listEnabled.walls.at(-1)).toBe(false);
  });
});

// A targeted open: an import-progress row or a notification names the wall and
// the draft. It never asks "resume?" and never reads the my-walls list.
describe('a targeted open (`wallUuid` + `versionId`)', () => {
  const DRAFT_ON_WALL = {
    ...UNFINISHED_WALL,
    versions: [{ id: 'v-1', number: 1, status: 'DRAFT', photo: { url: 'https://img/w.jpg' }, addedHoldCount: 2 }],
  };

  async function mountTargeted(versionId = 'v-1') {
    const view = render(<SprayWallWizardScreen returnTo="/(tabs)/climbs" wallUuid="wall-1" versionId={versionId} />);
    await act(async () => {});
    return view;
  }

  it('says the draft is unavailable, with Back and no retry, when it no longer matches', async () => {
    fetchVersionsMock.mockResolvedValue(DRAFT_ON_WALL);
    const { getByText, queryByText } = await mountTargeted('v-gone');

    expect(getByText('sprayImport.unavailable')).toBeTruthy();
    expect(queryByText('sprayWizard.resume.retry')).toBeNull();
    act(() => getByText('sprayWizard.back').click());
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith('/(tabs)/climbs');
  });

  it('says the wall is unavailable, with Back and no retry, when the viewer cannot edit it', async () => {
    fetchVersionsMock.mockResolvedValue({ ...DRAFT_ON_WALL, viewerCanEdit: false });
    const { getByText, queryByText } = await mountTargeted();

    expect(getByText('sprayImport.unavailable')).toBeTruthy();
    expect(queryByText('sprayWizard.resume.retry')).toBeNull();
    act(() => getByText('sprayWizard.back').click());
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith('/(tabs)/climbs');
  });

  it('offers Try again when the fetch fails, and pressing it fetches again', async () => {
    fetchVersionsMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(DRAFT_ON_WALL);
    const { getByText, queryByText } = await mountTargeted();

    expect(getByText('sprayWizard.resume.checkFailed')).toBeTruthy();
    expect(fetchVersionsMock).toHaveBeenCalledTimes(1);
    await act(async () => getByText('sprayWizard.resume.retry').click());

    expect(fetchVersionsMock).toHaveBeenCalledTimes(2);
    expect(fetchVersionsMock).toHaveBeenLastCalledWith('wall-1');
    expect(queryByText('sprayWizard.resume.checkFailed')).toBeNull();
  });

  it('never asks "resume?" and never turns on the my-walls list', async () => {
    fetchVersionsMock.mockResolvedValue(DRAFT_ON_WALL);
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const { queryByTestId } = await mountTargeted();

    expect(alertMock).not.toHaveBeenCalled();
    expect(fetchVersionsMock).toHaveBeenCalledExactlyOnceWith('wall-1');
    expect(listEnabled.walls.length).toBeGreaterThan(0);
    expect(listEnabled.walls.every((enabled) => enabled === false)).toBe(true);
    expect(listEnabled.lifecycle.every((enabled) => enabled === false)).toBe(true);
    // Went straight to the draft.
    expect(queryByTestId('editor')).not.toBeNull();
  });
});

describe('the header', () => {
  function mountAtPhoto() {
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const view = mountWizard();
    expect(screen.getByTestId('spray-photo-tile')).toBeTruthy();
    return view;
  }

  /** The last title the screen gave the header. */
  function lastTitle(): unknown {
    const calls = setOptionsMock.mock.calls.filter(([options]) => 'title' in (options as object));
    return (calls.at(-1)?.[0] as { title?: unknown } | undefined)?.title;
  }

  it('leads with the X on the photo step and puts Next on the right, off until a photo is picked', () => {
    mountAtPhoto();
    expect(header.leading?.kind).toBe('close');
    expect(header.trailing).toMatchObject({ label: 'sprayWizard.next', disabled: true, prominent: true });
    expect(header.accessory).toBeNull();
    expect(lastTitle()).toBe('sprayWizard.screenTitle');
  });

  it('sends the X through the history, where the leave guard is waiting', () => {
    mountAtPhoto();
    act(() => header.leading?.onPress());
    expect(routerMock.back).toHaveBeenCalledTimes(1);
    expect(routerMock.dismissTo).not.toHaveBeenCalled();
  });

  it('leaves a cold-linked flow for the tab it came from', () => {
    routerMock.canGoBack.mockReturnValueOnce(false);
    mountAtPhoto();
    act(() => header.leading?.onPress());
    expect(routerMock.dismissTo).toHaveBeenCalledExactlyOnceWith('/(tabs)/climbs');
  });

  it('steps back with a chevron from the corners, with Next on the right whether or not they moved', async () => {
    const { getByText } = mountAtPhoto();
    await pickLibraryPhoto(getByText);
    act(() => header.trailing?.onPress());
    expect(screen.queryByTestId('spray-photo-tile')).toBeNull();
    expect(header.leading).toMatchObject({ kind: 'back', disabled: false });
    expect(header.trailing).toMatchObject({ label: 'sprayWizard.next', disabled: false });
    expect(header.accessory).toBeNull();
    expect(lastTitle()).toBe('');

    act(() => header.leading?.onPress());
    expect(routerMock.back).not.toHaveBeenCalled();
    expect(screen.getByTestId('spray-photo-tile')).toBeTruthy();
    expect(header.leading?.kind).toBe('close');
    expect(lastTitle()).toBe('sprayWizard.screenTitle');
  });

  it('Android Back: falls through on step 1, steps back on a chevron step, cancels the crop, holds while busy', async () => {
    const wallPhoto = await import('../../../lib/spray/wall-photo');
    // A crop render that never finishes: the flow stays busy on the crop step.
    vi.mocked(wallPhoto.renderWallPhotoEdit).mockReturnValue(new Promise(() => {}));

    const { getByText, queryByTestId } = mountAtPhoto();
    const unsubscribe = hardwareBack.focusEffect?.();
    const pressBack = () => {
      let handled: boolean | undefined;
      act(() => {
        handled = hardwareBack.handler?.();
      });
      return handled;
    };

    // Step 1: falls through to the stack, which the leave guard intercepts.
    expect(pressBack()).toBe(false);

    // A chevron step (the corners): steps back inside the flow, never popping the route.
    await pickLibraryPhoto(getByText);
    act(() => header.trailing?.onPress());
    expect(screen.queryByTestId('spray-photo-tile')).toBeNull();
    expect(pressBack()).toBe(true);
    expect(screen.getByTestId('spray-photo-tile')).toBeTruthy();
    expect(routerMock.back).not.toHaveBeenCalled();

    // The crop step: Back is its Cancel.
    act(() => getByText('sprayWizard.photo.adjust').click());
    expect(queryByTestId('crop')).not.toBeNull();
    expect(pressBack()).toBe(true);
    expect(queryByTestId('crop')).toBeNull();
    expect(screen.getByTestId('spray-photo-tile')).toBeTruthy();

    // Busy: the crop is rendering. Back is swallowed and nothing moves.
    act(() => getByText('sprayWizard.photo.adjust').click());
    act(() => hardwareBack.adjustProps?.onDone({ quarterTurns: 1, crop: { left: 0, top: 0, right: 1, bottom: 1 } }));
    expect(pressBack()).toBe(true);
    expect(queryByTestId('crop')).not.toBeNull();
    expect(screen.queryByTestId('spray-photo-tile')).toBeNull();
    expect(routerMock.back).not.toHaveBeenCalled();

    // Unfocused, it stops listening.
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }
    expect(hardwareBack.handler).toBeNull();
  });
});

describe('the opener', () => {
  function mountAtPhoto(element = <SprayWallWizardScreen returnTo="/(tabs)/climbs" />) {
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    return render(element);
  }

  it('is one big tile that opens the camera, with the library, one tip and the guide under it', async () => {
    camera.available = true;
    const wallPhoto = await import('../../../lib/spray/wall-photo');
    vi.mocked(wallPhoto.pickWallPhotoFromCamera).mockResolvedValueOnce({ outcome: 'cancelled' } as unknown as Awaited<
      ReturnType<typeof wallPhoto.pickWallPhotoFromCamera>
    >);
    const { getByText, getByTestId, queryByText } = mountAtPhoto();
    expect(getByTestId('spray-photo-tile').getAttribute('aria-label')).toBe('sprayWizard.photo.heroTitle');
    expect(getByText('sprayWizard.photo.heroBody')).toBeTruthy();
    expect(getByText('sprayWizard.photo.fromLibrary')).toBeTruthy();
    expect(getByText('sprayWizard.photo.tip')).toBeTruthy();
    expect(getByTestId('spray-photo-guide')).toBeTruthy();
    // No step counter on the opener.
    expect(queryByText('sprayWizard.stepCounter')).toBeNull();
    await act(async () => getByTestId('spray-photo-tile').click());
    expect(wallPhoto.pickWallPhotoFromCamera).toHaveBeenCalledOnce();
    expect(wallPhoto.pickWallPhotoFromLibrary).not.toHaveBeenCalled();
  });

  it('opens the photos from the tile on a phone without a camera, and offers no second button', async () => {
    const { getByText, queryByText } = mountAtPhoto();
    expect(getByText('sprayWizard.photo.heroBodyLibrary')).toBeTruthy();
    expect(queryByText('sprayWizard.photo.fromLibrary')).toBeNull();
    await pickLibraryPhoto(getByText);
    const wallPhoto = await import('../../../lib/spray/wall-photo');
    expect(wallPhoto.pickWallPhotoFromLibrary).toHaveBeenCalledOnce();
  });

  it('shows the picked photo in the tile, with crop and change under it, and drops the tip', async () => {
    const { getByText, getByTestId, queryByText, queryByTestId } = mountAtPhoto();
    await pickLibraryPhoto(getByText);
    expect(getByTestId('spray-photo-preview')).toBeTruthy();
    expect(getByText('sprayWizard.photo.adjust')).toBeTruthy();
    expect(getByText('sprayWizard.photo.change')).toBeTruthy();
    const photoTile = getByTestId('spray-photo-tile');
    for (const action of [getByText('sprayWizard.photo.adjust'), getByText('sprayWizard.photo.change')]) {
      expect(photoTile.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }
    expect(queryByText('sprayWizard.photo.retake')).toBeNull();
    expect(queryByText('sprayWizard.photo.tip')).toBeNull();
    expect(queryByTestId('spray-photo-guide')).toBeNull();
    // A tap on the photo opens the crop.
    act(() => getByTestId('spray-photo-tile').click());
    expect(getByTestId('crop')).toBeTruthy();
  });

  it('names the picked photo tile apart from the crop button, with crop as its hint', async () => {
    const { getByText, getByTestId } = mountAtPhoto();
    expect(getByTestId('spray-photo-how-it-works').getAttribute('aria-label')).toBe(
      'sprayWizard.photo.howItWorks.step, sprayWizard.photo.howItWorks.step, sprayWizard.photo.howItWorks.step',
    );
    await pickLibraryPhoto(getByText);
    expect(getByTestId('spray-photo-tile').getAttribute('aria-label')).toBe('sprayWizard.photo.tileLabel');
    expect(screen.queryByTestId('spray-photo-how-it-works')).toBeNull();
  });

  it('offers Change photo, not Retake, for a library pick on a camera build', async () => {
    camera.available = true;
    const wallPhoto = await import('../../../lib/spray/wall-photo');
    vi.mocked(wallPhoto.pickWallPhotoFromLibrary).mockResolvedValueOnce({
      outcome: 'picked',
      photo: PICKED_PHOTO,
    } as unknown as Awaited<ReturnType<typeof wallPhoto.pickWallPhotoFromLibrary>>);
    const { getByText, queryByText } = mountAtPhoto();
    await act(async () => getByText('sprayWizard.photo.fromLibrary').click());
    expect(getByText('sprayWizard.photo.change')).toBeTruthy();
    expect(queryByText('sprayWizard.photo.retake')).toBeNull();
  });

  it('says Retake where there is a camera', async () => {
    camera.available = true;
    const wallPhoto = await import('../../../lib/spray/wall-photo');
    vi.mocked(wallPhoto.pickWallPhotoFromCamera).mockResolvedValueOnce({
      outcome: 'picked',
      photo: PICKED_PHOTO,
    } as unknown as Awaited<ReturnType<typeof wallPhoto.pickWallPhotoFromCamera>>);
    const { getByText, getByTestId, queryByText } = mountAtPhoto();
    await act(async () => getByTestId('spray-photo-tile').click());
    expect(getByText('sprayWizard.photo.retake')).toBeTruthy();
    expect(queryByText('sprayWizard.photo.change')).toBeNull();
  });

  it('warns about Offline mode before the upload tries', () => {
    connectivity.reason = 'offline_mode';
    const { getByTestId } = mountAtPhoto();
    expect(getByTestId('spray-photo-offline').textContent).toBe('sprayWizard.upload.offlineMode');
  });
});

describe('the details step', () => {
  /** The resumed wall, as the server holds it: named, at 45°, Public waiting for the first publish. */
  const RESUMED = {
    ...WALL_WITH_SAVED_DRAFT,
    board: {
      uuid: 'wall-1',
      name: 'Garage wall',
      angle: 45,
      isPublic: false,
      isUnlisted: false,
      hideLocation: true,
      locationName: null,
      latitude: null,
      longitude: null,
      gymUuid: null,
      gymName: null,
    },
    pendingVisibility: { isPublic: true, isUnlisted: false },
  };
  const CHOICE = { selectedId: 'aura-outline', dim: 0.4, background: 'hold-cutouts', backgroundTouched: true };

  /** Resume the saved draft, commit its holds, keep its background and confirm a look. */
  async function reachDetails(wall: unknown = RESUMED) {
    fetchVersionsMock.mockResolvedValue(wall);
    setWalls({ data: [UNFINISHED_WALL], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const view = mountWizard();
    await act(async () => lastAlertButton('sprayWizard.resume.pickUp').onPress());
    act(() => editorProps.last?.onCommitted?.({ written: 0, removed: 0, holdCount: 2 }));
    expect(lookProps.last?.phase).toBe('background');
    expect(lookProps.last?.forwardLabel).toBe('sprayWizard.next');
    act(() => lookProps.last?.onBackgroundConfirmed());
    expect(lookProps.last?.forwardLabel).toBe('sprayWizard.next');
    expect(lookProps.last?.confirmWithoutLabel).toBe('sprayWizard.look.continueWithout');
    act(() => lookProps.last?.onConfirmed(CHOICE));
    expect(view.getByTestId('spray-details-step')).toBeTruthy();
    return view;
  }

  /** The name row, then the rename sheet's field, as a climber would. */
  function rename(name: string) {
    act(() => screen.getByRole('button', { name: 'sprayWizard.details.name' }).click());
    expect(nameSheet.last?.visible).toBe(true);
    act(() => {
      fireEvent.change(screen.getByTestId('wall-name-input'), { target: { value: name } });
    });
  }

  /** The last title the screen gave the header. */
  function lastTitle(): unknown {
    const calls = setOptionsMock.mock.calls.filter(([options]) => 'title' in (options as object));
    return (calls.at(-1)?.[0] as { title?: unknown } | undefined)?.title;
  }

  it('opens prefilled from the wall, with the visibility waiting for the publish', async () => {
    await reachDetails();
    expect(lastTitle()).toBe('sprayWizard.details.title');
    expect(screen.getByRole('button', { name: 'sprayWizard.details.name' }).textContent).toContain('Garage wall');
    // The row says private; the parked choice is what the climber picked.
    expect(screen.getByRole('radio', { name: 'mobile.sprayVisibility.public' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByText('sprayWizard.details.angle')).toBeTruthy();
    expect(header.trailing).toMatchObject({ label: 'sprayWizard.details.save', disabled: false, prominent: true });
    expect(header.leading?.kind).toBe('back');
  });

  it('sends the visibility the climber switches to', async () => {
    updateDetailsMock.mockResolvedValue({ board: { uuid: 'wall-1', name: 'Garage wall' } });
    await reachDetails();
    act(() => screen.getByRole('radio', { name: 'mobile.sprayVisibility.unlisted' }).click());
    await act(async () => header.trailing?.onPress());
    expect(updateDetailsMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ uuid: 'wall-1', isPublic: false, isUnlisted: true }),
    );
  });

  it('publishes on Save with no update call when nothing changed', async () => {
    await reachDetails();
    await act(async () => header.trailing?.onPress());
    expect(updateDetailsMock).not.toHaveBeenCalled();
    expect(publishMock).toHaveBeenCalledExactlyOnceWith('v-1');
  });

  it('sends one update with only what changed, then publishes', async () => {
    updateDetailsMock.mockResolvedValue({ board: { uuid: 'wall-1', name: 'The Cave' } });
    await reachDetails();
    rename('The Cave');
    expect(nameSheet.last?.visible).toBe(false);
    expect(screen.getByRole('button', { name: 'sprayWizard.details.name' }).textContent).toContain('The Cave');
    await act(async () => header.trailing?.onPress());
    expect(updateDetailsMock).toHaveBeenCalledExactlyOnceWith({ uuid: 'wall-1', name: 'The Cave' });
    expect(publishMock).toHaveBeenCalledExactlyOnceWith('v-1');
  });

  it('says a failed save inline, publishes nothing, and Save sends the same change again', async () => {
    updateDetailsMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ board: { uuid: 'wall-1', name: 'The Cave' } });
    const { getByText, queryByText } = await reachDetails();
    rename('The Cave');
    await act(async () => header.trailing?.onPress());
    expect(getByText('sprayWizard.details.saveFailed')).toBeTruthy();
    expect(publishMock).not.toHaveBeenCalled();
    expect(header.trailing).toMatchObject({ label: 'sprayWizard.details.save', disabled: false });

    await act(async () => header.trailing?.onPress());
    expect(updateDetailsMock).toHaveBeenCalledTimes(2);
    expect(updateDetailsMock).toHaveBeenLastCalledWith({ uuid: 'wall-1', name: 'The Cave' });
    expect(queryByText('sprayWizard.details.saveFailed')).toBeNull();
    expect(publishMock).toHaveBeenCalledExactlyOnceWith('v-1');
  });

  it("says a failed save in our words, never the server's", async () => {
    updateDetailsMock.mockRejectedValueOnce(new Error('Failed query: insert into "board_layouts" params: spray,1,1'));
    const { getByText, queryByText } = await reachDetails();
    rename('The Cave');
    await act(async () => header.trailing?.onPress());
    expect(getByText('sprayWizard.details.saveFailed')).toBeTruthy();
    expect(queryByText(/Failed query/)).toBeNull();
  });

  it("says a failed publish in our words, never the server's", async () => {
    publishMock.mockRejectedValueOnce(new Error('Failed query: insert into "board_layouts" params: spray,1,1'));
    const { getByText, queryByText } = await reachDetails();
    await act(async () => header.trailing?.onPress());
    expect(getByText('sprayWizard.publish.failed')).toBeTruthy();
    expect(queryByText(/Failed query/)).toBeNull();
  });

  it('says the owner-only refusal in our words', async () => {
    updateDetailsMock.mockRejectedValueOnce({ code: 'SPRAY_WALL_VISIBILITY_OWNER_ONLY' });
    const { getByText } = await reachDetails();
    rename('The Cave');
    await act(async () => header.trailing?.onPress());
    expect(getByText('mobile.sprayVisibility.ownerOnlyError')).toBeTruthy();
  });

  it('steps back to the look with the choice it confirmed', async () => {
    await reachDetails();
    act(() => header.leading?.onPress());
    expect(lookProps.last?.phase).toBe('look');
    expect(lookProps.last?.initialChoice).toEqual(CHOICE);
    expect(routerMock.back).not.toHaveBeenCalled();
  });

  // The parked Public pair is what the wall is about to be: the repair write
  // after the publish re-states it, and the funnel reports it.
  it('publishes a resumed wall Public on an untouched Save, repairing it after the publish', async () => {
    publishMock.mockImplementation(async () => ({ id: 'v-1' }));
    await reachDetails();
    await act(async () => header.trailing?.onPress());
    expect(updateDetailsMock).not.toHaveBeenCalled();
    expect(publishMock).toHaveBeenCalledExactlyOnceWith('v-1');
    expect(updateVisibilityMock).toHaveBeenCalledWith({ uuid: 'wall-1', isPublic: true, isUnlisted: false });
    expect(trackMock).toHaveBeenCalledWith(undefined, expect.objectContaining({ isPublic: true, resumed: true }));
  });

  // A visibility policy can clamp the choice: the server's answer, not what was
  // sent, is what the repair write and the funnel follow.
  it('follows the save response when the server clamps the visibility', async () => {
    publishMock.mockImplementation(async () => ({ id: 'v-1' }));
    updateDetailsMock.mockResolvedValue({
      ...RESUMED,
      board: { ...RESUMED.board, name: 'The Cave', isPublic: false, isUnlisted: false },
      pendingVisibility: null,
    });
    await reachDetails();
    rename('The Cave');
    await act(async () => header.trailing?.onPress());
    expect(updateDetailsMock).toHaveBeenCalledExactlyOnceWith({ uuid: 'wall-1', name: 'The Cave' });
    expect(publishMock).toHaveBeenCalledExactlyOnceWith('v-1');
    // Clamped to private: nothing to re-state, and the event says private.
    expect(updateVisibilityMock).not.toHaveBeenCalled();
    expect(trackMock).toHaveBeenCalledWith(undefined, expect.objectContaining({ isPublic: false }));
  });

  it('holds the form still while a save is out', async () => {
    updateDetailsMock.mockImplementation(() => new Promise(() => {}));
    await reachDetails();
    rename('The Cave');
    await act(async () => header.trailing?.onPress());
    expect(header.trailing).toMatchObject({ label: 'sprayWizard.details.save', disabled: true, loading: true });
    expect(header.leading).toMatchObject({ kind: 'back', disabled: true });
  });
});

describe('creating the wall at the upload', () => {
  /** A fresh run with nothing to resume, a photo picked, through the corners to the upload. */
  async function reachUpload() {
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const view = mountWizard();
    await pickLibraryPhoto(view.getByText);
    act(() => header.trailing?.onPress()); // photo → corners
    await act(async () => header.trailing?.onPress()); // corners → upload
    return view;
  }

  it('creates the wall with the default name, 40°, link-only sharing and the location hidden', async () => {
    createWallMock.mockResolvedValue({
      uuid: 'wall-9',
      layoutId: 9,
      viewerCanEdit: true,
      board: { uuid: 'wall-9', name: "Marco's spray wall", angle: 40, isPublic: false, isUnlisted: false },
    });
    uploadPhotoMock.mockImplementation(() => new Promise(() => {}));
    await reachUpload();
    expect(createWallMock).toHaveBeenCalledExactlyOnceWith({
      name: "Marco's spray wall",
      angle: 40,
      isPublic: false,
      isUnlisted: true,
      hideLocation: true,
      locationName: undefined,
      latitude: undefined,
      longitude: undefined,
      gymUuid: undefined,
      trainingConsent: true,
    });
  });

  it('creates the wall with training off when the photo-step switch was turned off', async () => {
    createWallMock.mockResolvedValue({
      uuid: 'wall-9',
      layoutId: 9,
      viewerCanEdit: true,
      board: {
        uuid: 'wall-9',
        name: "Marco's spray wall",
        ownerId: 'me',
        angle: 40,
        isPublic: false,
        isUnlisted: false,
      },
    });
    uploadPhotoMock.mockImplementation(() => new Promise(() => {}));
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const view = mountWizard();
    act(() => view.getByTestId('builder-consent').click());
    await pickLibraryPhoto(view.getByText);
    // The choice survives picking the photo and moving through the corners.
    expect(view.getByTestId('builder-consent').getAttribute('aria-pressed')).toBe('false');
    act(() => header.trailing?.onPress());
    await act(async () => header.trailing?.onPress());
    expect(createWallMock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ trainingConsent: false }));
    expect(uploadPhotoMock).toHaveBeenCalledOnce();
  });

  it('offers no Try again for a wall-cap refusal, which would only say the same', async () => {
    createWallMock.mockRejectedValue({ code: 'SPRAY_WALL_LIMIT_REACHED' });
    setOptionsMock.mockClear();
    const { getByText } = await reachUpload();
    expect(getByText('sprayCaps.walls')).toBeTruthy();
    // Nothing on the right: the step clears what the corners step left there.
    expect(header.trailing?.label).not.toBe('sprayWizard.upload.retry');
    const rightWrites = setOptionsMock.mock.calls.filter(([options]) => 'headerRight' in (options as object));
    expect(rightWrites.at(-1)?.[0]).toEqual({ headerRight: undefined, unstable_headerRightItems: undefined });
  });

  it('offers Try again for anything else', async () => {
    createWallMock.mockRejectedValue(new Error('boom'));
    await reachUpload();
    expect(header.trailing?.label).toBe('sprayWizard.upload.retry');
  });

  it("never shows the server's own words for a failure we have no code for", async () => {
    createWallMock.mockRejectedValue(new Error('Failed query: insert into "board_layouts" params: spray,1,1'));
    const { getByTestId } = await reachUpload();
    expect(getByTestId('scan-photo').textContent).toBe('sprayWizard.upload.failed');
  });

  it('keeps the photo on screen while it goes up, and says leaving is safe once the wall exists', async () => {
    createWallMock.mockResolvedValue({
      uuid: 'wall-9',
      layoutId: 9,
      viewerCanEdit: true,
      board: { uuid: 'wall-9', name: "Marco's spray wall", angle: 40, isPublic: false, isUnlisted: false },
    });
    uploadPhotoMock.mockImplementation(() => new Promise(() => {}));
    const { getByTestId } = await reachUpload();
    expect(getByTestId('scan-photo').textContent).toBe('sprayWizard.upload.working sprayWizard.upload.resumeHint');
  });
});

describe('the details step on every road in', () => {
  const PHOTO_UPLOAD = { photoId: 'photo-1', width: 4032, height: 3024, determinate: true };

  // A wall created in this run: what `createSprayWall` answered is the
  // baseline, so a Save that touches nothing sends nothing.
  it('sends no update on an untouched Save after creating the wall', async () => {
    createWallMock.mockResolvedValue({
      uuid: 'wall-9',
      layoutId: 9,
      viewerCanEdit: true,
      board: { uuid: 'wall-9', name: "Marco's spray wall", angle: 40, isPublic: false, isUnlisted: false },
    });
    uploadPhotoMock.mockResolvedValue(PHOTO_UPLOAD);
    createVersionMock.mockResolvedValue({ id: 'v-9', number: 1 });
    setWalls({ data: [], isFetching: false, dataUpdatedAt: AFTER_MOUNT() });
    const view = mountWizard();
    await pickLibraryPhoto(view.getByText);
    act(() => header.trailing?.onPress()); // photo → corners
    await act(async () => header.trailing?.onPress()); // corners → upload → detect
    expect(createVersionMock).toHaveBeenCalledOnce();
    act(() => detectionProps.last?.onManual());
    act(() => editorProps.last?.onCommitted?.({ written: 3, removed: 0, holdCount: 3 }));
    act(() => lookProps.last?.onBackgroundConfirmed());
    act(() =>
      lookProps.last?.onConfirmed({
        selectedId: 'aura-outline',
        dim: null,
        background: 'photo',
        backgroundTouched: false,
      }),
    );
    expect(view.getByTestId('spray-details-step')).toBeTruthy();
    await act(async () => header.trailing?.onPress());
    expect(updateDetailsMock).not.toHaveBeenCalled();
    expect(publishMock).toHaveBeenCalledExactlyOnceWith('v-9');
  });

  it('prefills the details from the wall a targeted open names', async () => {
    fetchVersionsMock.mockResolvedValue({
      ...UNFINISHED_WALL,
      board: { uuid: 'wall-1', name: 'Garage wall', angle: 45, isPublic: false, isUnlisted: false },
      pendingVisibility: { isPublic: false, isUnlisted: true },
      versions: [{ id: 'v-1', number: 1, status: 'DRAFT', photo: { url: 'https://img/w.jpg' }, addedHoldCount: 2 }],
    });
    const view = render(<SprayWallWizardScreen returnTo="/(tabs)/climbs" wallUuid="wall-1" versionId="v-1" />);
    await act(async () => {});
    act(() => editorProps.last?.onCommitted?.({ written: 0, removed: 0, holdCount: 2 }));
    act(() => lookProps.last?.onBackgroundConfirmed());
    act(() =>
      lookProps.last?.onConfirmed({
        selectedId: 'aura-outline',
        dim: null,
        background: 'photo',
        backgroundTouched: false,
      }),
    );
    expect(view.getByRole('button', { name: 'sprayWizard.details.name' }).textContent).toContain('Garage wall');
    expect(view.getByRole('radio', { name: 'mobile.sprayVisibility.unlisted' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await act(async () => header.trailing?.onPress());
    expect(updateDetailsMock).not.toHaveBeenCalled();
  });
});
