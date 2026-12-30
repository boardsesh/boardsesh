import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingsChange } from '../../settings/hooks';
import type { ProfileSectionId } from '../profile-sections';

const settings = vi.hoisted(() => ({
  listeners: new Set<(change: SettingsChange) => void>(),
  values: new Map<string, unknown>(),
}));
vi.mock('../../settings/hooks', () => ({
  subscribeSettings: (listener: (change: SettingsChange) => void) => {
    settings.listeners.add(listener);
    return () => settings.listeners.delete(listener);
  },
  getSetting: (key: string) => settings.values.get(key) ?? null,
  setSetting: (key: string, value: unknown) => {
    settings.values.set(key, value);
    for (const listener of settings.listeners) {
      listener({ kind: 'setting', key: key as never });
    }
  },
}));

async function loadProfileSections() {
  vi.resetModules();
  return import('../profile-sections');
}

beforeEach(() => {
  settings.listeners.clear();
  settings.values.clear();
});

describe('Profile sections', () => {
  it('defaults to every drawable section, all shown, in the agreed order', async () => {
    const { PROFILE_SECTIONS, profileSectionsStore, visibleProfileSections, isDefaultProfileLayout } =
      await loadProfileSections();
    expect(PROFILE_SECTIONS.defaults.order).toEqual([
      'topSends',
      'grades',
      'climbingDays',
      'months',
      'sessions',
      'logbook',
      'points',
      'benchmarks',
      'playlists',
      'betaVideos',
    ]);
    const layout = profileSectionsStore.getLayout();
    expect(visibleProfileSections(layout)).toEqual(PROFILE_SECTIONS.defaults.order);
    expect(isDefaultProfileLayout(layout)).toBe(true);
    expect(settings.values.get('profileSectionsV1')).toBeUndefined();
  });

  it('lists no section the screen cannot draw', async () => {
    const { PROFILE_SECTION_IDS } = await loadProfileSections();
    for (const undrawn of ['importHint', 'projects', 'climbsSet', 'boards', 'angles']) {
      expect(PROFILE_SECTION_IDS as readonly string[]).not.toContain(undrawn);
    }
  });

  it('hides, reorders and restores, storing null again once back on the defaults', async () => {
    const { profileSectionsStore, visibleProfileSections } = await loadProfileSections();
    profileSectionsStore.setVisible('grades', false);
    profileSectionsStore.move('logbook', -1);
    expect(visibleProfileSections(profileSectionsStore.getLayout())).toEqual([
      'topSends',
      'climbingDays',
      'months',
      'logbook',
      'sessions',
      'points',
      'benchmarks',
      'playlists',
      'betaVideos',
    ]);
    expect(settings.values.get('profileSectionsV1')).toMatchObject({ version: 1 });

    profileSectionsStore.restoreDefaults();
    expect(visibleProfileSections(profileSectionsStore.getLayout())).toHaveLength(10);
    expect(settings.values.get('profileSectionsV1')).toBeNull();
  });

  it('ignores ids it does not know and puts missing ones at their default place', async () => {
    settings.values.set('profileSectionsV1', {
      version: 1,
      order: ['logbook', 'heatmap', 'grades', 'logbook'],
      visible: { logbook: true, grades: false, heatmap: true },
    });
    const { profileSectionsStore, visibleProfileSections } = await loadProfileSections();
    const layout = profileSectionsStore.getLayout();
    expect(layout.order as readonly string[]).not.toContain('heatmap');
    expect(layout.order.filter((sectionId) => sectionId === 'logbook')).toHaveLength(1);
    expect(layout.order).toHaveLength(10);
    expect(visibleProfileSections(layout)).not.toContain('grades');
    expect(visibleProfileSections(layout)).toContain('topSends');
  });

  it('puts Benchmarks under Logbook, shown, in a layout saved before it existed', async () => {
    settings.values.set('profileSectionsV1', {
      version: 1,
      order: ['topSends', 'logbook', 'grades', 'climbingDays', 'months', 'sessions', 'playlists', 'betaVideos'],
      visible: { topSends: true, months: false },
    });
    const { profileSectionsStore, visibleProfileSections } = await loadProfileSections();
    // It follows the section it follows by default, wherever the climber moved that one.
    expect(visibleProfileSections(profileSectionsStore.getLayout())).toEqual([
      'topSends',
      'logbook',
      'points',
      'benchmarks',
      'grades',
      'climbingDays',
      'sessions',
      'playlists',
      'betaVideos',
    ]);
  });

  it('puts Points under Logbook, shown, in a layout saved before it existed, keeping the rest in place', async () => {
    settings.values.set('profileSectionsV1', {
      version: 1,
      order: [
        'logbook',
        'topSends',
        'grades',
        'climbingDays',
        'months',
        'sessions',
        'betaVideos',
        'benchmarks',
        'playlists',
      ],
      visible: { logbook: true, grades: false, playlists: false },
    });
    const { profileSectionsStore, visibleProfileSections } = await loadProfileSections();
    const layout = profileSectionsStore.getLayout();
    expect(layout.order).toEqual([
      'logbook',
      'points',
      'topSends',
      'grades',
      'climbingDays',
      'months',
      'sessions',
      'betaVideos',
      'benchmarks',
      'playlists',
    ]);
    expect(layout.visible.points).toBe(true);
    expect(visibleProfileSections(layout)).not.toContain('grades');
    expect(visibleProfileSections(layout)).not.toContain('playlists');
    // Reading it changes nothing stored: the climber's record stays theirs until they edit.
    expect(settings.values.get('profileSectionsV1')).toMatchObject({ order: expect.not.arrayContaining(['points']) });
  });

  it('swaps a moved section with the nearest listed row, leaving an unlisted Points row in its slot', async () => {
    const { PROFILE_SECTIONS, withProfileSectionMoved } = await loadProfileSections();
    const defaults = PROFILE_SECTIONS.defaults;
    const pointsUnlisted = (sectionId: string) => sectionId !== 'points';
    const everyRowListed = () => true;
    expect(withProfileSectionMoved(defaults, 'benchmarks', -1, pointsUnlisted).order.slice(5, 8)).toEqual([
      'benchmarks',
      'points',
      'logbook',
    ]);
    expect(withProfileSectionMoved(defaults, 'logbook', 1, pointsUnlisted).order.slice(5, 8)).toEqual([
      'benchmarks',
      'points',
      'logbook',
    ]);
    expect(withProfileSectionMoved(defaults, 'logbook', 1, everyRowListed).order.slice(5, 8)).toEqual([
      'points',
      'logbook',
      'benchmarks',
    ]);
    // Nothing listed to swap with: the same layout back, so the sheet's arrow reports no move.
    expect(withProfileSectionMoved(defaults, 'topSends', -1, pointsUnlisted)).toBe(defaults);
    const pointsLast = { ...defaults, order: [...defaults.order.filter((id) => id !== 'points'), 'points' as const] };
    expect(withProfileSectionMoved(pointsLast, 'betaVideos', 1, pointsUnlisted)).toBe(pointsLast);
  });

  // A move and its undo leave the stored order as it was, so Restore defaults has nothing left to restore.
  it('puts the defaults back after a move up and back down past an unlisted Points row', async () => {
    const { PROFILE_SECTIONS, isDefaultProfileLayout, profileSectionsStore, withProfileSectionMoved } =
      await loadProfileSections();
    const pointsUnlisted = (sectionId: string) => sectionId !== 'points';
    for (const [sectionId, direction] of [
      ['benchmarks', -1],
      ['logbook', 1],
    ] as const) {
      const moved = withProfileSectionMoved(PROFILE_SECTIONS.defaults, sectionId, direction, pointsUnlisted);
      const undone = withProfileSectionMoved(moved, sectionId, direction === -1 ? 1 : -1, pointsUnlisted);
      expect(undone.order).toEqual(PROFILE_SECTIONS.defaults.order);
      profileSectionsStore.apply(moved);
      profileSectionsStore.apply(undone);
      expect(isDefaultProfileLayout(profileSectionsStore.getLayout())).toBe(true);
      expect(settings.values.get('profileSectionsV1')).toBeNull();
    }
  });

  it('leaves an unlisted Points row switched on through Hide all and Show all', async () => {
    const { describeProfileSectionsEdit, profileSectionsStore } = await loadProfileSections();
    const pointsUnlisted = (sectionId: string) => sectionId !== 'points';
    const before = profileSectionsStore.getLayout();
    profileSectionsStore.setAllVisible(false, pointsUnlisted);
    const hidden = profileSectionsStore.getLayout();
    expect(hidden.visible.points).toBe(true);
    expect(hidden.order.filter((sectionId) => !hidden.visible[sectionId])).toHaveLength(9);
    expect(describeProfileSectionsEdit(before, hidden, pointsUnlisted)).toEqual({ hiddenCount: 9, reordered: false });
    profileSectionsStore.setAllVisible(true, pointsUnlisted);
    expect(settings.values.get('profileSectionsV1')).toBeNull();
  });

  it('counts only listed rows as hidden', async () => {
    const { PROFILE_SECTIONS, describeProfileSectionsEdit } = await loadProfileSections();
    const before = PROFILE_SECTIONS.defaults;
    const pointsHidden = { order: before.order, visible: { ...before.visible, points: false, grades: false } };
    const pointsUnlisted = (sectionId: string) => sectionId !== 'points';
    expect(describeProfileSectionsEdit(before, pointsHidden, pointsUnlisted).hiddenCount).toBe(1);
    expect(describeProfileSectionsEdit(before, pointsHidden).hiddenCount).toBe(2);
  });

  it('describes an edit by hidden count and whether the order moved', async () => {
    const { PROFILE_SECTIONS, describeProfileSectionsEdit } = await loadProfileSections();
    const before = PROFILE_SECTIONS.defaults;
    expect(describeProfileSectionsEdit(before, before)).toEqual({ hiddenCount: 0, reordered: false });
    const hidden = { order: before.order, visible: { ...before.visible, grades: false, months: false } };
    expect(describeProfileSectionsEdit(before, hidden)).toEqual({ hiddenCount: 2, reordered: false });
    const order: ProfileSectionId[] = ['grades', 'topSends', ...before.order.slice(2)];
    const moved = { order, visible: before.visible };
    expect(describeProfileSectionsEdit(before, moved)).toEqual({ hiddenCount: 0, reordered: true });
  });
});
