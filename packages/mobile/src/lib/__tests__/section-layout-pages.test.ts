import { beforeEach, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ values: new Map<string, unknown>() }));
vi.mock('../../settings/hooks', () => ({
  subscribeSettings: () => () => {},
  hasSetting: (key: string) => settings.values.has(key),
  getSetting: (key: string) => settings.values.get(key) ?? null,
  setSetting: (key: string, value: unknown) => settings.values.set(key, value),
}));

// Only Home keeps new sections off for a climber who switched everything off
// (#9252). These pages start one on its default, whatever else is off.

/** Every section a page had before `newId`, switched off. */
function storedWithout(newId: string, ids: readonly string[]) {
  const before = ids.filter((sectionId) => sectionId !== newId);
  return { version: 1, order: before, visible: Object.fromEntries(before.map((sectionId) => [sectionId, false])) };
}

beforeEach(() => {
  vi.resetModules();
  settings.values.clear();
});

it('shows Points on a Profile stored before it, with everything off', async () => {
  const { PROFILE_SECTION_IDS } = await import('../profile-sections');
  settings.values.set('profileSectionsV1', storedWithout('points', PROFILE_SECTION_IDS));
  vi.resetModules();
  const { profileSectionsStore, visibleProfileSections } = await import('../profile-sections');
  expect(visibleProfileSections(profileSectionsStore.getLayout())).toEqual(['points']);
});

it('shows the bookmark beside a video stored before it, with everything off', async () => {
  settings.values.set(
    'videoRailButtonsV1',
    storedWithout('climbLater', ['like', 'comments', 'compare', 'climbLater', 'climb']),
  );
  const { videoRailStore } = await import('../video-rail');
  expect(videoRailStore.getLayout().visible).toEqual({
    like: false,
    comments: false,
    compare: false,
    climbLater: true,
    climb: false,
  });
});

it('shows New benchmarks on a Discover stored before it, with everything off', async () => {
  const { DISCOVER_SECTION_IDS } = await import('../discover/discover-sections');
  settings.values.set('discoverSectionsV1', storedWithout('newBenchmarks', DISCOVER_SECTION_IDS));
  vi.resetModules();
  const { discoverSectionsStore } = await import('../discover/discover-sections');
  const { visible } = discoverSectionsStore.getLayout();
  expect(DISCOVER_SECTION_IDS.filter((sectionId) => visible[sectionId])).toEqual(['newBenchmarks']);
});

it('shows New benchmarks on the first Discover layout with only its old default on', async () => {
  const order = ['saved', 'mine', 'forYou', 'madeByBoardsesh', 'popular', 'setters', 'new', 'following'];
  const visible = Object.fromEntries(order.map((sectionId) => [sectionId, sectionId === 'following']));
  settings.values.set('discoverSectionsV1', { version: 1, order, visible });
  const { DISCOVER_SECTION_IDS, discoverSectionsStore } = await import('../discover/discover-sections');
  const layout = discoverSectionsStore.getLayout();
  expect(DISCOVER_SECTION_IDS.filter((sectionId) => layout.visible[sectionId])).toEqual(['newBenchmarks']);
});
