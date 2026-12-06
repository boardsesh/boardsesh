// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoreButtonRow, MoreFormModel, MoreToggleRow } from '../../../MoreForm.types';
import type { SettingsChange } from '../../../../settings/hooks';

// The real controls, store and native (Android) rows; only the native form, the
// platform, the reporting and the settings file are stand-ins.
const captured = vi.hoisted(() => ({ model: null as MoreFormModel | null }));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const settings = vi.hoisted(() => ({
  listeners: new Set<(change: SettingsChange) => void>(),
  values: new Map<string, unknown>(),
}));
const settingsFile = vi.hoisted(() => ({
  subscribe: (listener: (change: SettingsChange) => void) => {
    settings.listeners.add(listener);
    return () => {
      settings.listeners.delete(listener);
    };
  },
  get: (key: string) => settings.values.get(key) ?? null,
  set: (key: string, value: unknown) => {
    settings.values.set(key, value);
    for (const listener of settings.listeners) listener({ kind: 'setting', key: key as never });
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  useWindowDimensions: () => ({ width: 375, height: 667, fontScale: 1, scale: 2 }),
  View: () => null,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) => {
    captured.model = model;
    return null;
  },
}));
vi.mock('../../../section-layout/SectionLayoutFormList', () => ({ SectionLayoutFormList: () => null }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../Text', () => ({ Text: () => null }));
vi.mock('../../../SwitchRow', () => ({ SwitchRow: () => null }));
vi.mock('../../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { primary: 'brand' } }),
}));
vi.mock('../../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../../settings/hooks', () => ({
  subscribeSettings: settingsFile.subscribe,
  getSetting: settingsFile.get,
  setSetting: settingsFile.set,
}));

import { DiscoverSettingsScreen } from '../DiscoverSettingsScreen';
import { discoverSectionsStore } from '../../../../lib/discover/discover-sections';

const SECTION_KEY = 'mobile.settings.discoverSections.sections';

function rows() {
  return captured.model?.sections.flatMap((section) => section.rows) ?? [];
}
function toggle(key: string): MoreToggleRow {
  const row = rows().find((candidate) => candidate.key === key);
  if (row?.kind !== 'toggle') throw new Error(`no toggle row ${key}`);
  return row;
}
function restoreButton(): MoreButtonRow {
  const row = rows().find((candidate) => candidate.key === 'restoreDefaults');
  if (row?.kind !== 'button') throw new Error('no Restore default');
  return row;
}

beforeEach(() => {
  captured.model = null;
  analytics.track.mockClear();
  act(() => discoverSectionsStore.restoreDefaults());
});
afterEach(cleanup);

describe('Settings › Discover', () => {
  it('lists every shelf in the hub order, all on, with Restore default off', () => {
    render(<DiscoverSettingsScreen />);
    expect(
      rows()
        .filter((row) => row.kind === 'toggle')
        .map((row) => row.key),
    ).toEqual(['saved', 'mine', 'forYou', 'madeByBoardsesh', 'following', 'popular', 'new']);
    expect(toggle('forYou').label).toBe(`${SECTION_KEY}.forYou`);
    expect(rows().every((row) => row.kind !== 'toggle' || row.value)).toBe(true);
    expect(restoreButton().disabled).toBe(true);
  });

  it('hides For you and the community shelves (#6726) and reports each change', () => {
    render(<DiscoverSettingsScreen />);
    act(() => toggle('forYou').onValueChange(false));
    act(() => toggle('popular').onValueChange(false));
    expect(discoverSectionsStore.getLayout().visible).toMatchObject({ forYou: false, popular: false, new: true });
    expect(toggle('forYou').value).toBe(false);
    expect(analytics.track).toHaveBeenCalledWith('Setting Changed', {
      page: 'discoverScreen',
      key: 'forYou',
      value: false,
    });
    expect(restoreButton().disabled).toBe(false);
  });

  it('hides Made by Boardsesh like any other shelf', () => {
    render(<DiscoverSettingsScreen />);
    expect(toggle('madeByBoardsesh').label).toBe(`${SECTION_KEY}.madeByBoardsesh`);
    act(() => toggle('madeByBoardsesh').onValueChange(false));
    expect(discoverSectionsStore.getLayout().visible.madeByBoardsesh).toBe(false);
    expect(analytics.track).toHaveBeenCalledWith('Setting Changed', {
      page: 'discoverScreen',
      key: 'madeByBoardsesh',
      value: false,
    });
  });

  it('adds Made by Boardsesh after For you in a layout saved before it existed', () => {
    act(() =>
      settingsFile.set('discoverSectionsV1', {
        version: 1,
        order: ['popular', 'saved', 'mine', 'forYou', 'following', 'new'],
        visible: { saved: true, mine: true, forYou: false, following: true, popular: true, new: true },
      }),
    );
    expect(discoverSectionsStore.getLayout().order).toEqual([
      'popular',
      'saved',
      'mine',
      'forYou',
      'madeByBoardsesh',
      'following',
      'new',
    ]);
    expect(discoverSectionsStore.getLayout().visible).toMatchObject({ forYou: false, madeByBoardsesh: true });
  });

  it('moves a shelf and Restore default puts everything back', () => {
    render(<DiscoverSettingsScreen />);
    const moveDown = toggle('saved').actions?.find((action) => action.key === 'moveDown');
    expect(toggle('saved').actions?.find((action) => action.key === 'moveUp')?.disabled).toBe(true);
    act(() => moveDown?.onPress());
    expect(discoverSectionsStore.getLayout().order.slice(0, 2)).toEqual(['mine', 'saved']);
    act(() => toggle('new').onValueChange(false));

    act(() => restoreButton().onPress());
    expect(discoverSectionsStore.getLayout().order[0]).toBe('saved');
    expect(discoverSectionsStore.getLayout().visible.new).toBe(true);
    expect(settings.values.get('discoverSectionsV1')).toBeNull();
  });
});
