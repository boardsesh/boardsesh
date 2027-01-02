// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { MoreFormModel } from '../../../MoreForm.types';

// Screen-level wiring only: which board shows the MoonBoard section, and that
// its switch writes the setting. What the section contains is covered by
// board-look-model.test.ts.

const screen = vi.hoisted(() => ({
  activeBoardType: 'moonboard' as string | null,
  platform: 'ios',
  gpuOffered: true,
  gymArrivalOn: true,
  hasRadio: true,
  showPreview: false,
  applyPreset: vi.fn(),
  lastModel: null as MoreFormModel | null,
  lightingSections: [] as MoreFormModel['sections'],
}));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return screen.platform;
    },
  },
  StyleSheet: { create: (styles: unknown) => styles },
  ActivityIndicator: () => null,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  useWindowDimensions: () => ({ width: 393, height: 852, fontScale: 1, scale: 3 }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) => {
    screen.lastModel = model;
    return null;
  },
}));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ scopedRouter: { push: vi.fn() } }));
vi.mock('../../../board-look/BoardLookCarousel', () => ({
  BoardLookCarousel: ({ onSelect }: { onSelect: (id: string) => void }) =>
    createElement('button', { onClick: () => onSelect('aura') }, 'Board preset preview'),
}));
vi.mock('../../../../theme/tokens', () => ({
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 },
  borderRadius: { lg: 12 },
}));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../AppMenu', () => ({ AppMenu: () => null }));
vi.mock('../../../ListRow', () => ({ ListRow: () => null }));
vi.mock('../../../SectionHeader', () => ({ SectionHeader: () => null }));
vi.mock('../../../SegmentedControl', () => ({ SegmentedControl: () => null }));
vi.mock('../../../SwitchRow', () => ({ SwitchRow: () => null }));
vi.mock('../../MarkerMultiplierSlider', () => ({ MarkerMultiplierSlider: () => null }));
vi.mock('../../../board-look/board-look-card-metrics', () => ({ boardLookCardHeight: () => 240 }));
vi.mock('../../../../hooks/use-board-preview-climb', () => ({
  useBoardPreviewClimb: () => ({ preview: screen.showPreview ? {} : null }),
}));
vi.mock('../../../../lib/board-render/use-board-look-settings', () => ({
  useBoardLookSettings: () => ({
    settings: {},
    matchingOptionId: 'aura',
    boardseshRendererAvailable: true,
    requestedMode: 'aura',
    applyPreset: screen.applyPreset,
    restoreCustomLook: vi.fn(),
  }),
}));
vi.mock('../../../../lib/hold-color-overrides', () => ({
  countHoldMarkerOverrides: () => 0,
  useHoldColorOverrides: () => ({ markerOverrides: {} }),
}));
vi.mock('../../../../lib/board-render/board-look-options', () => ({
  BOARD_LOOK_SETTINGS_OPTIONS: [],
  drawableBoardLookOptions: () => [],
}));
vi.mock('../../../../hooks/use-os-accessibility-signals', () => ({ useOsAccessibilitySignals: () => ({}) }));
vi.mock('../../../../lib/board-render/board-look-suggestions', () => ({
  applyBoardLookSuggestion: vi.fn(),
  pickBoardLookSuggestion: () => null,
}));
vi.mock('../../../../lib/board-render/board-look-suggestion-dismissals', () => ({
  ALL_BOARD_LOOK_SUGGESTIONS_DISMISSED: {},
  dismissBoardLookSuggestion: vi.fn(),
  loadBoardLookSuggestionDismissals: () => new Promise(() => {}),
}));
vi.mock('../../../../lib/spray-wall-look-preference', () => ({
  useSprayWallsUseOwnLookSetting: () => ({ useOwnLook: false, setUseOwnLook: vi.fn() }),
}));
vi.mock('../../../../providers/feature-flags-provider', () => ({
  useGpuAccelerationSettingOffered: () => screen.gpuOffered,
}));
vi.mock('../../../../lib/gym-arrival/gym-arrival-flags', () => ({ useGymArrivalEnabled: () => screen.gymArrivalOn }));
vi.mock('../../../../lib/ble/read-silent-scan-permission', () => ({ canScanForBoards: () => screen.hasRadio }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../../lib/settings-analytics', () => ({ withSettingTracking: (model: MoreFormModel) => model }));
vi.mock('../../board-lighting/use-board-lighting-sections', () => ({
  useBoardLightingSections: () => screen.lightingSections,
}));
vi.mock('../../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: screen.activeBoardType ? { boardType: screen.activeBoardType } : null }),
}));

import { BoardLookScreen } from '../BoardLookScreen';
import { DEFAULT_SETTINGS, getSetting, setSetting } from '../../../../settings';

function moonboardToggle() {
  const row = screen.lastModel?.sections
    .find((section) => section.key === 'moonboard')
    ?.rows.find((candidate) => candidate.key === 'moonboardGridLabels');
  return row?.kind === 'toggle' ? row : undefined;
}

afterEach(() => {
  cleanup();
  screen.activeBoardType = 'moonboard';
  screen.platform = 'ios';
  screen.gpuOffered = true;
  screen.gymArrivalOn = true;
  screen.hasRadio = true;
  setSetting('switchBoardsAtGyms', DEFAULT_SETTINGS.switchBoardsAtGyms);
  screen.showPreview = false;
  screen.applyPreset.mockClear();
  screen.lastModel = null;
  screen.lightingSections = [];
  setSetting('moonboardGridLabels', DEFAULT_SETTINGS.moonboardGridLabels);
  setSetting('gpuAcceleration', DEFAULT_SETTINGS.gpuAcceleration);
});

describe('BoardLookScreen switching boards at another gym', () => {
  const gymToggle = () => {
    const row = screen.lastModel?.sections.find(({ key }) => key === 'gymArrival')?.rows[0];
    return row?.kind === 'toggle' ? row : undefined;
  };

  it('is on until they turn it off', () => {
    render(<BoardLookScreen />);
    expect(gymToggle()?.value).toBe(true);
    act(() => gymToggle()?.onValueChange(false));
    expect(getSetting('switchBoardsAtGyms')).toBe(false);
    expect(gymToggle()?.value).toBe(false);
  });

  it.each([
    ['gym arrival is switched off', () => (screen.gymArrivalOn = false)],
    ['this device has no radio for boards', () => (screen.hasRadio = false)],
  ])('is not offered when %s', (_why, change) => {
    change();
    render(<BoardLookScreen />);
    expect(gymToggle()).toBeUndefined();
  });
});

describe('BoardLookScreen MoonBoard grid labels', () => {
  it('shows the switch, on by default, when the active board is a MoonBoard', () => {
    render(<BoardLookScreen />);
    expect(moonboardToggle()?.value).toBe(true);
  });

  it('hides the section when the active board is a Kilter', () => {
    screen.activeBoardType = 'kilter';
    render(<BoardLookScreen />);
    expect(screen.lastModel?.sections.map((section) => section.key)).not.toContain('moonboard');
  });

  it('hides the section when no board is picked yet', () => {
    screen.activeBoardType = null;
    render(<BoardLookScreen />);
    expect(screen.lastModel?.sections.map((section) => section.key)).not.toContain('moonboard');
  });

  it('writes the setting when the switch flips', () => {
    render(<BoardLookScreen />);
    act(() => moonboardToggle()?.onValueChange(false));
    expect(getSetting('moonboardGridLabels')).toBe(false);
    expect(moonboardToggle()?.value).toBe(false);
  });
});

function gpuToggle() {
  const row = screen.lastModel?.sections
    .find((section) => section.key === 'gpuAcceleration')
    ?.rows.find((candidate) => candidate.key === 'gpuAcceleration');
  return row?.kind === 'toggle' ? row : undefined;
}

describe('BoardLookScreen GPU acceleration', () => {
  it('shows the switch, on by default, with its name and hint', () => {
    render(<BoardLookScreen />);
    expect(gpuToggle()?.value).toBe(true);
    expect(gpuToggle()?.label).toBe('mobile.settings.boardLook.gpuAcceleration.title');
    expect(gpuToggle()?.subtitle).toBe('mobile.settings.boardLook.gpuAcceleration.description');
  });

  it('hides the row when this binary cannot use the GPU or the kill switch is off', () => {
    screen.gpuOffered = false;
    render(<BoardLookScreen />);
    expect(screen.lastModel?.sections.map((section) => section.key)).not.toContain('gpuAcceleration');
  });

  it('writes the setting both ways', () => {
    render(<BoardLookScreen />);
    act(() => gpuToggle()?.onValueChange(false));
    expect(getSetting('gpuAcceleration')).toBe(false);
    expect(gpuToggle()?.value).toBe(false);
    act(() => gpuToggle()?.onValueChange(true));
    expect(getSetting('gpuAcceleration')).toBe(true);
  });
});

describe('BoardLookScreen renderer routing', () => {
  it('renders the preset subtree in RN on Android and keeps preset selection wired', () => {
    screen.platform = 'android';
    screen.showPreview = true;
    const view = render(<BoardLookScreen />);
    fireEvent.click(view.getByRole('button', { name: 'Board preset preview' }));
    expect(screen.applyPreset).toHaveBeenCalledWith('aura');
    expect(screen.lastModel).toBeNull();
  });

  it('keeps iOS on the native form with its preview model', () => {
    screen.showPreview = true;
    const view = render(<BoardLookScreen />);
    expect(view.queryByText('Board preset preview')).toBeNull();
    expect(screen.lastModel?.sections.find((section) => section.key === 'presets')?.rows[0].kind).toBe('custom');
  });
});

// The player's preview-first card opens this page for the keep-lighting choice
// (`?section=lighting`), so the lighting group leads.
describe('BoardLookScreen opened for its lighting', () => {
  it('leads with the lighting group only when asked', () => {
    screen.lightingSections = [{ key: 'lighting', title: 'Board lighting', rows: [] }];
    render(<BoardLookScreen leadWithLighting />);
    expect(screen.lastModel?.sections[0]?.key).toBe('lighting');
    cleanup();

    render(<BoardLookScreen />);
    expect(screen.lastModel?.sections.at(-1)?.key).toBe('lighting');
  });
});
