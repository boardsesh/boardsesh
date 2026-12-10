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
    for (const listener of settings.listeners) {
      listener({ kind: 'setting', key: key as never });
    }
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
  if (row?.kind !== 'toggle') {
    throw new Error(`no toggle row ${key}`);
  }
  return row;
}
function restoreButton(): MoreButtonRow {
  const row = rows().find((candidate) => candidate.key === 'restoreDefaults');
  if (row?.kind !== 'button') {
    throw new Error('no Restore default');
  }
  return row;
}

beforeEach(() => {
  captured.model = null;
  analytics.track.mockClear();
  act(() => discoverSectionsStore.restoreDefaults());
});
afterEach(cleanup);

describe('Settings › Discover', () => {
  it('lists every section in the hub order, From climbers you follow off, Restore default off', () => {
    render(<DiscoverSettingsScreen />);
    expect(
      rows()
        .filter((row) => row.kind === 'toggle')
        .map((row) => row.key),
    ).toEqual([
      'yourPlaylists',
      'pick',
      'moreFromBoardsesh',
      'newBenchmarks',
      'popular',
      'setters',
      'new',
      'following',
    ]);
    expect(toggle('pick').label).toBe(`${SECTION_KEY}.pick`);
    expect(toggle('newBenchmarks').label).toBe(`${SECTION_KEY}.newBenchmarks`);
    expect(
      rows()
        .filter((row): row is MoreToggleRow => row.kind === 'toggle')
        .filter((row) => !row.value)
        .map((row) => row.key),
    ).toEqual(['following']);
    expect(restoreButton().disabled).toBe(true);
  });

  it('hides a section (#6726) and reports each change', () => {
    render(<DiscoverSettingsScreen />);
    act(() => toggle('pick').onValueChange(false));
    act(() => toggle('setters').onValueChange(false));
    expect(discoverSectionsStore.getLayout().visible).toMatchObject({ pick: false, setters: false, new: true });
    expect(toggle('pick').value).toBe(false);
    expect(analytics.track).toHaveBeenCalledWith('Setting Changed', {
      page: 'discoverScreen',
      key: 'setters',
      value: false,
    });
    expect(restoreButton().disabled).toBe(false);
  });

  it('carries a layout saved with the first shelves over to the new sections', () => {
    act(() =>
      settingsFile.set('discoverSectionsV1', {
        version: 1,
        order: ['popular', 'saved', 'mine', 'forYou', 'madeByBoardsesh', 'following', 'new'],
        visible: {
          saved: false,
          mine: true,
          forYou: false,
          madeByBoardsesh: false,
          following: true,
          popular: true,
          new: false,
        },
      }),
    );
    // Popular stays first; the grid takes Saved's slot and shows because My
    // playlists did; Made by Boardsesh's switch moves to the pick and the shelf
    // after it; New benchmarks arrives after More from Boardsesh and Setters
    // after Popular, where the defaults put them. The
    // first layout's "following: true" was only its default, so the shelf now
    // starts hidden like everyone else's.
    expect(discoverSectionsStore.getLayout().order).toEqual([
      'popular',
      'setters',
      'yourPlaylists',
      'pick',
      'moreFromBoardsesh',
      'newBenchmarks',
      'following',
      'new',
    ]);
    expect(discoverSectionsStore.getLayout().visible).toEqual({
      yourPlaylists: true,
      pick: false,
      moreFromBoardsesh: false,
      newBenchmarks: true,
      popular: true,
      setters: true,
      new: false,
      following: false,
    });
  });

  it('writes the new sections back on the next change, and Restore default clears it', () => {
    act(() =>
      settingsFile.set('discoverSectionsV1', {
        version: 1,
        order: ['saved', 'mine', 'forYou', 'madeByBoardsesh', 'following', 'popular', 'new'],
        visible: {
          saved: true,
          mine: true,
          forYou: true,
          madeByBoardsesh: true,
          following: true,
          popular: true,
          new: true,
        },
      }),
    );
    render(<DiscoverSettingsScreen />);
    act(() => toggle('new').onValueChange(false));
    const stored = settings.values.get('discoverSectionsV1') as { order: string[] };
    expect(stored.order).not.toContain('saved');
    expect(stored.order).toContain('yourPlaylists');

    act(() => restoreButton().onPress());
    expect(settings.values.get('discoverSectionsV1')).toBeNull();
    expect(discoverSectionsStore.getLayout().visible.following).toBe(false);
  });

  it('moves a section and Restore default puts everything back', () => {
    render(<DiscoverSettingsScreen />);
    const moveDown = toggle('yourPlaylists').actions?.find((action) => action.key === 'moveDown');
    expect(toggle('yourPlaylists').actions?.find((action) => action.key === 'moveUp')?.disabled).toBe(true);
    act(() => moveDown?.onPress());
    expect(discoverSectionsStore.getLayout().order.slice(0, 2)).toEqual(['pick', 'yourPlaylists']);
    act(() => toggle('new').onValueChange(false));

    act(() => restoreButton().onPress());
    expect(discoverSectionsStore.getLayout().order[0]).toBe('yourPlaylists');
    expect(discoverSectionsStore.getLayout().visible.new).toBe(true);
    expect(settings.values.get('discoverSectionsV1')).toBeNull();
  });
});
