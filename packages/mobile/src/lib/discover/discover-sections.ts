import { getSetting, setSetting } from '../../settings/hooks';
import { isSameSectionLayout, type SectionLayout, type SectionLayoutSpec } from '../section-layout';
import { createSectionLayoutStore, useSectionLayout, type SectionLayoutStorage } from '../section-layout-store';

// The sections the Discover hub shows, and in what order (#6726, #8387). Every
// section can be hidden, and a hidden one does no fetch work: the hub never
// starts its query.
//
// The hub reads like a music app's home (#8387, "Hub B"): your own playlists as
// a grid of quick tiles, one list Boardsesh picked for your board, more lists
// Boardsesh builds, then what other climbers made on the board ("Popular on
// Kilter Original"), the setters there, and the newest lists. The board's
// newest benchmarks have their own shelf after Boardsesh's other lists ("New
// Verified climbs" on Kilter, docs/data/new-benchmarks.md). "From climbers you
// follow" stays available but starts hidden: most climbers follow nobody who
// makes playlists, and an empty shelf is clutter. Nothing is locked last: the
// hub has no endless feed.

export const DISCOVER_SECTION_IDS = [
  'yourPlaylists',
  'pick',
  'moreFromBoardsesh',
  'newBenchmarks',
  'popular',
  'setters',
  'new',
  'following',
] as const;
export type DiscoverSectionId = (typeof DISCOVER_SECTION_IDS)[number];

export const DISCOVER_SECTIONS: SectionLayoutSpec<DiscoverSectionId> = {
  ids: DISCOVER_SECTION_IDS,
  defaults: {
    order: DISCOVER_SECTION_IDS,
    visible: {
      yourPlaylists: true,
      pick: true,
      moreFromBoardsesh: true,
      newBenchmarks: true,
      popular: true,
      setters: true,
      new: true,
      following: false,
    },
  },
};

/**
 * The shelves the first Discover layout had (#6726), and the sections that took
 * each one's place. Saved, My playlists and For you became the quick grid; Made
 * by Boardsesh became the pick and the shelf after it.
 */
const LEGACY_DISCOVER_SECTIONS: Readonly<Record<string, readonly DiscoverSectionId[]>> = {
  saved: ['yourPlaylists'],
  mine: ['yourPlaylists'],
  forYou: ['yourPlaylists'],
  madeByBoardsesh: ['pick', 'moreFromBoardsesh'],
};

type StoredRecord = { order?: unknown; visible?: unknown };

/**
 * Rewrites a stored layout that still names the first layout's shelves into
 * today's sections, so a climber's order and switches carry over. A new section
 * takes the slot of the first old shelf it replaces, and shows when any of the
 * shelves it replaces showed. Ids neither layout knows pass through untouched,
 * so a later release's section keeps its place. Anything else is returned as it
 * was: the store sanitises it.
 */
export function migrateDiscoverSectionRecord(stored: unknown): unknown {
  if (typeof stored !== 'object' || stored === null) {
    return stored;
  }
  const record = stored as StoredRecord;
  if (!Array.isArray(record.order)) {
    return stored;
  }
  const order: unknown[] = record.order;
  if (!order.some((sectionId) => typeof sectionId === 'string' && sectionId in LEGACY_DISCOVER_SECTIONS)) {
    return stored;
  }
  const storedVisible =
    typeof record.visible === 'object' && record.visible !== null ? (record.visible as Record<string, unknown>) : {};

  const nextOrder: string[] = [];
  const nextVisible: Record<string, boolean> = {};
  for (const sectionId of order) {
    if (typeof sectionId !== 'string') {
      continue;
    }
    const replacements = LEGACY_DISCOVER_SECTIONS[sectionId];
    if (!replacements) {
      if (!nextOrder.includes(sectionId)) {
        nextOrder.push(sectionId);
      }
      const shown = storedVisible[sectionId];
      // The first layout stored every switch, so a "following: true" there is
      // its old default, not a choice: the shelf now starts hidden. A "false" was
      // the climber's own and stays.
      if (sectionId === 'following' && shown === true) {
        continue;
      }
      if (typeof shown === 'boolean') {
        nextVisible[sectionId] = shown;
      }
      continue;
    }
    const shown = storedVisible[sectionId] !== false;
    for (const replacement of replacements) {
      if (!nextOrder.includes(replacement)) {
        nextOrder.push(replacement);
      }
      nextVisible[replacement] = (nextVisible[replacement] ?? false) || shown;
    }
  }
  return { ...record, order: nextOrder, visible: nextVisible };
}

export function isDefaultDiscoverLayout(layout: SectionLayout<DiscoverSectionId>): boolean {
  return isSameSectionLayout(layout, DISCOVER_SECTIONS.defaults);
}

/** The settings store's `discoverSectionsV1`, with the first layout's shelves rewritten on read. */
const discoverSectionsStorage: SectionLayoutStorage = {
  read: () => migrateDiscoverSectionRecord(getSetting('discoverSectionsV1')),
  write: (record) => setSetting('discoverSectionsV1', record),
};

export const discoverSectionsStore = createSectionLayoutStore({ spec: DISCOVER_SECTIONS, ...discoverSectionsStorage });

export function useDiscoverSectionLayout(): SectionLayout<DiscoverSectionId> {
  return useSectionLayout(discoverSectionsStore);
}
