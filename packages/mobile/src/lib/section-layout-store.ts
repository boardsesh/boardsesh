import { useSyncExternalStore } from 'react';
import { getSetting, setSetting, subscribeSettings } from '../settings/hooks';
import type { AppSettings, SettingsKey } from '../settings/types';
import {
  hasOptionalSectionOn,
  isPinnedSection,
  isSameSectionLayout,
  sanitiseSectionLayout,
  sanitiseSectionOrder,
  unknownSectionVisibility,
  withAllSectionsVisible,
  withSectionMoved,
  withSectionVisible,
  withUnknownSectionsKept,
  type SectionLayout,
  type SectionLayoutRecord,
  type SectionLayoutSpec,
  type SectionMoveDirection,
} from './section-layout';

// A section layout kept in the SYNCHRONOUS settings store (MMKV), so the answer
// is known before the first frame: no loading state, and no hidden section
// mounting (and starting its queries) while storage answers.
//
// Each store is the only reader and writer of its key. It keeps its own
// snapshot and listeners instead of going through `useSetting`, whose cache
// hands an object-valued key a new identity on every unrelated setting write.
// Here the layout only changes identity when it changes. It still looks at
// storage on every settings change, so a record the first read missed, or a
// reset of every setting, reaches it.
//
// A layout equal to the defaults is stored as `null`, so a climber who never
// customised (or restored the defaults) follows a later release's defaults.
// Ids a later release stored are written back where they were, with their
// switches, so an OTA rollback and one edit do not lose them; while any remain
// the record is kept even when the rest matches the defaults.
//
// A section in `changingDefaults` has a default switch that can change while the
// app runs (`setDefaultVisible`). A climber who never touched that switch follows
// it, also when they changed something else: their record then has no switch for
// it. Once they did, the record says so and is kept, even when it matches the
// defaults of that moment.
//
// A section in `notBuilt` has a place in the order and no row a climber could
// have switched, so a record has no switch for it unless a preset hid it. It
// takes its default when the release that draws it lands.
//
// With the spec's `newSectionsStayOffWhenEmptied`, both kinds stay off for a
// climber who switched everything else off, and one of `changingDefaults` that
// is still on then is what they kept: it counts as chosen. A record can say
// `emptied: false` over switches that are all off (Home's move from V1 writes
// it). That holds until the climber uses a switch here.

export type SectionLayoutStorage = {
  /** The stored record, read synchronously. */
  read: () => unknown;
  write: (record: SectionLayoutRecord | null) => void;
};

/** The settings keys that hold exactly a `SectionLayoutRecord | null`. */
export type SectionLayoutSettingsKey = {
  [Key in SettingsKey]: [AppSettings[Key]] extends [SectionLayoutRecord | null]
    ? [SectionLayoutRecord | null] extends [AppSettings[Key]]
      ? Key
      : never
    : never;
}[SettingsKey];

/** Storage for `createSectionLayoutStore` over one key of the synchronous settings store. */
export function settingsLayoutStorage(key: SectionLayoutSettingsKey): SectionLayoutStorage {
  return {
    read: () => getSetting(key),
    write: (record) => setSetting(key, record),
  };
}

export type SectionLayoutStore<Id extends string> = {
  getLayout: () => SectionLayout<Id>;
  subscribe: (listener: () => void) => () => void;
  setVisible: (sectionId: Id, visible: boolean) => void;
  /** Show all (`true`) or Hide all (`false`), leaving alone any section `isIncluded` turns down. */
  setAllVisible: (visible: boolean, isIncluded?: (sectionId: Id) => boolean) => void;
  move: (sectionId: Id, direction: SectionMoveDirection) => void;
  /** Puts the sections in this order and leaves every switch alone, such as a move over rows the page leaves out. */
  setOrder: (order: readonly Id[]) => void;
  /** Takes a whole layout at once, such as a preset. */
  apply: (layout: SectionLayout<Id>) => void;
  restoreDefaults: () => void;
  /** What Restore defaults gives now. */
  getDefaults: () => SectionLayout<Id>;
  /** Only for one of `changingDefaults`. Never stored, so it lasts as long as the app runs. */
  setDefaultVisible: (sectionId: Id, visible: boolean) => void;
  /** Whether the climber set the switch of one of `changingDefaults` themselves. */
  isChosen: (sectionId: Id) => boolean;
  /** Whether the climber switched everything off. Always false without the spec's `newSectionsStayOffWhenEmptied`. */
  isEmptied: () => boolean;
};

/**
 * One store per settings key, created at module scope:
 *
 * ```ts
 * export const homeSectionsStore = createSectionLayoutStore({
 *   spec: HOME_SECTIONS,
 *   ...settingsLayoutStorage('homeSectionsV1'),
 * });
 * ```
 */
export function createSectionLayoutStore<Id extends string>({
  spec,
  changingDefaults = [],
  notBuilt = [],
  read,
  write,
}: {
  spec: SectionLayoutSpec<Id>;
  changingDefaults?: readonly Id[];
  notBuilt?: readonly Id[];
} & SectionLayoutStorage): SectionLayoutStore<Id> {
  const listeners = new Set<() => void>();
  /** The sections a record only has a switch for once the climber chose it. */
  const undecided: readonly Id[] = [...changingDefaults, ...notBuilt];
  // Cleaned once, so a spec with a stray or missing id cannot leak into a layout.
  let defaults = sanitiseSectionLayout(spec, spec.defaults);

  type StoredRecord = { order?: unknown; visible?: unknown; emptied?: unknown };
  function readStored(): { record: StoredRecord | null; serialized: string | null } {
    let stored: unknown = null;
    try {
      stored = read();
    } catch {
      // An unreadable store reads as no record; the defaults stay usable.
    }
    if (typeof stored !== 'object' || stored === null || !('version' in stored) || stored.version !== 1) {
      return { record: null, serialized: null };
    }
    return { record: stored as StoredRecord, serialized: JSON.stringify(stored) };
  }
  function layoutOf(record: StoredRecord | null): SectionLayout<Id> {
    return record === null ? defaults : sanitiseSectionLayout({ ...spec, defaults }, record);
  }
  function choicesIn(record: StoredRecord | null): ReadonlySet<Id> {
    const visible = record?.visible;
    const switches = typeof visible === 'object' && visible !== null ? (visible as Record<string, unknown>) : {};
    return new Set(undecided.filter((sectionId) => typeof switches[sectionId] === 'boolean'));
  }

  const initial = readStored();
  let layout = layoutOf(initial.record);
  let chosen = choicesIn(initial.record);
  /** The record says the climber kept something, though no switch in it is on. */
  let keptSomething = initial.record?.emptied === false;
  // What storage held when this store last looked, kept apart from `layout`: a
  // write that did not stick leaves memory ahead of storage, and that is fine.
  let seenSerialized = initial.serialized;
  let seenRecord = initial.record;

  /** Whether no switch of the climber's own is on, where that keeps new sections off. */
  function isEmptied(next: SectionLayout<Id>): boolean {
    return (
      spec.newSectionsStayOffWhenEmptied === true &&
      !keptSomething &&
      !Object.values(unknownSectionVisibility(spec, seenRecord?.visible)).includes(true) &&
      !hasOptionalSectionOn(spec, next.visible, (sectionId) => !undecided.includes(sectionId) || chosen.has(sectionId))
    );
  }

  /** The switches nobody chose follow their default, or stay off where the climber switched everything off. */
  function withUndecidedSettled(next: SectionLayout<Id>): SectionLayout<Id> {
    const followsDefault = !isEmptied(next);
    return undecided
      .filter((sectionId) => !chosen.has(sectionId))
      .reduce(
        (settled, sectionId) => withSectionVisible(settled, sectionId, followsDefault && defaults.visible[sectionId]),
        next,
      );
  }

  function adopt(next: SectionLayout<Id>): void {
    if (isSameSectionLayout(next, layout)) {
      return;
    }
    layout = next;
    for (const listener of listeners) {
      listener();
    }
  }

  /**
   * Takes what changed in storage since the last look, such as a record the
   * first read missed. An unchanged storage leaves memory as it is, also when
   * memory is ahead because a write was lost. A reset of every setting is the
   * climber's choice, so it always wins.
   */
  function syncWithStorage(reset = false): void {
    const { record, serialized } = readStored();
    if (!reset && serialized === seenSerialized) {
      return;
    }
    seenSerialized = serialized;
    seenRecord = record;
    chosen = choicesIn(record);
    keptSomething = record?.emptied === false;
    adopt(layoutOf(record));
  }

  function recordFor(next: SectionLayout<Id>): SectionLayoutRecord | null {
    const order = withUnknownSectionsKept(spec, next.order, seenRecord?.order);
    const unknownVisible = unknownSectionVisibility(spec, seenRecord?.visible);
    const keepsUnknown = order.length > next.order.length || Object.keys(unknownVisible).length > 0;
    if (!keepsUnknown && chosen.size === 0 && isSameSectionLayout(next, defaults)) {
      return null;
    }
    const visible: Record<string, boolean> = { ...unknownVisible, ...next.visible };
    for (const sectionId of undecided) {
      if (!chosen.has(sectionId)) {
        delete visible[sectionId];
      }
    }
    return { version: 1, order, visible, ...(keptSomething ? { emptied: false } : null) };
  }

  /** `choose` gives the `undecided` sections whose switch is the climber's own after this change. */
  function mutate(
    change: (current: SectionLayout<Id>) => SectionLayout<Id>,
    choose: (before: ReadonlySet<Id>) => Iterable<Id> = (before) => before,
  ): void {
    syncWithStorage();
    const next = change(layout);
    if (isSameSectionLayout(next, layout)) {
      return;
    }
    chosen = new Set(
      [...choose(chosen)].filter((sectionId) => !(notBuilt.includes(sectionId) && next.visible[sectionId])),
    );
    if (spec.ids.some((sectionId) => next.visible[sectionId] !== layout.visible[sectionId])) {
      keptSomething = false;
    }
    if (isEmptied(next)) {
      chosen = new Set([...chosen, ...changingDefaults.filter((sectionId) => next.visible[sectionId])]);
    }
    adopt(withUndecidedSettled(next));
    try {
      // The settings store signals this write synchronously, and the
      // subscription below records what stuck. A write that did not stick (or
      // came without a signal) is caught by the look at the start of the next
      // change.
      write(recordFor(layout));
    } catch {
      // The settings store throws when its file cannot be written. The choice
      // stands in memory for this launch.
    }
  }

  // Our own writes come back here too; `adopt` compares by value, so they are no-ops.
  subscribeSettings((change) => syncWithStorage(change.kind === 'reset'));

  return {
    getLayout: () => layout,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setVisible: (sectionId, visible) =>
      mutate(
        (current) => withSectionVisible(current, sectionId, visible || isPinnedSection(spec, sectionId)),
        (before) => (undecided.includes(sectionId) ? [...before, sectionId] : before),
      ),
    setAllVisible: (visible, isIncluded = () => true) =>
      mutate(
        (current) =>
          withAllSectionsVisible(
            current,
            visible,
            (sectionId) => isIncluded(sectionId) && !isPinnedSection(spec, sectionId),
          ),
        (before) => [...before, ...undecided.filter(isIncluded)],
      ),
    move: (sectionId, direction) => mutate((current) => withSectionMoved(spec, current, sectionId, direction)),
    setOrder: (order) => mutate((current) => ({ ...current, order: sanitiseSectionOrder(spec, order) })),
    apply: (preset) =>
      mutate(
        () => sanitiseSectionLayout(spec, preset),
        () => undecided,
      ),
    restoreDefaults: () =>
      mutate(
        () => defaults,
        () => [],
      ),
    getDefaults: () => defaults,
    setDefaultVisible: (sectionId, visible) => {
      defaults = withSectionVisible(defaults, sectionId, visible);
      if (!chosen.has(sectionId)) {
        adopt(withUndecidedSettled(layout));
      }
    },
    isChosen: (sectionId) => chosen.has(sectionId),
    isEmptied: () => isEmptied(layout),
  };
}

export function useSectionLayout<Id extends string>(store: SectionLayoutStore<Id>): SectionLayout<Id> {
  return useSyncExternalStore(store.subscribe, store.getLayout, store.getLayout);
}
