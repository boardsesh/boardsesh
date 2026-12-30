import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingsChange } from '../../settings/hooks';
import { canMoveSection, sanitiseSectionLayout, withSectionMoved } from '../section-layout';

const settings = vi.hoisted(() => ({
  listeners: new Set<(change: SettingsChange) => void>(),
  values: new Map<string, unknown>(),
}));
vi.mock('../../settings/hooks', () => ({
  subscribeSettings: (listener: (change: SettingsChange) => void) => {
    settings.listeners.add(listener);
    return () => settings.listeners.delete(listener);
  },
  hasSetting: (key: string) => settings.values.has(key),
  getSetting: (key: string) => settings.values.get(key) ?? null,
  setSetting: (key: string, value: unknown) => {
    settings.values.set(key, value);
    for (const listener of settings.listeners) {
      listener({ kind: 'setting', key: key as never });
    }
  },
}));

/** A launch: the modules read the settings file anew. */
async function loadHomeSections() {
  vi.resetModules();
  settings.listeners.clear();
  return import('../home-sections');
}
async function shownAtLaunch() {
  const { homeSectionsStore, visibleTopHomeSections } = await loadHomeSections();
  return visibleTopHomeSections(homeSectionsStore.getLayout());
}

const NEW_ORDER = [
  'rings',
  'jumpBackIn',
  'projectBeta',
  'beta',
  'week',
  'boardWeek',
  'gym',
  'projects',
  'climbLater',
  'newBenchmarks',
  'playlists',
  'session',
  'feed',
];
const V1_ORDER = [
  'week',
  'session',
  'climbingNow',
  'projects',
  'climbLater',
  'newBenchmarks',
  'playlists',
  'board',
  'beta',
  'feed',
];
/** What V1 wrote for a climber who used Customize Home: every switch, Fresh beta's only once used. */
function storedV1(changes: Record<string, boolean>, order = V1_ORDER) {
  const { beta: _beta, ...switches } = Object.fromEntries(V1_ORDER.map((sectionId) => [sectionId, true]));
  return { version: 1, order, visible: { ...switches, board: false, ...changes } };
}
const everythingOff = Object.fromEntries(V1_ORDER.map((sectionId) => [sectionId, false]));

beforeEach(() => {
  settings.values.clear();
});

describe('Home sections', () => {
  it('has the Home v3 order, with Session and Fresh beta hidden', async () => {
    const { HOME_SECTIONS, homeSectionsStore } = await loadHomeSections();
    expect(homeSectionsStore.getLayout()).toEqual(HOME_SECTIONS.defaults);
    expect(HOME_SECTIONS.defaults.order).toEqual(NEW_ORDER);
    expect(HOME_SECTIONS.ids.filter((sectionId) => !HOME_SECTIONS.defaults.visible[sectionId])).toEqual([
      'beta',
      'session',
    ]);
  });

  it('keeps the feed last: it never moves, and nothing moves below it', async () => {
    const { HOME_SECTIONS } = await loadHomeSections();
    const layout = HOME_SECTIONS.defaults;
    expect(canMoveSection(HOME_SECTIONS, layout, 'feed', -1)).toBe(false);
    expect(canMoveSection(HOME_SECTIONS, layout, 'session', 1)).toBe(false);
    expect(sanitiseSectionLayout(HOME_SECTIONS, { order: ['feed', 'week'], visible: {} }).order.at(-1)).toBe('feed');
  });

  it('keeps Jump back in shown and in the first two places: only the crew row goes above it', async () => {
    const { HOME_SECTIONS, homeSectionsStore } = await loadHomeSections();
    homeSectionsStore.setVisible('jumpBackIn', false);
    homeSectionsStore.move('jumpBackIn', 1);
    homeSectionsStore.move('projectBeta', -1);
    expect(homeSectionsStore.getLayout()).toBe(homeSectionsStore.getDefaults());
    homeSectionsStore.move('jumpBackIn', -1);
    expect(homeSectionsStore.getLayout().order.slice(0, 3)).toEqual(['jumpBackIn', 'rings', 'projectBeta']);
    expect(sanitiseSectionLayout(HOME_SECTIONS, { order: ['week', 'jumpBackIn', 'rings'] }).order.slice(0, 2)).toEqual([
      'jumpBackIn',
      'week',
    ]);
  });

  it('Focused is Jump back in, new beta for your projects, your week and the feed, in the climber’s order', async () => {
    const { HOME_SECTIONS, focusedHomeLayout, homeLayoutPreset, homeSectionsStore, visibleTopHomeSections } =
      await loadHomeSections();
    const reordered = withSectionMoved(HOME_SECTIONS, HOME_SECTIONS.defaults, 'playlists', -1);
    homeSectionsStore.apply(focusedHomeLayout(reordered));
    const focused = homeSectionsStore.getLayout();
    expect(focused.order).toEqual(reordered.order);
    expect(visibleTopHomeSections(focused)).toEqual(['jumpBackIn', 'projectBeta', 'week']);
    expect(focused.visible.feed).toBe(true);
    expect(homeLayoutPreset(focused)).toBe('focused');
    const nextLaunch = await loadHomeSections();
    expect(nextLaunch.homeLayoutPreset(nextLaunch.homeSectionsStore.getLayout())).toBe('focused');
  });

  it('stores edits under homeSectionsV2, and Restore defaults stores nothing', async () => {
    const { homeSectionsStore, isDefaultHomeLayout } = await loadHomeSections();
    homeSectionsStore.setVisible('week', false);
    expect(settings.values.get('homeSectionsV2')).toMatchObject({
      version: 1,
      order: NEW_ORDER,
      visible: { week: false },
    });
    homeSectionsStore.restoreDefaults();
    expect(settings.values.get('homeSectionsV2')).toBeNull();
    expect(isDefaultHomeLayout(homeSectionsStore.getLayout())).toBe(true);
    expect(settings.values.has('homeSectionsV1')).toBe(false);
  });

  it('leaves sections nobody could switch yet out of the record, so an emptied Home stays empty when they land', async () => {
    const { HOME_SECTIONS, HOME_SECTIONS_NOT_BUILT, homeSectionsStore } = await loadHomeSections();
    for (const sectionId of HOME_SECTIONS.ids) {
      if (!HOME_SECTIONS_NOT_BUILT.has(sectionId)) {
        homeSectionsStore.setVisible(sectionId, false);
      }
    }
    expect(homeSectionsStore.isEmptied()).toBe(true);
    const stored = settings.values.get('homeSectionsV2') as { visible: Record<string, boolean> };
    expect(Object.keys(stored.visible)).not.toContain('boardWeek');
    // The release that draws them: the same record, over a spec where nothing is unbuilt.
    expect(sanitiseSectionLayout(HOME_SECTIONS, stored).visible.boardWeek).toBe(false);
    expect(sanitiseSectionLayout(HOME_SECTIONS, stored).visible.gym).toBe(false);
    expect(await shownAtLaunch()).toEqual(['jumpBackIn']);
  });
});

describe('Home sections carried over from homeSectionsV1', () => {
  it('follows the defaults for a climber who never customised Home', async () => {
    settings.values.set('homeSectionsV1', null);
    const { HOME_SECTIONS, homeSectionsStore } = await loadHomeSections();
    expect(homeSectionsStore.getLayout()).toEqual(HOME_SECTIONS.defaults);
    expect(settings.values.get('homeSectionsV2')).toBeNull();
  });

  it('keeps what was switched off, stores it before the first frame, and leaves V1 alone', async () => {
    const before = storedV1({ playlists: false, projects: false, feed: false });
    settings.values.set('homeSectionsV1', before);
    const { homeSectionsStore } = await loadHomeSections();
    const { order, visible } = homeSectionsStore.getLayout();
    expect(order).toEqual(NEW_ORDER);
    expect(visible).toMatchObject({
      playlists: false,
      projects: false,
      feed: false,
      week: true,
      rings: true,
      gym: true,
    });
    expect(settings.values.get('homeSectionsV2')).toMatchObject({ visible: { playlists: false, projects: false } });
    homeSectionsStore.setVisible('week', false);
    expect(settings.values.get('homeSectionsV1')).toBe(before);
  });

  it('gives a climber who only moved sections the new order', async () => {
    settings.values.set('homeSectionsV1', storedV1({}, [...V1_ORDER].reverse()));
    const { homeSectionsStore, isDefaultHomeLayout } = await loadHomeSections();
    expect(isDefaultHomeLayout(homeSectionsStore.getLayout())).toBe(true);
    expect(settings.values.get('homeSectionsV2')).toBeNull();
  });

  it('gives a climber who moved sections and hid one the new order without that one', async () => {
    settings.values.set('homeSectionsV1', storedV1({ newBenchmarks: false }, [...V1_ORDER].reverse()));
    const { homeSectionsStore } = await loadHomeSections();
    expect(homeSectionsStore.getLayout().order).toEqual(NEW_ORDER);
    expect(homeSectionsStore.getLayout().visible.newBenchmarks).toBe(false);
  });

  it('hides the crew row for a climber who hid Climbing now', async () => {
    settings.values.set('homeSectionsV1', storedV1({ climbingNow: false }));
    expect(await shownAtLaunch()).not.toContain('rings');
  });

  it('turns no section on for a climber who had everything off', async () => {
    settings.values.set('homeSectionsV1', { version: 1, order: V1_ORDER, visible: everythingOff });
    expect(await shownAtLaunch()).toEqual(['jumpBackIn']);
  });

  it('also when the record was from before Climb later and New benchmarks, and Fresh beta was never used', async () => {
    const { climbLater: _later, newBenchmarks: _benchmarks, beta: _beta, ...older } = everythingOff;
    settings.values.set('homeSectionsV1', { version: 1, order: Object.keys(older), visible: older });
    expect(await shownAtLaunch()).toEqual(['jumpBackIn']);
  });

  it.each(['session', 'board', 'feed'])('does not take a Home with only %s on for an emptied one', async (keptId) => {
    const { beta: _beta, ...off } = everythingOff;
    settings.values.set('homeSectionsV1', { version: 1, order: V1_ORDER, visible: { ...off, [keptId]: true } });
    const withNewSections = ['jumpBackIn', 'projectBeta', 'beta', 'boardWeek', 'gym'];
    // The launch that carries it over, the one after, and the one after a move.
    for (const launch of [1, 2, 3]) {
      const { homeSectionsStore, showFreshBetaByDefault, visibleTopHomeSections } = await loadHomeSections();
      showFreshBetaByDefault(true);
      expect([launch, homeSectionsStore.isEmptied()]).toEqual([launch, false]);
      expect(visibleTopHomeSections(homeSectionsStore.getLayout())).toEqual(withNewSections);
      if (launch === 2) {
        homeSectionsStore.move('playlists', -1);
      }
    }
  });

  it.each([true, false])('keeps Fresh beta %s for whoever used its switch', async (isOn) => {
    settings.values.set('homeSectionsV1', storedV1({ beta: isOn }));
    const { homeSectionsStore, showFreshBetaByDefault } = await loadHomeSections();
    showFreshBetaByDefault(!isOn);
    expect([homeSectionsStore.getLayout().visible.beta, homeSectionsStore.isChosen('beta')]).toEqual([isOn, true]);
  });

  it('happens once: Restore defaults is not undone by the next launch', async () => {
    settings.values.set('homeSectionsV1', storedV1({ week: false }));
    const { homeSectionsStore } = await loadHomeSections();
    homeSectionsStore.restoreDefaults();
    expect(await shownAtLaunch()).toContain('week');
  });
});
