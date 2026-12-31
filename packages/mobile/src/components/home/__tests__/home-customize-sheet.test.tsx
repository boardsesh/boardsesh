// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { SettingsChange } from '../../../settings/hooks';

const settings = vi.hoisted(() => ({
  listeners: new Set<(change: SettingsChange) => void>(),
  values: new Map<string, unknown>(),
}));
const analytics = vi.hoisted(() => ({ trackSettingChanged: vi.fn() }));
const flags = vi.hoisted(() => ({ logbookImport: false, profileSummary: false }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../../settings/hooks', async () => {
  const { useCallback, useSyncExternalStore } = await import('react');
  const subscribeSettings = (listener: (change: SettingsChange) => void) => {
    settings.listeners.add(listener);
    return () => settings.listeners.delete(listener);
  };
  const setSetting = (key: string, value: unknown) => {
    settings.values.set(key, value);
    for (const listener of settings.listeners) {
      listener({ kind: 'setting', key: key as never });
    }
  };
  return {
    subscribeSettings,
    hasSetting: (key: string) => settings.values.has(key),
    getSetting: (key: string) => settings.values.get(key) ?? null,
    setSetting,
    // Boolean switches only here; an unset one reads as on, like its default.
    useSetting: (key: string) => {
      const value = useSyncExternalStore(subscribeSettings, () => settings.values.get(key) ?? true);
      const setValue = useCallback((next: unknown) => setSetting(key, next), [key]);
      return [value, setValue];
    },
  };
});
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => flags.logbookImport,
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useProfileSummaryEnabled: () => flags.profileSummary,
}));
vi.mock('../../../lib/settings-analytics', () => ({ trackSettingChanged: analytics.trackSettingChanged }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../use-ios-sheet-background-style', () => ({ useIosSheetBackgroundStyle: () => undefined }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
  }),
}));
vi.mock('react-native', () => ({
  FlatList: () => null,
  Platform: { OS: 'web' },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    brandColors: { primary: 'brand' },
    systemColors: {
      secondaryLabel: 'secondary',
      tertiaryLabel: 'tertiary',
      secondaryBackground: 'surface',
      groupedBackground: 'grouped',
      separator: 'separator',
    },
  }),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ header, children }: { header?: ReactNode; children?: ReactNode }) =>
    createElement('div', { 'data-sheet': 'true' }, header, children),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title }: { title: string }) => createElement('header', null, title),
}));
vi.mock('../../Button', () => ({
  Button: ({
    title,
    onPress,
    disabled,
    testID,
  }: {
    title: string;
    onPress: () => void;
    disabled: boolean;
    testID: string;
  }) => createElement('button', { onClick: onPress, disabled, 'data-testid': testID }, title),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    disabled,
    testID,
  }: {
    children?: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    testID?: string;
  }) => createElement('button', { onClick: onPress, disabled, 'data-testid': testID }, children),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('p', null, children) }));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange: (enabled: boolean) => void;
  }) =>
    createElement('input', {
      type: 'checkbox',
      role: 'switch',
      'aria-label': label,
      checked: value,
      onChange: () => onValueChange(!value),
    }),
}));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetFlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListFooterComponent,
  }: {
    data: Array<{ id: string }>;
    renderItem: (entry: { item: { id: string }; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
  }) =>
    createElement(
      'section',
      null,
      createElement('header', null, ListHeaderComponent),
      ...data.map((item, index) => createElement('div', { key: item.id }, renderItem({ item, index }))),
      createElement('footer', null, ListFooterComponent),
    ),
}));

import { HomeCustomizeSheet } from '../HomeCustomizeSheet';
import { useHomeSectionControls } from '../use-home-section-controls';
import { homeSectionsStore, isDefaultHomeLayout, isFocusedHomeLayout } from '../../../lib/home-sections';

const SECTION_KEY = 'mobile.settings.homeSections.sections';

function renderSheet() {
  render(createElement(HomeCustomizeSheet, { visible: true, onClose: vi.fn() }));
}

function switchLabels(): string[] {
  return screen.getAllByRole('switch').map((element) => element.getAttribute('aria-label') ?? '');
}

beforeEach(() => {
  flags.logbookImport = false;
  flags.profileSummary = false;
  settings.values.clear();
  homeSectionsStore.restoreDefaults();
  analytics.trackSettingChanged.mockClear();
});

afterEach(() => {
  cleanup();
});

describe('HomeCustomizeSheet', () => {
  it('lists the built sections in the default order, the feed last and without arrows', () => {
    renderSheet();
    expect(switchLabels()).toEqual([
      `${SECTION_KEY}.rings`,
      `${SECTION_KEY}.projectBeta`,
      `${SECTION_KEY}.beta`,
      `${SECTION_KEY}.week`,
      `${SECTION_KEY}.boardWeek`,
      `${SECTION_KEY}.gym`,
      `${SECTION_KEY}.projects`,
      'climbLater.title',
      `${SECTION_KEY}.newBenchmarks`,
      `${SECTION_KEY}.playlists`,
      `${SECTION_KEY}.session`,
      `${SECTION_KEY}.feed`,
    ]);
    const off = screen.getAllByRole('switch').filter((element) => !(element as HTMLInputElement).checked);
    expect(off.map((element) => element.getAttribute('aria-label'))).toEqual([
      `${SECTION_KEY}.beta`,
      `${SECTION_KEY}.session`,
    ]);
    expect(screen.getByTestId('section-layout-move-up-week')).toBeTruthy();
    expect(screen.queryByTestId('section-layout-move-up-feed')).toBeNull();
    expect(screen.queryByTestId('section-layout-move-down-feed')).toBeNull();
    expect((screen.getByTestId('home-customize-restore-defaults') as HTMLButtonElement).disabled).toBe(true);
  });

  it('gives Jump back in no switch, and only the crew row to change places with', () => {
    renderSheet();
    const arrow = (testId: string) => screen.getByTestId(testId) as HTMLButtonElement;
    expect(screen.getByTestId('section-layout-always-jumpBackIn').textContent).toContain(`${SECTION_KEY}.jumpBackIn`);
    expect(arrow('section-layout-move-down-jumpBackIn').disabled).toBe(true);
    expect(arrow('section-layout-move-up-projectBeta').disabled).toBe(true);
    act(() => {
      fireEvent.click(arrow('section-layout-move-up-jumpBackIn'));
    });
    expect(homeSectionsStore.getLayout().order.slice(0, 2)).toEqual(['jumpBackIn', 'rings']);
    expect(arrow('section-layout-move-down-jumpBackIn').disabled).toBe(false);
    expect(arrow('section-layout-move-up-projectBeta').disabled).toBe(false);
  });

  it('Focused keeps new beta for your projects, your week and the feed, and hides the rest', () => {
    renderSheet();
    act(() => {
      fireEvent.click(screen.getByTestId('home-customize-focused'));
    });
    expect(isFocusedHomeLayout(homeSectionsStore.getLayout())).toBe(true);
    const on = screen.getAllByRole('switch').filter((element) => (element as HTMLInputElement).checked);
    expect(on.map((element) => element.getAttribute('aria-label'))).toEqual([
      `${SECTION_KEY}.projectBeta`,
      `${SECTION_KEY}.week`,
      `${SECTION_KEY}.feed`,
    ]);
    expect(analytics.trackSettingChanged).toHaveBeenCalledWith('homeScreen', 'preset', 'focused');
    expect((screen.getByTestId('home-customize-focused') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('home-customize-restore-defaults') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Show all turns every section on', () => {
    renderSheet();
    act(() => {
      fireEvent.click(screen.getByTestId('home-customize-show-all'));
    });
    expect(screen.getAllByRole('switch').every((element) => (element as HTMLInputElement).checked)).toBe(true);
    expect((screen.getByTestId('home-customize-show-all') as HTMLButtonElement).disabled).toBe(true);
  });

  it('moves a section one listed row, over the ones the sheet leaves out, and reports it by section id', () => {
    renderSheet();
    act(() => {
      fireEvent.click(screen.getByTestId('section-layout-move-up-gym'));
    });
    // Past the week on your board, the row above it.
    expect(switchLabels().slice(4, 6)).toEqual([`${SECTION_KEY}.gym`, `${SECTION_KEY}.boardWeek`]);
    expect(analytics.trackSettingChanged.mock.calls).toEqual([['homeScreen', 'moveUp', 'gym']]);
  });

  it('switches a section and Restore defaults brings back the default Home', () => {
    renderSheet();
    act(() => {
      fireEvent.click(screen.getByRole('switch', { name: `${SECTION_KEY}.feed` }));
    });
    expect(homeSectionsStore.getLayout().visible.feed).toBe(false);
    expect(analytics.trackSettingChanged).toHaveBeenCalledWith('homeScreen', 'feed', false);
    act(() => {
      fireEvent.click(screen.getByTestId('home-customize-restore-defaults'));
    });
    expect(isDefaultHomeLayout(homeSectionsStore.getLayout())).toBe(true);
    expect(settings.values.get('homeSectionsV2')).toBeNull();
  });

  it('refuses a move that cannot happen, without reporting it', () => {
    const { result } = renderHook(() => useHomeSectionControls());
    expect([result.current.onMove('session', 1), result.current.onMove('projectBeta', -1)]).toEqual([false, false]);
    expect(analytics.trackSettingChanged).not.toHaveBeenCalled();
  });

  it('offers the logbook card first, fixed in place, only while the import flag is on', () => {
    flags.logbookImport = true;
    const { result } = renderHook(() => useHomeSectionControls());
    expect(result.current.rows[0]).toMatchObject({ id: 'logbookImport', visible: true });
    expect(result.current.onMove('logbookImport', 1)).toBe(false);
    act(() => result.current.onVisibleChange('logbookImport', false));
    expect(settings.values.get('homeLogbookImportCardShown')).toBe(false);
    expect(homeSectionsStore.getLayout().visible.feed).toBe(true);
    expect(result.current.canRestoreDefaults).toBe(true);
    act(() => result.current.restoreDefaults());
    expect(settings.values.get('homeLogbookImportCardShown')).toBe(true);
  });

  it('offers the year recap after the logbook card, fixed in place, only while profile-summary is on', () => {
    flags.logbookImport = true;
    flags.profileSummary = true;
    const { result } = renderHook(() => useHomeSectionControls());
    expect(result.current.rows.slice(0, 3).map((row) => [row.id, row.movable])).toEqual([
      ['logbookImport', false],
      ['yearRecap', false],
      ['rings', true],
    ]);
    expect(result.current.onMove('yearRecap', -1)).toBe(false);
    act(() => result.current.onVisibleChange('yearRecap', false));
    expect(settings.values.get('homeYearRecapCardShown')).toBe(false);
    expect(analytics.trackSettingChanged).toHaveBeenCalledWith('homeScreen', 'yearRecap', false);
    expect(settings.values.get('homeLogbookImportCardShown')).toBeUndefined();
    expect(result.current.canShowAll).toBe(true);
    expect(result.current.canRestoreDefaults).toBe(true);
    act(() => result.current.showAll());
    expect(settings.values.get('homeYearRecapCardShown')).toBe(true);

    flags.profileSummary = false;
    const { result: flagOff } = renderHook(() => useHomeSectionControls());
    expect(flagOff.current.rows.map((row) => row.id)).not.toContain('yearRecap');
  });
});
