// @vitest-environment jsdom
import {
  createElement,
  useState,
  useImperativeHandle,
  useEffect,
  type ComponentProps,
  type ReactNode,
  type ReactElement,
  type Ref,
} from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assignLedIndices,
  bindLedPositionsToHoles,
  buildSprayLedMapping,
  createWiring,
  createLedStripes,
  moveLedStripeEndpoint,
  setLedStripeCount,
  DEFAULT_TNUT_CORNERS,
  generateLedPositions,
  generateTnutGrid,
  type Quad,
  type TnutLayout,
  type TnutPoint,
} from '@boardsesh/spray-wall-geometry';
import type { SprayLookPreviewSource } from '../../../lib/spray/spray-look-preview';
import type { SprayCornerMarker } from '../SprayCornerMarker';
import type { SprayPhotoCanvasProps } from '../SprayPhotoCanvas';
import type { LedPosition } from '@boardsesh/spray-wall-geometry';
type HoleEditorProps = {
  source: SprayLookPreviewSource;
  photoUri: string;
  holes: TnutPoint[];
  maxWidth: number;
  maxHeight: number;
  onTap: (point: TnutPoint, width: number, height: number) => void;
};
import {
  readTnutCalibrationSession,
  updateTnutCalibrationSession,
  closeTnutCalibrationSession,
} from '../../../lib/spray/tnut-calibration-session';

type HeaderAction = { onPress: () => void; disabled?: boolean; label?: string };
type HeaderActions = { leading: HeaderAction; trailing: HeaderAction };
const controls = vi.hoisted(() => ({
  header: null as HeaderActions | null,
  corner: null as ComponentProps<typeof SprayCornerMarker> | null,
  canvas: null as Omit<SprayPhotoCanvasProps, 'maxWidth' | 'maxHeight'> | null,
  editor: null as HoleEditorProps | null,
  leave: null as ((confirm: () => void) => void) | null,
  authenticated: true,
  viewerId: 'viewer-1' as string | null,
  back: vi.fn(),
  push: vi.fn(),
  confirm: vi.fn(),
  scrollTo: vi.fn(),
}));
const backend = vi.hoisted(() => ({
  fetch: vi.fn(),
  source: null as SprayLookPreviewSource | null,
  cache: vi.fn(),
  sourceFromRenderData: vi.fn(),
  client: { invalidateQueries: vi.fn() },
}));
const storage = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));

vi.mock('expo-router', () => ({
  useRouter: () => ({ back: controls.back, push: controls.push }),
  useIsFocused: () => true,
}));
const preview = vi.hoisted(() => ({
  available: true,
  state: 'idle',
  error: null,
  show: vi.fn(),
  showPair: vi.fn(),
  stop: vi.fn(),
  lightAll: vi.fn(),
  chase: vi.fn(),
}));
vi.mock('../../../lib/spray/use-spray-led-preview', () => ({ useSprayLedPreview: () => preview }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../SegmentedControl', () => ({
  SegmentedControl: () => null,
}));
vi.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 56 }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => backend.client }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: controls.authenticated }) }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => controls.confirm }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => controls.viewerId }));
vi.mock('../../../hooks/use-transparent-header-inset', () => ({ useTransparentHeaderInset: () => 0 }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../../hooks/use-keyboard-height', () => ({ useKeyboardHeight: () => 0 }));
vi.mock('../../../hooks/use-header-actions', () => ({
  useHeaderActions: (actions: HeaderActions) => {
    controls.header = actions;
  },
}));
vi.mock('../use-spray-wizard-leave-guard', () => ({
  useSprayWizardLeaveGuard: (leave: (confirm: () => void) => void) => {
    controls.leave = leave;
  },
}));
vi.mock('../../../lib/spray/spray-wall-loader', () => ({
  fetchSprayWallRenderData: backend.fetch,
  sprayWallPublishedRenderDataQueryKey: (wallUuid: string, generation: number) => ['wall', wallUuid, generation],
}));
vi.mock('../../../lib/spray/spray-wall-registry', () => ({ sprayWallViewerGeneration: () => 7 }));
vi.mock('../../../lib/spray/spray-photo-cache', () => ({ ensureSprayPhotoCached: backend.cache }));
vi.mock('../../../lib/spray/spray-look-preview', () => ({
  lookPreviewSourceFromRenderData: backend.sourceFromRenderData,
  cachedPhotoUri: (path: string | null) => (path?.startsWith('/') ? `file://${path}` : path),
}));
vi.mock('../../../lib/spray/spray-wall-tnut-store', () => ({
  loadSprayWallTnutLayout: storage.load,
  saveSprayWallTnutLayout: storage.save,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: {
        count?: number;
        label?: string;
      },
    ) => {
      if (options?.count !== undefined) {
        return `${key}:${options.count}`;
      } else {
        if (options?.label) {
          return `${key}:${options.label}`;
        } else {
          return key;
        }
      }
    },
  }),
}));
vi.mock('react-native', () => ({
  Keyboard: { dismiss: vi.fn() },
  TextInput: { State: { currentlyFocusedInput: () => undefined } },
  Platform: { OS: 'android' },
  Modal: ({ visible = true, children }: { visible?: boolean; children?: ReactNode }) =>
    visible ? createElement('div', { role: 'dialog' }, children) : null,
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  ScrollView: ({
    children,
    ref,
    onLayout,
  }: {
    children?: ReactNode;
    ref: Ref<{ scrollTo: typeof controls.scrollTo }>;
    onLayout: (event: { nativeEvent: { layout: { width: number } } }) => void;
  }) => {
    useEffect(() => {
      onLayout({ nativeEvent: { layout: { width: 400 } } });
    }, [onLayout]);
    useImperativeHandle(ref, () => ({ scrollTo: controls.scrollTo }));
    return createElement('div', null, children);
  },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 400, height: 800 }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    selection: { text: '#111111', checkmark: '#00AA55', fill: 'rgba(0, 170, 85, 0.18)' },
    systemColors: { background: '#fff', secondaryLabel: '#666', separator: '#ccc', secondaryGroupedBackground: '#eee' },
    brandColors: { primary: '#628', error: '#900' },
    spacing: [0, 4, 8, 12, 16, 20, 24],
  }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Button', () => ({
  Button: ({
    title,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    title: string;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress: () => void;
  }) => createElement('button', { disabled, onClick: onPress, 'aria-label': accessibilityLabel }, title),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    accessibilityRole,
    accessibilityLabel,
    accessibilityState,
    disabled,
  }: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityState?: { checked?: boolean };
    disabled?: boolean;
  }) =>
    createElement(
      'button',
      {
        onClick: onPress,
        disabled,
        role: accessibilityRole,
        'aria-label': accessibilityLabel,
        'aria-checked': accessibilityState?.checked,
      },
      children,
    ),
}));
vi.mock('../../board-discovery/BoardMetaFields', () => ({
  BuilderTextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
  }: {
    value: string;
    onChangeText: (text: string) => void;
    accessibilityLabel: string;
  }) =>
    createElement('input', {
      value,
      'aria-label': accessibilityLabel,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
    }),
}));
vi.mock('../TnutPatternThumbnail', () => ({ TnutPatternThumbnail: () => null }));
vi.mock('../LedPlacementThumbnail', () => ({
  LedPlacementThumbnail: ({ placement, firstRowOffset }: { placement: string; firstRowOffset?: boolean }) =>
    placement === 'alternating'
      ? createElement('div', {
          'data-testid': 'alternating-thumbnail',
          'data-first-row-offset': String(firstRowOffset),
        })
      : null,
}));
vi.mock('../FlattenedSprayPhoto', () => ({
  FlattenedSprayPhoto: ({ photoUri }: { photoUri: string }) =>
    createElement('div', { 'data-testid': 'rectified-photo', 'data-uri': photoUri }),
}));
vi.mock('../SprayCornerMarker', () => ({
  SprayCornerMarker: (props: ComponentProps<typeof SprayCornerMarker>) => {
    controls.corner = props;
    return createElement('div', { 'data-testid': 'corner-marker' }, props.renderBackdrop?.(320, 448));
  },
}));
vi.mock('../CablePatternThumbnail', () => ({ CablePatternThumbnail: () => null }));
vi.mock('../SpraySetupOverlay', () => ({ SpraySetupOverlay: () => null, SPRAY_CABLE_COLOR: '#0891B2' }));
vi.mock('../SprayLedToolIcon', () => ({ SprayLedToolIcon: () => null }));
vi.mock('../SprayPhotoStage', () => ({
  SprayPhotoStage: ({
    canvas,
    width,
    overlayTools,
  }: {
    overlayTools?: ReactNode;
    canvas: Omit<SprayPhotoCanvasProps, 'maxWidth' | 'maxHeight'>;
    width: number;
  }) => {
    controls.canvas = canvas;
    const zoom = { value: 1 } as import('react-native-reanimated').SharedValue<number>;
    const pan = { value: 0 } as import('react-native-reanimated').SharedValue<number>;
    const drag = { value: null } as never;
    const overlay = canvas.renderOverlay?.(500, 700, zoom, pan, pan, drag) as ReactElement<{
      holes: TnutPoint[];
      leds?: LedPosition[];
      wiring?: { paths: string[][] };
    }>;
    controls.editor = {
      source: canvas.source,
      photoUri: canvas.photoUri,
      holes: overlay.props.holes,
      maxWidth: width,
      maxHeight: width * 1.4,
      onTap: canvas.onTap ?? (() => {}),
    };
    return createElement(
      'div',
      {
        'data-testid': 'hole-editor',
        'data-count': overlay.props.holes.length,
        'data-led-count': overlay.props.leds?.length ?? 0,
        'data-wired': overlay.props.wiring?.paths.flat().length ?? 0,
      },
      overlayTools,
    );
  },
}));

import { SprayWallLedSetupScreen } from '../SprayWallLedSetupScreen';
import { SprayLedMapEditor } from '../SprayLedMapEditor';
import {
  notifySprayWallLedServerChange,
  notifySprayWallLedUploadOutcome,
} from '../../../lib/spray/spray-wall-led-cache';

const photoSource: SprayLookPreviewSource = {
  layoutId: 12,
  versionId: 34,
  photoUrl: 'https://example.com/wall.jpg?signature=private-temporary-url',
  photoExpiresAt: '2030-01-01T00:00:00Z',
  photo: { width: 1000, height: 1400 },
  frame: { width: 500, height: 700 },
  homography: [0.5, 0, 0, 0, 0.5, 0, 0, 0, 1],
  holds: [],
};
const photoKey = () => JSON.stringify([photoSource.frame.width, photoSource.frame.height, photoSource.homography]);
const savedLayout = (): TnutLayout => ({
  version: 1,
  photoKey: photoKey(),
  pattern: 'grid',
  rows: 8,
  columns: 8,
  firstRowOffset: false,
  corners: DEFAULT_TNUT_CORNERS,
  holes: [{ x: 0.3, y: 0.4 }],
});
const button = (name: string) => screen.getByRole('button', { name: `sprayLedSetup.${name}` });
const radio = (name: string) => screen.getByRole('radio', { name: `sprayLedSetup.${name}` });
const field = (name: string) => screen.getByRole('textbox', { name: `sprayLedSetup.${name}` }) as HTMLInputElement;
function next() {
  act(() => controls.header?.trailing.onPress());
}
function advanceToWiring() {
  next(); // LED positions
  next(); // holds and LEDs
  next(); // cable pattern
  if (screen.queryByText('sprayLedSetup.holdLedsAboveTitle')) {
    next();
  }
  next(); // cable start
  next(); // initial skip
  next(); // cable editor
}
function finish() {
  advanceToWiring();
  next(); // skipped LEDs
  next(); // Test LEDs
  next(); // save
}
function back() {
  act(() => controls.header?.leading.onPress());
}
let resolveConfirm: ((confirmed: boolean) => void) | undefined;
async function respondToConfirm(confirmed: boolean) {
  const resolve = resolveConfirm;
  if (!resolve) {
    throw new Error('No confirmation to answer');
  }
  resolveConfirm = undefined;
  await act(async () => resolve(confirmed));
}
const savedWithLeds = (): TnutLayout => {
  const layout: TnutLayout = { ...savedLayout(), ledPlacement: 'center' };
  return { ...layout, ledPositions: generateLedPositions(layout) };
};
const lastSaved = () => storage.save.mock.calls.at(-1)?.[1] as TnutLayout;
async function openOnLedStep() {
  const view = await open();
  next();
  next();
  next();
  await screen.findByText('sprayLedSetup.ledHint');
  return view;
}
function tap(point: TnutPoint) {
  act(() => controls.editor?.onTap(point, 500, 700));
}
async function open() {
  const view = render(<SprayWallLedSetupScreen wallUuid="wall-1" />);
  await screen.findByText('sprayLedSetup.patternTitle');
  return view;
}
function expectHoles(count: number) {
  expect(screen.getByTestId('hole-editor').getAttribute('data-count')).toBe(String(count));
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveConfirm = undefined;
  controls.confirm.mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        resolveConfirm = resolve;
      }),
  );
  preview.show.mockReset().mockResolvedValue(true);
  preview.showPair.mockReset().mockResolvedValue('pair');
  preview.available = true;
  preview.state = 'lit';
  preview.error = null;
  controls.header = null;
  controls.corner = null;
  controls.editor = null;
  controls.leave = null;
  controls.authenticated = true;
  controls.viewerId = 'viewer-1';
  backend.source = structuredClone(photoSource);
  backend.fetch.mockReset().mockResolvedValue({
    wall: { viewerCanEdit: true, layoutId: 12, currentVersion: { id: 34 }, board: { ownerId: 'viewer-1' } },
    holds: [],
  });
  backend.sourceFromRenderData.mockReset().mockImplementation(() => backend.source);
  backend.cache.mockReset().mockResolvedValue('/cache/wall.jpg');
  backend.client.invalidateQueries.mockReset().mockResolvedValue(undefined);
  storage.load.mockReset().mockResolvedValue(null);
  storage.save.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('Light and tap controller acknowledgement', () => {
  function openCable(initialSkip = 0) {
    const onChange = vi.fn();
    const initial: TnutLayout = {
      ...savedLayout(),
      ledPositions: [{ id: 'a', x: 0.2, y: 0.3 }],
      wiring: { direction: 'custom' as const, startCorner: 'tl' as const, paths: [], skips: [], initialSkip },
    };
    function ControlledCable() {
      const [layout, setLayout] = useState(initial);
      return (
        <SprayLedMapEditor
          kind="wiring"
          layout={layout}
          onChange={(update) => {
            onChange(update);
            setLayout((previous) => ({ ...previous, ...update }));
          }}
          wallUuid="wall-1"
          source={photoSource}
          photoUri="/cache/wall.jpg"
          width={400}
          onInteractionChange={vi.fn()}
        />
      );
    }
    render(<ControlledCable />);
    fireEvent.click(button('lightAndTap'));
    return onChange;
  }

  it('ignores taps until the current LED is acknowledged and consumes that acknowledgement', async () => {
    let acknowledge: (completed: boolean) => void = () => {};
    preview.show.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          acknowledge = resolve;
        }),
    );
    const onChange = openCable();
    tap({ x: 0.2, y: 0.3 });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => acknowledge(true));
    tap({ x: 0.2, y: 0.3 });
    expect(onChange).toHaveBeenCalledTimes(1);
    tap({ x: 0.2, y: 0.3 });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('does not assign a physical LED after a failed command', async () => {
    preview.show.mockResolvedValue(false);
    const onChange = openCable();
    await act(async () => {});
    tap({ x: 0.2, y: 0.3 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('rejects a late acknowledgement after skipping to another LED', async () => {
    let acknowledgeFirst: (completed: boolean) => void = () => {};
    let acknowledgeSecond: (completed: boolean) => void = () => {};
    preview.show
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            acknowledgeFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            acknowledgeSecond = resolve;
          }),
      );
    const onChange = openCable();
    fireEvent.click(button('lightAndTapSkip'));
    expect(onChange).toHaveBeenCalledWith({ wiring: expect.objectContaining({ initialSkip: 1, paths: [] }) });
    onChange.mockClear();
    await act(async () => acknowledgeFirst(true));
    tap({ x: 0.2, y: 0.3 });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => acknowledgeSecond(true));
    tap({ x: 0.2, y: 0.3 });
    expect(onChange).toHaveBeenCalledWith({ wiring: expect.objectContaining({ initialSkip: 1, paths: [['a']] }) });
  });

  it('does not assign when the controller is unavailable', async () => {
    preview.available = false;
    const onChange = openCable();
    await act(async () => {});
    tap({ x: 0.2, y: 0.3 });
    expect(preview.show).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('counts the existing initial skip against the skip limit', async () => {
    const onChange = openCable(10000);
    await act(async () => {});
    expect(button('lightAndTapSkip').hasAttribute('disabled')).toBe(true);
    fireEvent.click(button('lightAndTapSkip'));
    expect(preview.show).toHaveBeenLastCalledWith([10000]);
    tap({ x: 0.2, y: 0.3 });
    expect(onChange).toHaveBeenCalledWith({ wiring: expect.objectContaining({ initialSkip: 10000, paths: [['a']] }) });
  });
});

describe('SprayWallLedSetupScreen', () => {
  it('waits for the refreshed layout before opening and never saves the older cached snapshot', async () => {
    const cached = savedLayout();
    const latest = {
      ...savedLayout(),
      holes: [
        { x: 0.4, y: 0.5 },
        { x: 0.7, y: 0.8 },
      ],
    };
    let finishRefresh!: (layout: TnutLayout) => void;
    const refresh = new Promise<TnutLayout>((resolve) => {
      finishRefresh = resolve;
    });
    storage.load.mockImplementation(async (_wallUuid: string, options?: { forEditing?: boolean }) =>
      options?.forEditing ? refresh : cached,
    );
    render(<SprayWallLedSetupScreen wallUuid="wall-1" />);
    await waitFor(() => expect(storage.load).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('sprayLedSetup.patternTitle')).toBeNull();
    expect(storage.save).not.toHaveBeenCalled();
    await act(async () => finishRefresh(latest));
    await screen.findByText('sprayLedSetup.patternTitle');
    next();
    next();
    expect(controls.editor?.holes).toEqual(latest.holes);
    next();
    await waitFor(() => expect(storage.save).toHaveBeenCalledTimes(1));
    expect(lastSaved().holes).toEqual(latest.holes);
  });

  it('keeps active hole edits when another server-change notification arrives', async () => {
    storage.load.mockResolvedValue(savedLayout());
    await open();
    next();
    next();
    fireEvent.click(button('add'));
    tap({ x: 0.7, y: 0.8 });
    const editedHoles = structuredClone(controls.editor?.holes);
    act(() => notifySprayWallLedServerChange('wall-1'));
    expect(storage.load).toHaveBeenCalledTimes(1);
    expect(controls.editor?.holes).toEqual(editedHoles);
    next();
    await waitFor(() => expect(storage.save).toHaveBeenCalledTimes(1));
    expect(lastSaved().holes).toEqual(editedHoles);
  });

  it('migrates eight plus seven offset columns to fifteen without moving edited holes', async () => {
    storage.load.mockResolvedValue({ ...savedLayout(), pattern: 'offset' });
    await open();
    next();
    next();
    expect(field('columns').value).toBe('15');
    next();
    expect(controls.editor?.holes).toEqual(savedLayout().holes);
  });

  it('starts tools inactive, extends one cable, and tests with physical indices including skips', async () => {
    const holes = [
      { x: 0.2, y: 0.3 },
      { x: 0.5, y: 0.3 },
      { x: 0.8, y: 0.3 },
    ];
    storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 3, holes });
    await open();
    next();
    next();
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    fireEvent.click(radio('ledCenter'));
    next();
    expect(controls.canvas?.mode).toBe('pan');
    tap({ x: 0.1, y: 0.8 });
    expect(screen.getByTestId('hole-editor').getAttribute('data-led-count')).toBe('3');
    fireEvent.click(button('movePoint'));
    act(() => controls.canvas?.onMove?.({ x: 0.8, y: 0.3 }, { x: 0.8, y: 0.6 }, 500, 700));
    next();
    // Holds are linked to LED positions before the cable is laid.
    expect(screen.getByText('sprayLedSetup.holdLedsTitle')).toBeTruthy();
    next();
    fireEvent.click(radio('customCable'));
    next();
    expect(screen.queryByText('sprayLedSetup.cableStartTitle')).toBeNull();
    expect(field('initialSkipLabel').value).toBe('0');
    fireEvent.change(field('initialSkipLabel'), { target: { value: '2' } });
    next();
    expect(controls.canvas?.mode).toBe('pan');
    expect(screen.queryByRole('button', { name: 'sprayLedSetup.cutCable' })).toBeNull();
    fireEvent.click(button('drawCable'));
    tap({ x: 0.2, y: 0.3 });
    act(() =>
      controls.canvas?.onTrace?.(
        [
          { x: 0.5, y: 0.3 },
          { x: 0.8, y: 0.6 },
        ],
        0.001,
      ),
    );
    fireEvent.click(button('selectLeds'));
    expect(screen.queryByRole('checkbox', { name: 'sprayLedSetup.lightSelected' })).toBeNull();
    tap({ x: 0.2, y: 0.3 });
    tap({ x: 0.5, y: 0.3 });
    expect(preview.show).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'sprayLedSetup.skipCount' })).toBeNull();
    fireEvent.click(button('cutCable'));
    fireEvent.click(button('connectCable'));
    // Skipped LEDs have their own step after the cable editor (#7355 item 10).
    expect(screen.queryByRole('button', { name: 'sprayLedSetup.insertSkips' })).toBeNull();
    next();
    expect(screen.getByText('sprayLedSetup.skipsTitle')).toBeTruthy();
    expect(screen.getByText('sprayLedSetup.skipsNoConnection')).toBeTruthy();
    expect((button('insertSkips') as HTMLButtonElement).disabled).toBe(true);
    // A tap on the line between the first two LEDs picks that connection.
    tap({ x: 0.35, y: 0.3 });
    expect(screen.getByText('sprayLedSetup.skipsSelected')).toBeTruthy();
    expect(screen.getByText('sprayLedSetup.skipsNone')).toBeTruthy();
    // Selecting the connection lights the LEDs on either side.
    expect(preview.show).toHaveBeenLastCalledWith([2, 3]);
    fireEvent.click(button('insertSkips'));
    fireEvent.change(field('skipCount'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'sprayLed.confirm' }));
    expect(screen.getByText('sprayLedSetup.gapLabel:2')).toBeTruthy();
    // With two LEDs skipped, the far end is now physical LED 5.
    expect(preview.show).toHaveBeenLastCalledWith([2, 5]);
    fireEvent.click(button('skipsEndsOff'));
    next();
    expect(screen.getByText('sprayLedSetup.lightingTitle')).toBeTruthy();
    fireEvent.click(button('lightingChase'));
    expect(preview.chase).toHaveBeenLastCalledWith([2, 5, 6]);
    back();
    expect(screen.getByText('sprayLedSetup.skipsTitle')).toBeTruthy();
    next();
    next();
    await waitFor(() => expect(controls.back).toHaveBeenCalledOnce());
    const saved = storage.save.mock.calls.at(-1)?.[1] as TnutLayout;
    expect(saved.holes).toEqual(holes);
    expect(saved.ledPositions).toContainEqual(expect.objectContaining({ x: 0.8, y: 0.6 }));
    expect(saved.wiring?.direction).toBe('custom');
    expect(saved.wiring?.initialSkip).toBe(2);
    expect(saved.wiring?.paths).toHaveLength(1);
    expect(saved.wiring?.paths[0]).toHaveLength(3);
    expect(saved.wiring?.skips[0].count).toBe(2);
  });

  it('previews the cable while drawing and undoes one LED connection at a time', async () => {
    const holes = [
      { x: 0.2, y: 0.3 },
      { x: 0.5, y: 0.3 },
      { x: 0.8, y: 0.3 },
    ];
    storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 3, holes });
    await open();
    next();
    next();
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    fireEvent.click(radio('ledCenter'));
    next();
    next();
    next();
    fireEvent.click(radio('customCable'));
    next();
    next();
    const wired = () => screen.getByTestId('hole-editor').getAttribute('data-wired');
    fireEvent.click(button('drawCable'));
    tap({ x: 0.2, y: 0.3 });
    expect(wired()).toBe('1');
    const stroke = [
      { x: 0.5, y: 0.3 },
      { x: 0.8, y: 0.3 },
    ];
    // While the finger is still down the cable already snaps to the LEDs it passed.
    act(() => controls.canvas?.onTraceProgress?.(stroke, 0.001));
    expect(wired()).toBe('3');
    // A stroke cancelled by a pinch leaves no preview behind.
    act(() => controls.canvas?.onInteractionChange?.(false));
    expect(wired()).toBe('1');
    act(() => controls.canvas?.onTrace?.(stroke, 0.001));
    expect(wired()).toBe('3');
    fireEvent.click(button('undo'));
    expect(wired()).toBe('2');
    fireEvent.click(button('undo'));
    expect(wired()).toBe('1');
  });

  it('maps the cable by lighting each LED and tapping where it is, with skips and undo', async () => {
    const holes = [
      { x: 0.2, y: 0.3 },
      { x: 0.5, y: 0.3 },
      { x: 0.8, y: 0.3 },
    ];
    storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 3, holes });
    await open();
    next();
    next();
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    fireEvent.click(radio('ledCenter'));
    next();
    next();
    next();
    fireEvent.click(radio('customCable'));
    next();
    next();
    const wired = () => screen.getByTestId('hole-editor').getAttribute('data-wired');
    fireEvent.click(button('lightAndTap'));
    expect(controls.canvas?.mode).toBe('tap');
    // Nothing is wired yet, so the first LED on the strip lights up.
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([0]));
    tap({ x: 0.2, y: 0.3 });
    expect(wired()).toBe('1');
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([1]));
    // LED 1 sits behind a gap: skip it, so LED 2 lights next.
    fireEvent.click(button('lightAndTapSkip'));
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([2]));
    tap({ x: 0.5, y: 0.3 });
    expect(wired()).toBe('2');
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([3]));
    // Tapping an LED that is already on the cable changes nothing.
    tap({ x: 0.2, y: 0.3 });
    expect(wired()).toBe('2');
    fireEvent.click(button('undo'));
    expect(wired()).toBe('1');
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([2]));
    fireEvent.click(button('undo'));
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([1]));
    fireEvent.click(button('lightAndTap'));
    expect(preview.stop).toHaveBeenCalled();
  });

  it.each([false, true])('preserves Light and tap initial skips after Back and Next (undo=%s)', async (undo) => {
    const holes = [
      { x: 0.2, y: 0.3 },
      { x: 0.5, y: 0.3 },
      { x: 0.8, y: 0.3 },
    ];
    storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 3, holes });
    await openOnLedStep();
    fireEvent.click(radio('ledCenter'));
    next();
    next();
    next();
    fireEvent.click(radio('customCable'));
    next();
    fireEvent.change(field('initialSkipLabel'), { target: { value: '2' } });
    next();
    fireEvent.click(button('lightAndTap'));
    fireEvent.click(button('lightAndTapSkip'));
    await act(async () => {});
    expect(preview.show).toHaveBeenLastCalledWith([3]);
    tap(holes[0]);
    await act(async () => {});
    tap(holes[1]);
    await act(async () => {});
    if (undo) {
      fireEvent.click(button('undo'));
    }
    back();
    expect(field('initialSkipLabel').value).toBe('3');
    const beforeNext = assignLedIndices(lastSaved().wiring!);
    expect(beforeNext.map(({ index }) => index)).toEqual(undo ? [3] : [3, 4]);
    next();
    expect(assignLedIndices(lastSaved().wiring!)).toEqual(beforeNext);
  });

  it.each(['7', '', '-1', '10001'])(
    'retains the initial skip draft %s when returning from cable pattern',
    async (draft) => {
      storage.load.mockResolvedValue(savedLayout());
      await openOnLedStep();
      fireEvent.click(radio('ledCenter'));
      next();
      next();
      next();
      fireEvent.click(radio('customCable'));
      next();
      fireEvent.change(field('initialSkipLabel'), { target: { value: draft } });
      back();
      next();
      expect(field('initialSkipLabel').value).toBe(draft);
      expect(controls.header?.trailing.disabled).toBe(draft !== '7');
      fireEvent.change(field('initialSkipLabel'), { target: { value: '3' } });
      expect(controls.header?.trailing.disabled).toBe(false);
      next();
      expect(lastSaved().wiring?.initialSkip).toBe(3);
    },
  );

  it('undoes a leading skip separately from the first Light and tap assignment', async () => {
    storage.load.mockResolvedValue(savedLayout());
    await openOnLedStep();
    fireEvent.click(radio('ledCenter'));
    next();
    next();
    next();
    fireEvent.click(radio('customCable'));
    next();
    fireEvent.change(field('initialSkipLabel'), { target: { value: '2' } });
    next();
    fireEvent.click(button('lightAndTap'));
    fireEvent.click(button('lightAndTapSkip'));
    await act(async () => {});
    tap({ x: 0.3, y: 0.4 });
    fireEvent.click(button('undo'));
    back();
    expect(field('initialSkipLabel').value).toBe('3');
    next();
    fireEvent.click(button('undo'));
    back();
    expect(field('initialSkipLabel').value).toBe('2');
    next();
    expect(lastSaved().wiring?.initialSkip).toBe(2);
    expect(lastSaved().wiring?.paths).toEqual([]);
  });

  it.each(['skips', 'lighting', 'edited-skips'])(
    'keeps cable Undo through the %s screen and can remove the first LED',
    async (destination) => {
      const holes = [
        { x: 0.2, y: 0.3 },
        { x: 0.5, y: 0.3 },
        { x: 0.8, y: 0.3 },
      ];
      storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 3, holes });
      await openOnLedStep();
      fireEvent.click(radio('ledCenter'));
      next();
      next();
      next();
      fireEvent.click(radio('customCable'));
      next();
      next();
      fireEvent.click(button('drawCable'));
      tap(holes[0]);
      tap(holes[1]);
      const wired = () => screen.getByTestId('hole-editor').getAttribute('data-wired');
      expect(wired()).toBe('2');
      next();
      expect(screen.getByText('sprayLedSetup.skipsTitle')).toBeTruthy();
      if (destination === 'lighting') {
        next();
        expect(screen.getByText('sprayLedSetup.lightingTitle')).toBeTruthy();
        back();
      }
      if (destination === 'edited-skips') {
        tap({ x: 0.35, y: 0.3 });
        fireEvent.click(button('insertSkips'));
        fireEvent.change(field('skipCount'), { target: { value: '2' } });
        fireEvent.click(screen.getByRole('button', { name: 'sprayLed.confirm' }));
        expect(screen.getByText('sprayLedSetup.gapLabel:2')).toBeTruthy();
      }
      back();
      expect(wired()).toBe('2');
      expect((button('undo') as HTMLButtonElement).disabled).toBe(false);
      if (destination === 'edited-skips') {
        fireEvent.click(button('undo'));
        expect(wired()).toBe('2');
        next();
        tap({ x: 0.35, y: 0.3 });
        expect(screen.getByText('sprayLedSetup.skipsNone')).toBeTruthy();
        back();
      }
      fireEvent.click(button('undo'));
      expect(wired()).toBe('1');
      fireEvent.click(button('undo'));
      expect(wired()).toBe('0');
      expect((button('undo') as HTMLButtonElement).disabled).toBe(true);
    },
  );

  it('keeps an unassigned Light and tap skip through Next and Back, with chronological Undo', async () => {
    const holes = [
      { x: 0.2, y: 0.3 },
      { x: 0.5, y: 0.3 },
      { x: 0.8, y: 0.3 },
    ];
    storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 3, holes });
    await openOnLedStep();
    fireEvent.click(radio('ledCenter'));
    next();
    next();
    next();
    fireEvent.click(radio('customCable'));
    next();
    next();
    fireEvent.click(button('lightAndTap'));
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([0]));
    tap(holes[0]);
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([1]));
    fireEvent.click(button('lightAndTapSkip'));
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([2]));
    next();
    back();
    fireEvent.click(button('lightAndTap'));
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([2]));
    fireEvent.click(button('undo'));
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([1]));
    fireEvent.click(button('undo'));
    expect(screen.getByTestId('hole-editor').getAttribute('data-wired')).toBe('0');
    await waitFor(() => expect(preview.show).toHaveBeenLastCalledWith([0]));
  });

  it('keeps Lay cable available after Light and tap wires the last LED', async () => {
    const holes = [
      { x: 0.2, y: 0.3 },
      { x: 0.5, y: 0.3 },
      { x: 0.8, y: 0.3 },
    ];
    storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 3, holes });
    await open();
    next();
    next();
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    fireEvent.click(radio('ledCenter'));
    next();
    next();
    next();
    fireEvent.click(radio('customCable'));
    next();
    next();
    const wired = () => screen.getByTestId('hole-editor').getAttribute('data-wired');
    const shown = (name: string) => screen.queryByRole('button', { name: `sprayLedSetup.${name}` }) !== null;
    expect(shown('drawCable')).toBe(true);
    expect(shown('lightAndTap')).toBe(true);
    expect(screen.queryByText('sprayLedSetup.cableComplete')).toBeNull();
    // The last Light and tap assignment switches off its LED.
    fireEvent.click(button('lightAndTap'));
    await act(async () => {});
    tap({ x: 0.2, y: 0.3 });
    await act(async () => {});
    tap({ x: 0.5, y: 0.3 });
    await act(async () => {});
    preview.stop.mockClear();
    tap({ x: 0.8, y: 0.3 });
    expect(wired()).toBe('3');
    await waitFor(() => expect(preview.stop).toHaveBeenCalled());
    expect(shown('drawCable')).toBe(true);
    expect(shown('lightAndTap')).toBe(false);
    expect(controls.canvas?.mode).toBe('pan');
    expect(screen.getByText('sprayLedSetup.cableComplete')).toBeTruthy();
    fireEvent.click(button('drawCable'));
    expect(controls.canvas?.mode).toBe('draw');
    tap({ x: 0.2, y: 0.3 });
    expect(wired()).toBe('3');
    // Cutting off the output makes it unwired; Undo restores the complete cable.
    fireEvent.click(button('selectLeds'));
    tap({ x: 0.5, y: 0.3 });
    tap({ x: 0.8, y: 0.3 });
    fireEvent.click(button('cutCable'));
    expect(shown('drawCable')).toBe(true);
    expect(wired()).toBe('2');
    expect(shown('lightAndTap')).toBe(true);
    expect(screen.queryByText('sprayLedSetup.cableComplete')).toBeNull();
    fireEvent.click(button('undo'));
    expect(wired()).toBe('3');
    expect(screen.getByText('sprayLedSetup.cableComplete')).toBeTruthy();
  });

  it('uses the full width and keeps fullscreen edits in canonical coordinates across reopen and owner cleanup', async () => {
    const view = await open();
    next();
    expect(controls.corner).toMatchObject({ maxWidth: 400, maxHeight: 560, enableZoom: true, edgeToEdge: true });
    fireEvent.click(button('fullScreen'));
    const { sessionId } = controls.push.mock.calls[0][0].params as { sessionId: string };
    expect(readTnutCalibrationSession(sessionId)).toMatchObject({
      source: photoSource,
      photoUri: 'file:///cache/wall.jpg',
    });
    const adjusted: Quad = [
      [100, 140],
      [400, 140],
      [400, 560],
      [100, 560],
    ];
    act(() => updateTnutCalibrationSession(sessionId, adjusted));
    expect(controls.corner?.value).toEqual(adjusted);
    fireEvent.click(button('fullScreen'));
    expect(controls.push).toHaveBeenCalledOnce();
    act(() => closeTnutCalibrationSession(sessionId));
    fireEvent.click(button('fullScreen'));
    const secondId = controls.push.mock.calls[1][0].params.sessionId as string;
    expect(readTnutCalibrationSession(secondId)?.quad).toEqual(adjusted);
    view.unmount();
    expect(readTnutCalibrationSession(secondId)).toBeNull();
  });

  it('accepts one row or column and restores hidden corners without resetting them', async () => {
    await open();
    next();
    const adjusted: Quad = [
      [75, 100],
      [425, 110],
      [420, 610],
      [65, 600],
    ];
    act(() => controls.corner?.onChange(adjusted));
    fireEvent.change(field('rows'), { target: { value: '1' } });
    expect(screen.getByText('sprayLedSetup.singleRowHint')).toBeTruthy();
    expect(controls.header?.trailing.disabled).toBe(false);
    next();
    expectHoles(8);
    back();
    fireEvent.change(field('rows'), { target: { value: '8' } });
    expect(controls.corner?.value).toEqual(adjusted);
    fireEvent.change(field('columns'), { target: { value: '1' } });
    expect(screen.getByText('sprayLedSetup.singleColumnHint')).toBeTruthy();
    next();
    expectHoles(8);
    back();
    fireEvent.change(field('rows'), { target: { value: '1' } });
    expect(screen.getByText('sprayLedSetup.singlePointHint')).toBeTruthy();
    next();
    expectHoles(1);
    back();
    fireEvent.change(field('rows'), { target: { value: '8' } });
    fireEvent.change(field('columns'), { target: { value: '8' } });
    expect(controls.corner?.value).toEqual(adjusted);
  });

  it('starts each new step at the top without resetting scroll while editing that step', async () => {
    await open();
    await waitFor(() => expect(controls.scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false }));
    controls.scrollTo.mockClear();
    next();
    expect(controls.scrollTo).toHaveBeenCalledOnce();
    controls.scrollTo.mockClear();
    fireEvent.change(field('rows'), { target: { value: '9' } });
    expect(controls.scrollTo).not.toHaveBeenCalled();
    next();
    expect(controls.scrollTo).toHaveBeenCalledOnce();
    controls.scrollTo.mockClear();
    back();
    expect(controls.scrollTo).toHaveBeenCalledOnce();
    expect(controls.scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
  });

  it('loads the managed wall photo, aligns an 8×8 grid and saves canonical coordinates before LED placement selection', async () => {
    await open();
    expect(radio('grid').getAttribute('aria-checked')).toBe('true');
    expect(storage.load).toHaveBeenCalledWith('wall-1', { forEditing: true });
    expect(backend.cache).toHaveBeenCalledWith(
      { layoutId: 12, versionId: 34 },
      { url: photoSource.photoUrl, expiresAt: photoSource.photoExpiresAt },
    );
    next();
    expect(screen.getByText('sprayLedSetup.alignTitle')).toBeTruthy();
    expect(field('rows').value).toBe('8');
    expect(field('columns').value).toBe('8');
    expect(controls.corner?.photo).toEqual({ uri: 'file:///cache/wall.jpg', width: 500, height: 700 });
    expect(controls.corner?.value).toEqual([
      [50, 70],
      [450, 70],
      [450, 630],
      [50, 630],
    ]);
    expect(screen.getByTestId('rectified-photo').getAttribute('data-uri')).toBe('file:///cache/wall.jpg');
    next();
    expectHoles(64);
    expect(storage.save).not.toHaveBeenCalled();
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    expect(storage.save).toHaveBeenCalledWith(
      'wall-1',
      expect.objectContaining({ photoKey: photoKey(), pattern: 'grid', rows: 8, columns: 8 }),
    );
    const stored = storage.save.mock.calls[0][1] as TnutLayout;
    expect(stored.holes).toHaveLength(64);
    expect(JSON.stringify(stored)).not.toContain('signature');
    back();
    expectHoles(64);
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    expect(controls.header?.trailing.disabled).toBe(true);
    fireEvent.click(radio('ledCenter'));
    finish();
    await waitFor(() => expect(controls.back).toHaveBeenCalledOnce());
    const leave = vi.fn();
    act(() => controls.leave?.(leave));
    expect(leave).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    'asks for the offset phase and counts all 8 vertical positions (first row inset: %s)',
    async (firstRowOffset) => {
      await open();
      fireEvent.click(radio('offset'));
      next();
      expect(screen.getByText('sprayLedSetup.offsetTitle')).toBeTruthy();
      fireEvent.click(radio(firstRowOffset ? 'firstInset' : 'firstFull'));
      next();
      expect(screen.getByText('sprayLedSetup.offsetAlignHint')).toBeTruthy();
      expect(screen.getByText('sprayLedSetup.countHint')).toBeTruthy();
      expect(controls.corner?.tnutGrid?.firstRowOffset).toBe(firstRowOffset);
      next();
      expectHoles(32);
      expect(controls.editor?.holes.filter((point) => Math.abs(point.y - 0.1) < 1e-9)).toHaveLength(4);
    },
  );

  it('lets a custom wall add, remove and undo holes, refusing to continue with none', async () => {
    await open();
    fireEvent.click(radio('custom'));
    next();
    expectHoles(0);
    expect(controls.header?.trailing.disabled).toBe(true);
    next();
    expect(storage.save).not.toHaveBeenCalled();
    tap({ x: 0.2, y: 0.3 });
    expectHoles(0);
    fireEvent.click(button('add'));
    tap({ x: 0.2, y: 0.3 });
    tap({ x: 0.2, y: 0.3 });
    expectHoles(1);
    tap({ x: 0.7, y: 0.8 });
    expectHoles(2);
    fireEvent.click(button('remove'));
    tap({ x: 0.2, y: 0.3 });
    expectHoles(1);
    fireEvent.click(button('undo'));
    expectHoles(2);
    expect(controls.header?.trailing.disabled).toBe(false);
  });

  it('explains imaginary endpoints for one inset row and keeps its holes inside the anchors', async () => {
    await open();
    fireEvent.click(radio('offset'));
    next();
    fireEvent.click(radio('firstInset'));
    next();
    fireEvent.change(field('rows'), { target: { value: '1' } });
    expect(screen.getByText('sprayLedSetup.singleOffsetRowHint')).toBeTruthy();
    next();
    expectHoles(4);
    expect(controls.editor?.holes[0].x).toBeGreaterThan(DEFAULT_TNUT_CORNERS.topLeft.x);
    expect(controls.editor?.holes.at(-1)?.x).toBeLessThanOrEqual(DEFAULT_TNUT_CORNERS.topRight.x);
  });

  it('preserves manual corrections through Back and Next while the grid is unchanged', async () => {
    await open();
    next();
    next();
    fireEvent.click(button('remove'));
    tap({ x: 0.1, y: 0.1 });
    expectHoles(63);
    fireEvent.click(button('add'));
    tap({ x: 0.04, y: 0.04 });
    const corrected = structuredClone(controls.editor?.holes);
    back();
    expect(screen.getByText('sprayLedSetup.alignTitle')).toBeTruthy();
    next();
    expect(controls.editor?.holes).toEqual(corrected);
    back();
    fireEvent.change(field('rows'), { target: { value: '9' } });
    expect(screen.getByText('sprayLedSetup.regenerateHint')).toBeTruthy();
    next();
    expectHoles(72);
    expect(controls.editor?.holes).not.toContainEqual({ x: 0.04, y: 0.04 });
  });

  it('updates counts using direct entry and buttons, blocking invalid counts and crossed corners', async () => {
    await open();
    next();
    fireEvent.click(screen.getByRole('button', { name: 'sprayLedSetup.increase:sprayLedSetup.rows' }));
    expect(field('rows').value).toBe('9');
    expect(controls.corner?.tnutGrid?.rows).toBe(9);
    fireEvent.click(screen.getByRole('button', { name: 'sprayLedSetup.decrease:sprayLedSetup.rows' }));
    expect(field('rows').value).toBe('8');
    fireEvent.change(field('columns'), { target: { value: '51' } });
    expect(controls.header?.trailing.disabled).toBe(true);
    next();
    expect(screen.getByText('sprayLedSetup.countRange')).toBeTruthy();
    expect(screen.queryByTestId('hole-editor')).toBeNull();
    fireEvent.change(field('columns'), { target: { value: '6' } });
    expect(controls.header?.trailing.disabled).toBe(false);
    act(() =>
      controls.corner?.onChange([
        [50, 70],
        [450, 630],
        [450, 70],
        [50, 630],
      ]),
    );
    expect(controls.header?.trailing.disabled).toBe(true);
    next();
    expect(screen.getByText('sprayLedSetup.invalidCorners')).toBeTruthy();
    fireEvent.click(button('resetCorners'));
    expect(controls.header?.trailing.disabled).toBe(false);
    next();
    expectHoles(48);
  });

  it('keeps edits on a save failure and retries without entering the LED step prematurely', async () => {
    storage.save.mockRejectedValueOnce(new Error('Disk unavailable'));
    await open();
    next();
    next();
    next();
    await screen.findByText('sprayLedSetup.saveFailed');
    expectHoles(64);
    expect(screen.queryByText('sprayLedSetup.ledHint')).toBeNull();
    expect(controls.header?.trailing.disabled).toBe(false);
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    expect(storage.save).toHaveBeenCalledTimes(2);
  });

  it('reopens saved manual corrections when the frame and transform still match', async () => {
    storage.load.mockResolvedValue(savedLayout());
    await open();
    next();
    next();
    expectHoles(1);
    expect(controls.editor?.holes).toEqual(savedLayout().holes);
  });

  describe('continuous LED strips', () => {
    function editedStripedGrid(orientation: 'horizontal' | 'vertical'): TnutLayout {
      const grid = { ...savedLayout(), pattern: 'grid' as const, rows: 2, columns: 2 };
      grid.holes = generateTnutGrid(grid);
      const generated = createLedStripes(grid, orientation, 3);
      if (generated === 'capacity') {
        throw new Error('fixture capacity');
      }
      const [first, second] = generated.ledStripes!.stripes;
      const moved = moveLedStripeEndpoint(generated, first.id, 'start', {
        x: first.start.x + 0.03,
        y: first.start.y + 0.04,
      });
      const resized = setLedStripeCount(moved, second.id, 5);
      if (resized === 'capacity') {
        throw new Error('fixture capacity');
      }
      const firstOrder = [...resized.ledStripes!.stripes[0].ledIds].reverse();
      const secondOrder = resized.ledStripes!.stripes[1].ledIds;
      const edited: TnutLayout = {
        ...resized,
        wiring: {
          direction: 'custom',
          startCorner: 'br',
          initialSkip: 2,
          paths: [[...firstOrder, ...secondOrder]],
          skips: [{ from: firstOrder.at(-1)!, to: secondOrder[0], count: 3 }],
        },
        tnutLeds: [{ hole: grid.holes[0], ledIds: [firstOrder[0]], aboveLedIds: [secondOrder[0]] }],
        holdLeds: [{ holdId: 17, ledIds: [firstOrder[0]] }],
        holdAboveLeds: [{ holdId: 17, ledIds: [secondOrder[0]] }],
      };
      return { ...edited, ledPositions: bindLedPositionsToHoles(edited, photoSource.frame) };
    }

    function expectStripWork(saved: TnutLayout, expected: TnutLayout) {
      expect(saved.ledStripes).toEqual(expected.ledStripes);
      expect(saved.ledPositions).toEqual(expected.ledPositions);
      expect(saved.wiring).toEqual(expected.wiring);
      expect(saved.tnutLeds).toEqual(expected.tnutLeds);
      expect(saved.holdLeds).toEqual(expected.holdLeds);
      expect(saved.holdAboveLeds).toEqual(expected.holdAboveLeds);
    }

    async function growStripGrid(saved: TnutLayout) {
      storage.load.mockResolvedValue(saved);
      const view = await open();
      next();
      fireEvent.change(field('rows'), { target: { value: '3' } });
      fireEvent.change(field('columns'), { target: { value: '3' } });
      next();
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(storage.save).not.toHaveBeenCalled();
      return view;
    }

    it.each(['horizontal', 'vertical'] as const)(
      'regenerates %s strips and maps the middle nuts after growing the grid',
      async (orientation) => {
        const grid = { ...savedLayout(), pattern: 'grid' as const, rows: 2, columns: 2 };
        grid.holes = generateTnutGrid(grid);
        const striped = createLedStripes(grid, orientation, 3);
        if (striped === 'capacity') {
          throw new Error('fixture capacity');
        }
        await growStripGrid(striped);
        next();
        expect(screen.getByText('sprayLedSetup.stripeConfigTitle')).toBeTruthy();
        next();
        if (controls.confirm.mock.calls.length) {
          await respondToConfirm(true);
        }
        expect(screen.getByText('sprayLedSetup.stripeEditorTitle')).toBeTruthy();
        const rebuilt = lastSaved();
        expect(rebuilt.rows).toBe(3);
        expect(rebuilt.columns).toBe(3);
        expect(rebuilt.ledStripes?.orientation).toBe(orientation);
        expect(rebuilt.ledStripes?.stripes.map((stripe) => stripe.ledIds.length)).toEqual([3, 3, 3]);
        expect(rebuilt.ledPositions).toHaveLength(9);
        const middleHoles = rebuilt.holes.filter((hole) =>
          orientation === 'vertical' ? Math.abs(hole.x - 0.5) < 1e-8 : Math.abs(hole.y - 0.5) < 1e-8,
        );
        expect(middleHoles).toHaveLength(3);
        const mapping = buildSprayLedMapping(rebuilt, photoSource.frame, []);
        const middleStripe = rebuilt.ledStripes!.stripes[1];
        for (const hole of middleHoles) {
          const linked = mapping.holes.find((entry) => rebuilt.holes[entry.holeIndex] === hole);
          expect(linked?.ledIds.some((ledId) => middleStripe.ledIds.includes(ledId))).toBe(true);
        }
      },
    );

    it.each(['horizontal', 'vertical'] as const)(
      'warns before rebuilding edited %s strips and cancellation preserves the saved work on reopen',
      async (orientation) => {
        const saved = editedStripedGrid(orientation);
        const view = await growStripGrid(saved);
        next();
        next();
        expect(controls.confirm).toHaveBeenCalledOnce();
        expect(controls.confirm).toHaveBeenCalledWith(
          expect.objectContaining({ title: 'sprayLedSetup.rebuildLedsTitle', destructive: true }),
        );
        await respondToConfirm(false);
        expect(screen.getByText('sprayLedSetup.stripeConfigTitle')).toBeTruthy();
        expect(storage.save).not.toHaveBeenCalled();
        back(); // LED pattern
        back(); // holes
        back(); // alignment
        back(); // wall pattern
        const leave = vi.fn();
        act(() => controls.leave?.(leave));
        expect(controls.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'sprayLedSetup.discardTitle' }));
        await respondToConfirm(true);
        expect(leave).toHaveBeenCalledOnce();
        expect(storage.save).not.toHaveBeenCalled();
        view.unmount();
        controls.confirm.mockClear();
        await openOnLedStep();
        next();
        next();
        expect(screen.getByText('sprayLedSetup.stripeEditorTitle')).toBeTruthy();
        expect(controls.confirm).not.toHaveBeenCalled();
        expect(lastSaved()).toMatchObject({ rows: 2, columns: 2 });
        expectStripWork(lastSaved(), saved);
      },
    );

    it.each(['horizontal', 'vertical'] as const)(
      'leaves %s strips and cable untouched when exiting before strip reconciliation',
      async (orientation) => {
        const saved = editedStripedGrid(orientation);
        const view = await growStripGrid(saved);
        next();
        expect(screen.getByText('sprayLedSetup.stripeConfigTitle')).toBeTruthy();
        expect(storage.save).not.toHaveBeenCalled();
        back();
        back();
        back();
        back();
        const leave = vi.fn();
        act(() => controls.leave?.(leave));
        await respondToConfirm(true);
        expect(leave).toHaveBeenCalledOnce();
        expect(storage.save).not.toHaveBeenCalled();
        view.unmount();
        await open();
        next();
        expect(field('rows').value).toBe('2');
        expect(field('columns').value).toBe('2');
        next();
        expect(controls.editor?.holes).toEqual(saved.holes);
      },
    );

    describe.each(['horizontal', 'vertical'] as const)('%s strip work', (orientation) => {
      it.each([false, true])(
        'preserves every edit without a dialog when tentative grid changes are reverted=%s',
        async (revertTentativeChange) => {
          const saved = editedStripedGrid(orientation);
          storage.load.mockResolvedValue(saved);
          await open();
          next();
          if (revertTentativeChange) {
            fireEvent.change(field('rows'), { target: { value: '3' } });
            fireEvent.change(field('columns'), { target: { value: '3' } });
            fireEvent.change(field('rows'), { target: { value: '2' } });
            fireEvent.change(field('columns'), { target: { value: '2' } });
          }
          next();
          next();
          await screen.findByText('sprayLedSetup.ledHint');
          next();
          next();
          expect(screen.getByText('sprayLedSetup.stripeEditorTitle')).toBeTruthy();
          expect(controls.confirm).not.toHaveBeenCalled();
          expectStripWork(lastSaved(), saved);
        },
      );

      it('keeps edited strips and wiring when moving only a nut marker', async () => {
        const saved = editedStripedGrid(orientation);
        storage.load.mockResolvedValue(saved);
        await open();
        next();
        next();
        const original = saved.holes[0];
        const moved = { x: original.x + 0.02, y: original.y + 0.01 };
        fireEvent.click(button('movePoint'));
        act(() => controls.canvas?.onMove?.(original, moved, 500, 700));
        next();
        await screen.findByText('sprayLedSetup.ledHint');
        next();
        next();
        expect(screen.getByText('sprayLedSetup.stripeEditorTitle')).toBeTruthy();
        expect(controls.confirm).not.toHaveBeenCalled();
        const updated = lastSaved();
        expect(updated.holes).toContainEqual(moved);
        expect(updated.ledStripes).toEqual(saved.ledStripes);
        expect(updated.wiring).toEqual(saved.wiring);
        expect(updated.ledPositions?.map(({ id, x, y }) => ({ id, x, y }))).toEqual(
          saved.ledPositions?.map(({ id, x, y }) => ({ id, x, y })),
        );
        expect(updated.tnutLeds).toEqual([{ ...saved.tnutLeds![0], hole: moved }]);
        expect(updated.holdLeds).toEqual(saved.holdLeds);
        expect(updated.holdAboveLeds).toEqual(saved.holdAboveLeds);
      });
    });

    it('clears manual roles only after confirming a full strip replacement', async () => {
      const saved = savedWithLeds();
      const ledId = saved.ledPositions![0].id;
      saved.tnutLeds = [{ hole: saved.holes[0], ledIds: [ledId], aboveLedIds: [ledId] }];
      saved.holdLeds = [{ holdId: 17, ledIds: [ledId] }];
      saved.holdAboveLeds = [{ holdId: 17, ledIds: [ledId] }];
      saved.wiring = createWiring(saved.ledPositions!, 'horizontal', 'tl', saved);
      storage.load.mockResolvedValue(saved);
      await openOnLedStep();
      const savesBefore = storage.save.mock.calls.length;
      fireEvent.click(radio('ledStripe'));
      next();
      next();
      expect(controls.confirm).toHaveBeenCalledOnce();
      await respondToConfirm(false);
      expect(storage.save).toHaveBeenCalledTimes(savesBefore);
      expect(saved.tnutLeds[0].ledIds).toEqual([ledId]);
      next();
      await respondToConfirm(true);
      expect(lastSaved()).toMatchObject({ holdLeds: [], holdAboveLeds: [], tnutLeds: [] });
      expect(lastSaved().wiring).toBeUndefined();
      expect(lastSaved().ledStripes?.stripes).toHaveLength(saved.columns);
    });

    it.each(['horizontal', 'vertical'] as const)(
      'opens %s configuration before the inactive, editable photo and one hold-link step',
      async (orientation) => {
        storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 2 });
        await openOnLedStep();
        fireEvent.click(radio('ledStripe'));
        next();
        expect(screen.getByText('sprayLedSetup.stripeConfigTitle')).toBeTruthy();
        fireEvent.click(button(orientation));
        fireEvent.change(field('stripeCount'), { target: { value: '3' } });
        next();
        expect(screen.getByText('sprayLedSetup.stripeEditorTitle')).toBeTruthy();
        expect(controls.canvas?.mode).toBe('pan');
        expect(lastSaved().ledStripes?.orientation).toBe(orientation);
        expect(lastSaved().ledStripes?.stripes.map((stripe) => stripe.ledIds.length)).toEqual([3, 3]);
        back();
        expect(screen.getByText('sprayLedSetup.stripeConfigTitle')).toBeTruthy();
        next();
        expect(controls.confirm).not.toHaveBeenCalled();
        next();
        expect(screen.getByText('sprayLedSetup.holdLedsTitle')).toBeTruthy();
        next();
        expect(screen.getByText('sprayLedSetup.cablePatternTitle')).toBeTruthy();
        expect(screen.queryByText('sprayLedSetup.holdLedsAboveTitle')).toBeNull();
        back();
        back();
        expect(screen.getByText('sprayLedSetup.stripeEditorTitle')).toBeTruthy();
      },
    );

    it('reports total capacity before creating strips', async () => {
      storage.load.mockResolvedValue({ ...savedLayout(), rows: 2, columns: 2 });
      await openOnLedStep();
      fireEvent.click(radio('ledStripe'));
      next();
      const saves = storage.save.mock.calls.length;
      fireEvent.change(field('stripeCount'), { target: { value: '6000' } });
      next();
      expect(screen.getByText('sprayLedSetup.stripeCapacity')).toBeTruthy();
      expect(storage.save).toHaveBeenCalledTimes(saves);
      expect(screen.getByText('sprayLedSetup.stripeConfigTitle')).toBeTruthy();
    });

    it('preserves custom cable order, skips and strip edits through Next, save and reopen', async () => {
      const striped = createLedStripes({ ...savedLayout(), rows: 2, columns: 2 }, 'vertical', 3);
      if (striped === 'capacity') {
        throw new Error('fixture capacity');
      }
      const [first, second] = striped.ledStripes!.stripes;
      const firstOrder = [...first.ledIds].reverse();
      const wiring = {
        direction: 'custom' as const,
        startCorner: 'br' as const,
        initialSkip: 3,
        paths: [[...firstOrder, ...second.ledIds]],
        skips: [{ from: firstOrder.at(-1)!, to: second.ledIds[0], count: 4 }],
      };
      storage.load.mockResolvedValue({ ...striped, wiring });
      const view = await openOnLedStep();
      next();
      next();
      fireEvent.click(button('movePoint'));
      const newStart = { x: 0.2, y: 0.05 };
      act(() => controls.canvas?.onMove?.(first.start, newStart, 500, 700));
      next();
      next();
      next();
      expect(field('initialSkipLabel').value).toBe('3');
      next();
      expect(lastSaved().wiring).toEqual(wiring);
      expect(lastSaved().ledStripes?.stripes[0].start).toEqual(newStart);
      next();
      next();
      next();
      await waitFor(() => expect(controls.back).toHaveBeenCalledOnce());
      const saved = lastSaved();
      view.unmount();
      storage.load.mockResolvedValue(saved);
      await openOnLedStep();
      next();
      next();
      expect(controls.confirm).not.toHaveBeenCalled();
      expect(lastSaved().wiring).toEqual(wiring);
      expect(lastSaved().ledStripes).toEqual(saved.ledStripes);
    });

    it('keeps per-strip counts when revisiting unchanged global configuration', async () => {
      const striped = createLedStripes({ ...savedLayout(), rows: 2, columns: 2 }, 'horizontal', 3);
      if (striped === 'capacity') {
        throw new Error('fixture capacity');
      }
      storage.load.mockResolvedValue(striped);
      await openOnLedStep();
      next();
      next();
      fireEvent.click(button('stripeSelect'));
      const first = striped.ledStripes!.stripes[0];
      tap({ x: (first.start.x + first.end.x) / 2, y: first.start.y });
      fireEvent.click(button('stripeEditCount'));
      fireEvent.change(field('stripeCount'), { target: { value: '5' } });
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'sprayLed.confirm' })));
      back();
      next();
      expect(controls.confirm).not.toHaveBeenCalled();
      expect(lastSaved().ledStripes?.stripes.map((stripe) => stripe.ledIds.length)).toEqual([5, 3]);
    });

    it('asks before restarting strips and preserves the saved cable on cancel', async () => {
      const striped = createLedStripes({ ...savedLayout(), rows: 2, columns: 2 }, 'vertical', 3);
      if (striped === 'capacity') {
        throw new Error('fixture capacity');
      }
      const wiring = {
        direction: 'custom' as const,
        startCorner: 'tl' as const,
        paths: [striped.ledStripes!.stripes.flatMap((stripe) => stripe.ledIds)],
        skips: [],
        initialSkip: 4,
      };
      storage.load.mockResolvedValue({ ...striped, wiring });
      await openOnLedStep();
      next();
      fireEvent.click(button('horizontal'));
      next();
      expect(controls.confirm).toHaveBeenCalledOnce();
      await respondToConfirm(false);
      expect(lastSaved().wiring).toEqual(wiring);
      next();
      await respondToConfirm(true);
      expect(lastSaved().wiring).toBeUndefined();
      expect(lastSaved().ledStripes?.orientation).toBe('horizontal');
    });
  });

  it.each(['grid', 'offset', 'custom'] as const)(
    'offers the LED placements for %s and restores the saved choice',
    async (pattern) => {
      storage.load.mockResolvedValue({ ...savedLayout(), pattern, ledPlacement: 'sides' });
      await open();
      next();
      if (pattern === 'offset') {
        next();
      }
      if (pattern !== 'custom') {
        next();
      }
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(radio('ledCenter')).toBeTruthy();
      expect(radio('ledBelow')).toBeTruthy();
      expect(screen.queryByRole('radio', { name: 'sprayLedSetup.ledStripe' }) !== null).toBe(pattern !== 'custom');
      expect(radio('ledSides').getAttribute('aria-checked')).toBe('true');
      expect(screen.queryByRole('radio', { name: 'sprayLedSetup.ledAlternating' }) !== null).toBe(pattern === 'offset');
      expect(screen.queryByText('sprayLedSetup.ledAlternatingHint')).toBeNull();
      if (pattern === 'offset') {
        fireEvent.click(radio('ledAlternating'));
        expect(screen.getByText('sprayLedSetup.ledAlternatingHint')).toBeTruthy();
        fireEvent.click(radio('ledStripe'));
        expect(screen.queryByText('sprayLedSetup.ledAlternatingHint')).toBeNull();
        fireEvent.click(radio('ledAlternating'));
        expect(screen.getByText('sprayLedSetup.ledAlternatingHint')).toBeTruthy();
      }
      fireEvent.click(radio('ledBelow'));
      expect(screen.queryByText('sprayLedSetup.ledAlternatingHint')).toBeNull();
      back();
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(radio('ledBelow').getAttribute('aria-checked')).toBe('true');
      finish();
      await waitFor(() => expect(controls.back).toHaveBeenCalledOnce());
      expect(storage.save).toHaveBeenLastCalledWith(
        'wall-1',
        expect.objectContaining({ pattern, ledPlacement: 'below' }),
      );
    },
  );

  it.each([false, true])(
    'restores complementary positions and follows changes to the first-row phase (%s)',
    async (firstRowOffset) => {
      storage.load.mockResolvedValue({
        ...savedLayout(),
        pattern: 'offset',
        firstRowOffset,
        ledPlacement: 'alternating',
      });
      await open();
      next();
      next();
      next();
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(radio('ledAlternating').getAttribute('aria-checked')).toBe('true');
      expect(screen.getByTestId('alternating-thumbnail').getAttribute('data-first-row-offset')).toBe(
        String(firstRowOffset),
      );
      back();
      back();
      back();
      fireEvent.click(radio(firstRowOffset ? 'firstFull' : 'firstInset'));
      next();
      next();
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(radio('ledAlternating').getAttribute('aria-checked')).toBe('true');
      expect(screen.getByTestId('alternating-thumbnail').getAttribute('data-first-row-offset')).toBe(
        String(!firstRowOffset),
      );
      finish();
      await waitFor(() => expect(controls.back).toHaveBeenCalledOnce());
      expect(storage.save).toHaveBeenLastCalledWith(
        'wall-1',
        expect.objectContaining({ pattern: 'offset', firstRowOffset: !firstRowOffset, ledPlacement: 'alternating' }),
      );
    },
  );

  it.each(['grid', 'offset'] as const)(
    'clears the strip choice when changing %s spacing to custom',
    async (pattern) => {
      storage.load.mockResolvedValue({ ...savedLayout(), pattern });
      await open();
      next();
      if (pattern === 'offset') {
        next();
      }
      next();
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      fireEvent.click(radio('ledStripe'));
      back();
      back();
      back();
      if (pattern === 'offset') {
        back();
      }
      fireEvent.click(radio('custom'));
      next();
      fireEvent.click(button('add'));
      tap({ x: 0.5, y: 0.5 });
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(screen.queryByRole('radio', { name: 'sprayLedSetup.ledStripe' })).toBeNull();
      expect(controls.header?.trailing.disabled).toBe(true);
      next();
      expect(screen.queryByText('sprayLedSetup.stripeConfigTitle')).toBeNull();
      expect(screen.getByText('sprayLedSetup.ledHint')).toBeTruthy();
    },
  );

  it.each([false, true])(
    'keeps an older custom strip setup until a replacement is confirmed (wired=%s)',
    async (wired) => {
      const generated = createLedStripes({ ...savedLayout(), rows: 2, columns: 2 }, 'vertical', 3);
      if (generated === 'capacity') {
        throw new Error('fixture capacity');
      }
      const moved = moveLedStripeEndpoint(generated, generated.ledStripes!.stripes[0].id, 'start', {
        x: 0.18,
        y: 0.04,
      });
      const wiring = wired
        ? {
            direction: 'custom' as const,
            startCorner: 'tl' as const,
            initialSkip: 2,
            paths: [moved.ledStripes!.stripes.flatMap((stripe) => stripe.ledIds)],
            skips: [],
          }
        : undefined;
      const saved = { ...moved, pattern: 'custom' as const, wiring };
      storage.load.mockResolvedValue(saved);
      await open();
      expect(storage.save).not.toHaveBeenCalled();
      next();
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(lastSaved().ledPositions).toEqual(saved.ledPositions);
      expect(lastSaved().ledStripes).toEqual(saved.ledStripes);
      expect(lastSaved().wiring).toEqual(saved.wiring);
      expect(screen.queryByRole('radio', { name: 'sprayLedSetup.ledStripe' })).toBeNull();
      expect(controls.header?.trailing.disabled).toBe(true);
      const saves = storage.save.mock.calls.length;
      next();
      expect(storage.save).toHaveBeenCalledTimes(saves);
      expect(screen.queryByText('sprayLedSetup.stripeConfigTitle')).toBeNull();
      fireEvent.click(radio('ledCenter'));
      next();
      expect(controls.confirm).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'sprayLedSetup.rebuildLedsTitle' }),
      );
      await respondToConfirm(false);
      expect(storage.save).toHaveBeenCalledTimes(saves);
      expect(lastSaved().ledPositions).toEqual(saved.ledPositions);
      expect(lastSaved().ledStripes).toEqual(saved.ledStripes);
      expect(lastSaved().wiring).toEqual(saved.wiring);
      next();
      await respondToConfirm(true);
      expect(lastSaved().ledPlacement).toBe('center');
      expect(lastSaved().ledStripes).toBeUndefined();
      expect(lastSaved().wiring).toBeUndefined();
    },
  );

  it.each(['grid', 'custom'] as const)(
    'clears complementary positions when changing the wall pattern to %s',
    async (pattern) => {
      storage.load.mockResolvedValue({ ...savedLayout(), pattern: 'offset' });
      await open();
      next();
      next();
      next();
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      fireEvent.click(radio('ledAlternating'));
      expect(radio('ledAlternating').getAttribute('aria-checked')).toBe('true');
      back();
      back();
      back();
      back();
      fireEvent.click(radio(pattern));
      next();
      if (pattern === 'grid') {
        next();
      } else {
        fireEvent.click(button('add'));
        tap({ x: 0.5, y: 0.5 });
      }
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(screen.queryByRole('radio', { name: 'sprayLedSetup.ledAlternating' })).toBeNull();
      expect(controls.header?.trailing.disabled).toBe(true);
      expect(storage.save).toHaveBeenLastCalledWith(
        'wall-1',
        expect.objectContaining({ pattern, ledPlacement: undefined }),
      );
    },
  );

  it('keeps positions and cable edits on write failure and guards duplicate saves', async () => {
    storage.load.mockResolvedValue(savedLayout());
    await open();
    next();
    next();
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    fireEvent.click(radio('ledSides'));
    advanceToWiring();
    expect(screen.getByText('sprayLedSetup.wiringTitle')).toBeTruthy();
    next(); // skipped LEDs
    next(); // Test LEDs
    storage.save.mockRejectedValueOnce(new Error('Disk full'));
    next();
    await screen.findByText('sprayLedSetup.saveFailed');
    expect(controls.back).not.toHaveBeenCalled();
    let resolveSave: (() => void) | undefined;
    storage.save.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const leaveAfterSave = vi.fn();
    controls.back.mockImplementationOnce(() => controls.leave?.(leaveAfterSave));
    const savesBeforeDuplicates = storage.save.mock.calls.length;
    next();
    next();
    back();
    expect(storage.save).toHaveBeenCalledTimes(savesBeforeDuplicates + 1);
    expect(controls.header?.trailing.disabled).toBe(true);
    await act(async () => resolveSave?.());
    expect(controls.back).toHaveBeenCalledOnce();
    expect(leaveAfterSave).toHaveBeenCalledOnce();
  });

  it('retains an unsaved LED choice across wall pattern changes and guards leaving', async () => {
    storage.load.mockResolvedValue(savedLayout());
    await open();
    next();
    next();
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    fireEvent.click(radio('ledCenter'));
    back();
    back();
    back();
    const leave = vi.fn();
    act(() => controls.leave?.(leave));
    expect(leave).not.toHaveBeenCalled();
    expect(controls.confirm).toHaveBeenCalledOnce();
    await respondToConfirm(false);
    fireEvent.click(radio('custom'));
    next();
    fireEvent.click(button('add'));
    tap({ x: 0.5, y: 0.5 });
    next();
    await screen.findByText('sprayLedSetup.ledHint');
    expect(radio('ledCenter').getAttribute('aria-checked')).toBe('true');
  });

  it.each(['frame', 'transform'] as const)('ignores saved positions when the photo %s changes', async (changed) => {
    storage.load.mockResolvedValue(savedLayout());
    if (!backend.source) {
      throw new Error('Missing fixture');
    }
    if (changed === 'frame') {
      backend.source.frame.width++;
    }
    if (changed === 'transform') {
      backend.source.homography[2] = 12;
    }
    await open();
    expect(screen.getByText('sprayLedSetup.photoChanged')).toBeTruthy();
    next();
    next();
    expectHoles(64);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('keeps the saved setup when a hold edit only publishes a new wall version', async () => {
    storage.load.mockResolvedValue(savedLayout());
    if (!backend.source) {
      throw new Error('Missing fixture');
    }
    backend.source.versionId++;
    await open();
    expect(screen.queryByText('sprayLedSetup.photoChanged')).toBeNull();
    next();
    next();
    expectHoles(1);
  });

  describe('replacing LED and cable work', () => {
    function wiredGrid(rows: number, columns: number): TnutLayout {
      const grid = { ...savedLayout(), pattern: 'grid' as const, rows, columns };
      const layout = { ...grid, holes: generateTnutGrid(grid), ledPlacement: 'center' as const };
      const ledPositions = generateLedPositions(layout);
      const wiring = createWiring(ledPositions, 'horizontal', 'tl', layout);
      return {
        ...layout,
        ledPositions,
        wiring: {
          ...wiring,
          initialSkip: 2,
          skips: [{ from: wiring.paths[0][0], to: wiring.paths[0][1], count: 3 }],
        },
      };
    }

    async function growGrid(saved: TnutLayout, size: number) {
      storage.load.mockResolvedValue(saved);
      await open();
      next();
      fireEvent.change(field('rows'), { target: { value: String(size) } });
      fireEvent.change(field('columns'), { target: { value: String(size) } });
      next();
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(storage.save).not.toHaveBeenCalled();
    }

    it.each([false, true])(
      'preserves nut links after reverting a tentative pattern (corrected=%s)',
      async (corrected) => {
        const saved = wiredGrid(3, 3);
        if (corrected) {
          saved.holes = saved.holes.slice(1);
          saved.holes[0] = { x: saved.holes[0].x + 0.02, y: saved.holes[0].y + 0.01 };
          saved.ledPositions = generateLedPositions(saved);
          saved.wiring = createWiring(saved.ledPositions, 'horizontal', 'tl', saved);
        }
        saved.tnutLeds = [{ hole: saved.holes[0], ledIds: [saved.ledPositions![0].id], aboveLedIds: [] }];
        storage.load.mockResolvedValue(saved);
        await open();
        fireEvent.click(radio('custom'));
        fireEvent.click(radio('grid'));
        next();
        next();
        expect(controls.editor?.holes).toEqual(saved.holes);
        next();
        await screen.findByText('sprayLedSetup.ledHint');
        next();
        expect(controls.confirm).not.toHaveBeenCalled();
        expect(lastSaved().tnutLeds).toEqual(saved.tnutLeds);
        expect(lastSaved().wiring).toEqual(saved.wiring);
      },
    );

    it('keeps a deliberately removed nut removed after a tentative pattern round-trip', async () => {
      const saved = wiredGrid(3, 3);
      const hole = saved.holes[0];
      saved.tnutLeds = [{ hole, ledIds: [saved.ledPositions![0].id], aboveLedIds: [] }];
      storage.load.mockResolvedValue(saved);
      await open();
      next();
      next();
      fireEvent.click(button('remove'));
      tap(hole);
      back();
      back();
      fireEvent.click(radio('custom'));
      fireEvent.click(radio('grid'));
      next();
      next();
      expect(controls.editor?.holes).toEqual(saved.holes.slice(1));
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      next();
      if (resolveConfirm) {
        await respondToConfirm(true);
      }
      expect(lastSaved().tnutLeds).toEqual([]);
    });

    it('restores the original grid after inspecting custom holes without editing', async () => {
      const saved = wiredGrid(3, 3);
      saved.holes = saved.holes.slice(1);
      saved.ledPositions = generateLedPositions(saved);
      saved.wiring = createWiring(saved.ledPositions, 'horizontal', 'tl', saved);
      saved.tnutLeds = [{ hole: saved.holes[0], ledIds: [saved.ledPositions![0].id] }];
      storage.load.mockResolvedValue(saved);
      await open();
      fireEvent.click(radio('custom'));
      next();
      expectHoles(0);
      back();
      fireEvent.click(radio('grid'));
      next();
      next();
      expect(controls.editor?.holes).toEqual(saved.holes);
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      next();
      expect(controls.confirm).not.toHaveBeenCalled();
      expect(lastSaved().tnutLeds).toEqual(saved.tnutLeds);
      expect(lastSaved().wiring).toEqual(saved.wiring);
    });

    it('keeps marker-only nut moves, cable and both link roles through save and reopen', async () => {
      const saved = wiredGrid(3, 3);
      saved.ledPlacement = 'below';
      saved.ledPositions = generateLedPositions(saved);
      saved.wiring = createWiring(saved.ledPositions, 'horizontal', 'tl', saved);
      const original = saved.holes[4];
      const moved = { x: original.x + 0.02, y: original.y + 0.01 };
      saved.tnutLeds = [
        { hole: original, ledIds: [saved.ledPositions[4].id], aboveLedIds: [saved.ledPositions[1].id] },
      ];
      storage.load.mockResolvedValue(saved);
      const view = await open();
      next();
      next();
      fireEvent.click(button('movePoint'));
      act(() => controls.canvas?.onMove?.(original, moved, 500, 700));
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      next();
      expect(controls.confirm).not.toHaveBeenCalled();
      const persisted = lastSaved();
      expect(persisted.wiring).toEqual(saved.wiring);
      expect(persisted.ledPositions?.map(({ id, x, y }) => ({ id, x, y }))).toEqual(
        saved.ledPositions.map(({ id, x, y }) => ({ id, x, y })),
      );
      expect(persisted.tnutLeds).toEqual([{ ...saved.tnutLeds[0], hole: moved }]);
      view.unmount();
      storage.load.mockResolvedValue(persisted);
      await open();
      next();
      next();
      expect(controls.editor?.holes).toContainEqual(moved);
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      next();
      expect(controls.confirm).not.toHaveBeenCalled();
      expect(lastSaved().wiring).toEqual(saved.wiring);
      expect(lastSaved().tnutLeds).toEqual(persisted.tnutLeds);
    });

    it.each([false, true])('still reconciles an expanded grid after a marker move and undo=%s', async (undo) => {
      const saved = wiredGrid(2, 2);
      storage.load.mockResolvedValue(saved);
      await open();
      next();
      fireEvent.change(field('rows'), { target: { value: '3' } });
      fireEvent.change(field('columns'), { target: { value: '3' } });
      next();
      const original = controls.editor!.holes[0];
      fireEvent.click(button('movePoint'));
      act(() => controls.canvas?.onMove?.(original, { x: original.x + 0.01, y: original.y + 0.01 }, 500, 700));
      if (undo) {
        fireEvent.click(button('undo'));
      }
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      expect(storage.save).not.toHaveBeenCalled();
      next();
      if (resolveConfirm) {
        await respondToConfirm(true);
      }
      expect(lastSaved().ledPositions!.length).toBeGreaterThanOrEqual(9);
      expect(lastSaved().wiring).toEqual(saved.wiring);
    });

    it('undoes a removed nut and both manual role lists before saving', async () => {
      const saved = wiredGrid(2, 2);
      const hole = saved.holes[0];
      saved.tnutLeds = [{ hole, ledIds: [saved.ledPositions![0].id], aboveLedIds: [] }];
      storage.load.mockResolvedValue(saved);
      await open();
      next();
      next();
      fireEvent.click(button('remove'));
      tap(hole);
      fireEvent.click(button('undo'));
      next();
      await screen.findByText('sprayLedSetup.ledHint');
      next();
      expect(controls.confirm).not.toHaveBeenCalled();
      expect(lastSaved().tnutLeds).toEqual(saved.tnutLeds);
      expect(lastSaved().holes).toEqual(saved.holes);
    });

    it('promotes legacy links only when confirming the mapping step', async () => {
      const saved = savedWithLeds();
      const ledId = saved.ledPositions![0].id;
      saved.holdLeds = [{ holdId: 10, ledIds: [ledId] }];
      backend.fetch.mockResolvedValue({
        wall: { viewerCanEdit: true, layoutId: 12, currentVersion: { id: 34 }, board: { ownerId: 'viewer-1' } },
        holds: [{ id: 10, cx: 150, cy: 280, r: 30 }],
      });
      storage.load.mockResolvedValue(saved);
      await openOnLedStep();
      next();
      next();
      expect(lastSaved().holdLeds).toEqual(saved.holdLeds);
      expect(lastSaved().tnutLeds).toBeUndefined();
      next();
      expect(lastSaved().holdLeds).toEqual([]);
      expect(lastSaved().tnutLeds).toEqual([{ hole: saved.holes[0], ledIds: [ledId] }]);
    });

    it.each(['center', 'sides', 'below', 'alternating'] as const)(
      'uses the matching primary/above wizard steps for %s',
      async (placement) => {
        const saved = {
          ...savedLayout(),
          pattern: placement === 'alternating' ? ('offset' as const) : ('grid' as const),
          ledPlacement: placement,
        };
        storage.load.mockResolvedValue({ ...saved, ledPositions: generateLedPositions(saved) });
        await open();
        next();
        if (placement === 'alternating') {
          next();
        }
        next();
        next();
        await screen.findByText('sprayLedSetup.ledHint');
        next();
        next();
        const hasAbove = placement === 'below' || placement === 'alternating';
        expect(
          screen.getByText(hasAbove ? 'sprayLedSetup.holdLedsBelowTitle' : 'sprayLedSetup.holdLedsTitle'),
        ).toBeTruthy();
        next();
        expect(
          screen.getByText(hasAbove ? 'sprayLedSetup.holdLedsAboveTitle' : 'sprayLedSetup.cablePatternTitle'),
        ).toBeTruthy();
        if (hasAbove) {
          back();
          expect(screen.getByText('sprayLedSetup.holdLedsBelowTitle')).toBeTruthy();
          next();
          next();
          expect(screen.getByText('sprayLedSetup.cablePatternTitle')).toBeTruthy();
          back();
          expect(screen.getByText('sprayLedSetup.holdLedsAboveTitle')).toBeTruthy();
        }
      },
    );

    it('adds the missing grid positions and preserves the original physical indices through cable setup', async () => {
      const saved = wiredGrid(2, 2);
      await growGrid(saved, 3);
      next();
      expect(screen.getByText('sprayLedSetup.ledPositionsTitle')).toBeTruthy();
      expect(controls.confirm).not.toHaveBeenCalled();
      expect(lastSaved().ledPositions).toHaveLength(9);
      expect(lastSaved().wiring).toEqual(saved.wiring);
      advanceToWiring();
      expect(lastSaved().wiring).toEqual(saved.wiring);
    });

    it('persists refreshed upper references when an expanded below layout keeps existing cable work', async () => {
      const saved = wiredGrid(3, 3);
      saved.ledPlacement = 'below';
      saved.ledPositions = generateLedPositions(saved);
      saved.wiring = { ...createWiring(saved.ledPositions, 'horizontal', 'tl', saved), initialSkip: 2 };
      await growGrid(saved, 5);
      next();
      if (controls.confirm.mock.calls.length) {
        await respondToConfirm(true);
      }
      await waitFor(() => expect(storage.save).toHaveBeenCalled());
      const expanded = lastSaved();
      expect(expanded.ledPositions?.some((led) => led.aboveHole)).toBe(true);
      expect(expanded.ledPositions).toEqual(bindLedPositionsToHoles(expanded, photoSource.frame));
      expect(expanded.wiring).toEqual(saved.wiring);
    });

    it('warns about manual edits on expansion and keeps them and their wire when confirmed', async () => {
      const saved = wiredGrid(2, 2);
      const [firstLed, ...otherLeds] = saved.ledPositions ?? [];
      const moved = { ...firstLed, x: 0.12, y: 0.13 };
      saved.ledPositions = [moved, ...otherLeds];
      await growGrid(saved, 3);
      next();
      next();
      expect(controls.confirm).toHaveBeenCalledOnce();
      expect(controls.confirm).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'sprayLedSetup.expandLedsTitle' }),
      );
      await respondToConfirm(false);
      expect(storage.save).not.toHaveBeenCalled();
      expect(screen.getByText('sprayLedSetup.ledHint')).toBeTruthy();
      next();
      await respondToConfirm(true);
      expect(lastSaved().ledPositions).toHaveLength(9);
      expect(lastSaved().ledPositions).toContainEqual(moved);
      expect(lastSaved().wiring).toEqual(saved.wiring);
    });

    it('repairs an older checkpoint that saved a larger hole grid with the previous LED positions', async () => {
      const saved = wiredGrid(3, 3);
      const draft = wiredGrid(4, 4);
      storage.load.mockResolvedValue({ ...draft, wiring: saved.wiring, ledPositions: saved.ledPositions });
      await openOnLedStep();
      next();
      await respondToConfirm(true);
      expect(lastSaved().ledPositions).toHaveLength(21);
      expect(lastSaved().wiring).toEqual(saved.wiring);
    });

    it('asks before a rebuild clears holds linked to LEDs by hand', async () => {
      const saved = savedWithLeds();
      const ledId = saved.ledPositions?.[0]?.id ?? '';
      storage.load.mockResolvedValue({ ...saved, holdLeds: [{ holdId: 1, ledIds: [ledId] }] });
      await openOnLedStep();
      fireEvent.click(radio('ledBelow'));
      next();
      expect(controls.confirm).toHaveBeenCalledOnce();
      await respondToConfirm(true);
      expect(lastSaved().holdLeds).toEqual([]);
    });

    it('asks before replacing a hand-moved LED, and Keep editing keeps it', async () => {
      storage.load.mockResolvedValue(savedWithLeds());
      await openOnLedStep();
      next();
      fireEvent.click(button('movePoint'));
      act(() => controls.canvas?.onMove?.({ x: 0.3, y: 0.4 }, { x: 0.35, y: 0.45 }, 500, 700));
      back();
      fireEvent.click(radio('ledBelow'));
      next();
      expect(controls.confirm).toHaveBeenCalledOnce();
      expect(controls.confirm.mock.calls[0][0]).toMatchObject({
        title: 'sprayLedSetup.rebuildLedsTitle',
        message: 'sprayLedSetup.rebuildLedsBody',
      });
      expect(screen.getByText('sprayLedSetup.ledHint')).toBeTruthy();
      expect(lastSaved().ledPositions).toEqual([expect.objectContaining({ x: 0.35, y: 0.45 })]);
      await respondToConfirm(false);
      expect(screen.getByText('sprayLedSetup.ledHint')).toBeTruthy();
      next();
      await respondToConfirm(true);
      expect(screen.getByText('sprayLedSetup.ledPositionsTitle')).toBeTruthy();
      expect(screen.getByTestId('hole-editor').getAttribute('data-led-count')).toBe('1');
      expect(lastSaved().ledPlacement).toBe('below');
      expect(lastSaved().ledPositions).not.toEqual([expect.objectContaining({ x: 0.35, y: 0.45 })]);
    });

    it('asks before clearing a cable path', async () => {
      const layout = savedWithLeds();
      storage.load.mockResolvedValue({
        ...layout,
        wiring: createWiring(layout.ledPositions ?? [], 'horizontal', 'tl', layout),
      });
      await openOnLedStep();
      fireEvent.click(radio('ledBelow'));
      next();
      expect(controls.confirm).toHaveBeenCalledOnce();
      await respondToConfirm(true);
      expect(lastSaved().wiring).toBeUndefined();
    });

    it('rebuilds LEDs nobody touched without asking', async () => {
      storage.load.mockResolvedValue(savedWithLeds());
      await openOnLedStep();
      fireEvent.click(radio('ledBelow'));
      next();
      expect(controls.confirm).not.toHaveBeenCalled();
      expect(screen.getByText('sprayLedSetup.ledPositionsTitle')).toBeTruthy();
    });

    it('does not count a generated set the climber only walked past', async () => {
      storage.load.mockResolvedValue(savedLayout());
      await openOnLedStep();
      fireEvent.click(radio('ledCenter'));
      next();
      back();
      fireEvent.click(radio('ledBelow'));
      next();
      expect(controls.confirm).not.toHaveBeenCalled();
      expect(lastSaved().ledPlacement).toBe('below');
    });
  });

  describe('saving LED and cable work as you go', () => {
    it('writes the generated LEDs, a moved LED and the cable as each step closes', async () => {
      storage.load.mockResolvedValue(savedLayout());
      await openOnLedStep();
      fireEvent.click(radio('ledCenter'));
      next();
      expect(lastSaved().ledPositions).toEqual([expect.objectContaining({ x: 0.3, y: 0.4 })]);
      fireEvent.click(button('movePoint'));
      act(() => controls.canvas?.onMove?.({ x: 0.3, y: 0.4 }, { x: 0.35, y: 0.45 }, 500, 700));
      next();
      expect(lastSaved().ledPositions).toEqual([expect.objectContaining({ x: 0.35, y: 0.45 })]);
      next(); // holds and LEDs → cable pattern
      next();
      next();
      expect(lastSaved().wiring).toBeUndefined();
      fireEvent.change(field('initialSkipLabel'), { target: { value: '3' } });
      next();
      expect(lastSaved().wiring?.initialSkip).toBe(3);
    });

    it('saves LED and cable edits when stepping back', async () => {
      storage.load.mockResolvedValue(savedWithLeds());
      await openOnLedStep();
      next();
      fireEvent.click(button('movePoint'));
      act(() => controls.canvas?.onMove?.({ x: 0.3, y: 0.4 }, { x: 0.35, y: 0.45 }, 500, 700));
      back();
      expect(lastSaved().ledPositions).toEqual([expect.objectContaining({ x: 0.35, y: 0.45 })]);
      next();
      next();
      next(); // holds and LEDs → cable pattern
      fireEvent.click(radio('customCable'));
      next();
      next();
      expect(lastSaved().wiring?.paths).toEqual([]);
      fireEvent.click(button('drawCable'));
      tap({ x: 0.35, y: 0.45 });
      back();
      expect(lastSaved().wiring?.paths).toHaveLength(1);
      expect(screen.getByText('sprayLedSetup.initialSkipTitle')).toBeTruthy();
    });

    it('writes nothing when walking over unchanged steps', async () => {
      storage.load.mockResolvedValue(savedWithLeds());
      await openOnLedStep();
      const savesAfterHoles = storage.save.mock.calls.length;
      advanceToWiring();
      back();
      back();
      back();
      back(); // cable pattern → holds and LEDs
      back();
      back();
      expect(screen.getByText('sprayLedSetup.ledHint')).toBeTruthy();
      expect(storage.save.mock.calls.slice(savesAfterHoles).map(([, draft]) => (draft as TnutLayout).wiring)).toEqual([
        expect.objectContaining({ direction: 'horizontal' }),
      ]);
    });

    it('moves on and retries at the next step when a save fails', async () => {
      storage.load.mockResolvedValue(savedLayout());
      await openOnLedStep();
      fireEvent.click(radio('ledCenter'));
      storage.save.mockRejectedValueOnce(new Error('Disk full'));
      next();
      expect(screen.getByText('sprayLedSetup.ledPositionsTitle')).toBeTruthy();
      await screen.findByText('sprayLedSetup.saveFailed');
      const savesAfterFailure = storage.save.mock.calls.length;
      next();
      expect(storage.save).toHaveBeenCalledTimes(savesAfterFailure + 1);
      expect(screen.queryByText('sprayLedSetup.saveFailed')).toBeNull();
    });

    it('still guards a placement change no step has saved yet', async () => {
      storage.load.mockResolvedValue(savedLayout());
      await openOnLedStep();
      fireEvent.click(radio('ledCenter'));
      next();
      back();
      fireEvent.click(radio('ledBelow'));
      back();
      back();
      back();
      const leave = vi.fn();
      act(() => controls.leave?.(leave));
      expect(controls.confirm).toHaveBeenCalledOnce();
      expect(leave).not.toHaveBeenCalled();
    });

    it('leaves without asking once the LED work is saved', async () => {
      storage.load.mockResolvedValue(savedLayout());
      await openOnLedStep();
      fireEvent.click(radio('ledCenter'));
      next();
      back();
      back();
      back();
      back();
      const leave = vi.fn();
      act(() => controls.leave?.(leave));
      expect(leave).toHaveBeenCalledOnce();
      expect(controls.confirm).not.toHaveBeenCalled();
    });

    it('keeps the earlier setup untouched before the holes are confirmed', async () => {
      storage.load.mockResolvedValue(savedWithLeds());
      await open();
      fireEvent.click(radio('custom'));
      next();
      back();
      expect(storage.save).not.toHaveBeenCalled();
    });
  });

  it('does not fetch private photos before authentication or when edit access is absent', async () => {
    controls.authenticated = false;
    const view = render(<SprayWallLedSetupScreen wallUuid="wall-1" />);
    expect(backend.fetch).not.toHaveBeenCalled();
    controls.authenticated = true;
    backend.fetch.mockResolvedValue({ wall: { viewerCanEdit: false, board: { ownerId: 'viewer-1' } } });
    view.rerender(<SprayWallLedSetupScreen wallUuid="wall-1" />);
    await screen.findByText('sprayLedSetup.unavailable');
    expect(backend.cache).not.toHaveBeenCalled();
    expect(controls.header).toBeNull();
  });

  it('opens for a gym admin who can edit the wall', async () => {
    const payload = await backend.fetch();
    backend.fetch.mockResolvedValue({ ...payload, wall: { ...payload.wall, board: { ownerId: 'someone-else' } } });
    render(<SprayWallLedSetupScreen wallUuid="wall-1" />);
    await waitFor(() => expect(backend.cache).toHaveBeenCalled());
    expect(screen.queryByText('sprayLedSetup.unavailable')).toBeNull();
  });

  it('shows a failed upload as the save error, and clears it once one lands', async () => {
    await act(async () => render(<SprayWallLedSetupScreen wallUuid="wall-1" />));
    await screen.findByText('sprayLedSetup.patternTitle');
    expect(screen.queryByText('sprayLedSetup.saveFailed')).toBeNull();

    act(() => notifySprayWallLedUploadOutcome('wall-1', 'failed'));
    expect(screen.getByText('sprayLedSetup.saveFailed')).toBeTruthy();
    act(() => notifySprayWallLedUploadOutcome('other-wall', 'uploaded'));
    expect(screen.getByText('sprayLedSetup.saveFailed')).toBeTruthy();
    act(() => notifySprayWallLedUploadOutcome('wall-1', 'uploaded'));
    expect(screen.queryByText('sprayLedSetup.saveFailed')).toBeNull();
  });

  it('retries a photo-load failure through the viewer-scoped query key', async () => {
    backend.cache.mockRejectedValueOnce(new Error('Download failed'));
    render(<SprayWallLedSetupScreen wallUuid="wall-1" />);
    await screen.findByText('sprayLedSetup.loadFailed');
    fireEvent.click(button('retry'));
    await screen.findByText('sprayLedSetup.patternTitle');
    expect(backend.client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['wall', 'wall-1', 7] });
    await waitFor(() => expect(backend.cache).toHaveBeenCalledTimes(2));
  });
});
