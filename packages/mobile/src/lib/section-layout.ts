// Sections a climber can show, hide and put in order: what sits below the climb
// in the player today, Home and the player buttons next. Pure and synchronous;
// storage stays with each caller (the play drawer's own AsyncStorage record, or
// `createSectionLayoutStore` over the settings store).
//
// Visibility and order are kept apart. Hiding a section keeps its slot, so
// showing it again puts it back where the climber left it.

export type SectionLayout<Id extends string> = {
  /** Every known section exactly once, hidden ones included. */
  readonly order: readonly Id[];
  readonly visible: Readonly<Record<Id, boolean>>;
};

export type SectionLayoutSpec<Id extends string> = {
  /** Every section this build knows. `defaults.order` lists each of them once. */
  readonly ids: readonly Id[];
  readonly defaults: SectionLayout<Id>;
  /** Always last, such as Home's endless feed: it never moves, and nothing moves below it. */
  readonly lockedLast?: Id;
  /** Always shown, and ahead of every section but those in `mayPrecedePinned`. */
  readonly pinned?: readonly Id[];
  /** The only sections a climber can put above a pinned one. */
  readonly mayPrecedePinned?: readonly Id[];
  /**
   * A section a stored record has never heard of starts off, whatever its default, for a climber who switched
   * everything off (#9252). Home only: everywhere else a new section starts on its default.
   */
  readonly newSectionsStayOffWhenEmptied?: boolean;
};

/** -1 moves a section one place up the list, 1 one place down. */
export type SectionMoveDirection = -1 | 1;

/** What `createSectionLayoutStore` keeps in the settings store. `null` there means the defaults. */
export type SectionLayoutRecord = {
  readonly version: 1;
  readonly order: readonly string[];
  readonly visible: Readonly<Record<string, boolean>>;
  /**
   * Set when no switch in `visible` is on and the climber still kept something, such as a section that is gone
   * now. Only for a spec with `newSectionsStayOffWhenEmptied`.
   */
  readonly emptied?: false;
};

function isKnownSection<Id extends string>(spec: SectionLayoutSpec<Id>, candidate: unknown): candidate is Id {
  return typeof candidate === 'string' && (spec.ids as readonly string[]).includes(candidate);
}

export function isPinnedSection<Id extends string>(spec: SectionLayoutSpec<Id>, sectionId: Id): boolean {
  return spec.pinned?.includes(sectionId) ?? false;
}

/** Whether any section with a switch is on. The pinned ones have none, so they don't count. */
export function hasOptionalSectionOn<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  visible: Readonly<Record<string, boolean>>,
  isCounted: (sectionId: Id) => boolean = () => true,
): boolean {
  return spec.ids.some(
    (sectionId) => !isPinnedSection(spec, sectionId) && isCounted(sectionId) && visible[sectionId] === true,
  );
}

/**
 * Whether the climber switched everything off, for a spec with `newSectionsStayOffWhenEmptied`. An id this
 * build does not know counts as on when its switch is: a later release's section is still something they kept.
 */
function isEmptiedRecord<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  storedVisible: Readonly<Record<string, unknown>>,
  storedEmptied: unknown,
): boolean {
  if (!spec.newSectionsStayOffWhenEmptied || storedEmptied === false) {
    return false;
  }
  const switches = Object.entries(storedVisible).filter(
    ([sectionId, choice]) =>
      typeof choice === 'boolean' && (!isKnownSection(spec, sectionId) || !isPinnedSection(spec, sectionId)),
  );
  return switches.length > 0 && switches.every(([, choice]) => choice === false);
}

/** Pinned sections first, with only `mayPrecedePinned` ones left above the last of them. */
function withPinnedFirst<Id extends string>(spec: SectionLayoutSpec<Id>, order: readonly Id[]): Id[] {
  const lastPinned = order.reduce((last, sectionId, index) => (isPinnedSection(spec, sectionId) ? index : last), -1);
  const belongsAbove = (sectionId: Id, index: number) =>
    index <= lastPinned && (isPinnedSection(spec, sectionId) || (spec.mayPrecedePinned?.includes(sectionId) ?? false));
  return [...order.filter(belongsAbove), ...order.filter((sectionId, index) => !belongsAbove(sectionId, index))];
}

/**
 * Reads a stored order. Unknown and repeated ids are dropped. A section the
 * stored order does not list (new in a later release, or a record written before
 * there was an order) goes where the defaults put it: straight after the section
 * it follows there, or first when it leads the defaults.
 */
export function sanitiseSectionOrder<Id extends string>(spec: SectionLayoutSpec<Id>, stored: unknown): Id[] {
  const listed: Id[] = [];
  const seen = new Set<Id>();
  if (Array.isArray(stored)) {
    for (const candidate of stored) {
      if (!isKnownSection(spec, candidate) || seen.has(candidate)) {
        continue;
      }
      seen.add(candidate);
      listed.push(candidate);
    }
  }
  const listedDefaults = spec.defaults.order.filter((sectionId) => isKnownSection(spec, sectionId));
  const defaultOrder = [...listedDefaults, ...spec.ids.filter((sectionId) => !listedDefaults.includes(sectionId))];
  defaultOrder.forEach((sectionId, defaultIndex) => {
    if (seen.has(sectionId)) {
      return;
    }
    seen.add(sectionId);
    // Walking the defaults in order, the section before this one is always placed by now.
    const insertAt = defaultIndex === 0 ? 0 : listed.indexOf(defaultOrder[defaultIndex - 1]) + 1;
    listed.splice(insertAt, 0, sectionId);
  });
  const order = withPinnedFirst(spec, listed);
  // A locked id the spec does not list is ignored rather than allowed to push a real section out.
  const lockedIndex = spec.lockedLast === undefined ? -1 : order.indexOf(spec.lockedLast);
  if (lockedIndex >= 0) {
    order.push(...order.splice(lockedIndex, 1));
  }
  return order;
}

/**
 * Puts back the ids a stored order holds that this build does not know, each
 * straight after the id it followed there (or first when nothing before it is
 * placed). A later release's section then keeps its place and its switch
 * through this release's writes, such as after an OTA rollback.
 */
export function withUnknownSectionsKept<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  order: readonly Id[],
  storedOrder: unknown,
): string[] {
  const kept: string[] = [...order];
  if (!Array.isArray(storedOrder)) {
    return kept;
  }
  storedOrder.forEach((candidate: unknown, storedIndex) => {
    if (typeof candidate !== 'string' || isKnownSection(spec, candidate) || kept.includes(candidate)) {
      return;
    }
    let insertAt = 0;
    for (let earlier = storedIndex - 1; earlier >= 0; earlier -= 1) {
      const placedAt = kept.indexOf(storedOrder[earlier]);
      if (placedAt >= 0) {
        insertAt = placedAt + 1;
        break;
      }
    }
    kept.splice(insertAt, 0, candidate);
  });
  return kept;
}

/** The switches a stored record holds for ids this build does not know, to write back as they were. */
export function unknownSectionVisibility<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  storedVisible: unknown,
): Record<string, boolean> {
  const unknown: Record<string, boolean> = {};
  if (typeof storedVisible !== 'object' || storedVisible === null) {
    return unknown;
  }
  for (const [sectionId, visible] of Object.entries(storedVisible)) {
    if (!isKnownSection(spec, sectionId) && typeof visible === 'boolean') {
      unknown[sectionId] = visible;
    }
  }
  return unknown;
}

/**
 * Reads a stored `{ order, visible }`; anything missing or malformed falls back to the defaults. With
 * `newSectionsStayOffWhenEmptied`, a missing switch reads as off for a climber who switched everything off.
 */
export function sanitiseSectionLayout<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  stored: unknown,
): SectionLayout<Id> {
  const record =
    typeof stored === 'object' && stored !== null
      ? (stored as { order?: unknown; visible?: unknown; emptied?: unknown })
      : {};
  const storedVisible =
    typeof record.visible === 'object' && record.visible !== null ? (record.visible as Record<string, unknown>) : {};
  const isEmptied = isEmptiedRecord(spec, storedVisible, record.emptied);
  const visible = {} as Record<Id, boolean>;
  for (const sectionId of spec.ids) {
    if (isPinnedSection(spec, sectionId)) {
      visible[sectionId] = true;
      continue;
    }
    const choice = storedVisible[sectionId];
    if (typeof choice !== 'boolean' && isEmptied) {
      visible[sectionId] = false;
      continue;
    }
    // A spec that leaves a section's default out shows it.
    visible[sectionId] = typeof choice === 'boolean' ? choice : spec.defaults.visible[sectionId] !== false;
  }
  return { order: sanitiseSectionOrder(spec, record.order), visible };
}

export function canMoveSection<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  layout: SectionLayout<Id>,
  sectionId: Id,
  direction: SectionMoveDirection,
): boolean {
  const from = layout.order.indexOf(sectionId);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= layout.order.length) {
    return false;
  }
  if (sectionId === spec.lockedLast || layout.order[to] === spec.lockedLast) {
    return false;
  }
  // The one that ends up lower may only be pinned when the one above it may precede a pinned section.
  const [lowered, raised] = direction === 1 ? [sectionId, layout.order[to]] : [layout.order[to], sectionId];
  return (
    !isPinnedSection(spec, lowered) ||
    isPinnedSection(spec, raised) ||
    (spec.mayPrecedePinned?.includes(raised) ?? false)
  );
}

/**
 * How many one-place swaps move a section past its next listed neighbour: one, plus one for each section between
 * them that the page doesn't list. Zero when there is no listed neighbour that way.
 */
export function stepsToListedNeighbour<Id extends string>(
  order: readonly Id[],
  sectionId: Id,
  direction: SectionMoveDirection,
  isListed: (sectionId: Id) => boolean,
): number {
  const listed = order.filter(isListed);
  const listedIndex = listed.indexOf(sectionId);
  const neighbour = listedIndex < 0 ? undefined : listed[listedIndex + direction];
  return neighbour === undefined ? 0 : Math.abs(order.indexOf(neighbour) - order.indexOf(sectionId));
}

/** Swaps a section with its neighbour, hidden or not. Returns the same layout when it cannot move. */
export function withSectionMoved<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  layout: SectionLayout<Id>,
  sectionId: Id,
  direction: SectionMoveDirection,
): SectionLayout<Id> {
  if (!canMoveSection(spec, layout, sectionId, direction)) {
    return layout;
  }
  const from = layout.order.indexOf(sectionId);
  const order = [...layout.order];
  order.splice(from, 1);
  order.splice(from + direction, 0, sectionId);
  return { ...layout, order };
}

/**
 * Moves a section past its next listed neighbour, over any section between them that the page doesn't list.
 * Returns the same layout when there is no such neighbour or a rule stops it on the way.
 */
export function withSectionMovedPastListed<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  layout: SectionLayout<Id>,
  sectionId: Id,
  direction: SectionMoveDirection,
  isListed: (sectionId: Id) => boolean,
): SectionLayout<Id> {
  let moved = layout;
  for (let steps = stepsToListedNeighbour(layout.order, sectionId, direction, isListed); steps > 0; steps -= 1) {
    const next = withSectionMoved(spec, moved, sectionId, direction);
    if (next === moved) {
      return layout;
    }
    moved = next;
  }
  return moved;
}

export function withSectionVisible<Id extends string>(
  layout: SectionLayout<Id>,
  sectionId: Id,
  visible: boolean,
): SectionLayout<Id> {
  if (layout.visible[sectionId] === visible) {
    return layout;
  }
  return { ...layout, visible: { ...layout.visible, [sectionId]: visible } };
}

/**
 * Show all (`true`) or Hide all (`false`). The order stays as it is.
 * `isIncluded` leaves a section's switch alone, such as a row the sheet does not list.
 */
export function withAllSectionsVisible<Id extends string>(
  layout: SectionLayout<Id>,
  visible: boolean,
  isIncluded: (sectionId: Id) => boolean = () => true,
): SectionLayout<Id> {
  const included = layout.order.filter(isIncluded);
  if (included.every((sectionId) => layout.visible[sectionId] === visible)) {
    return layout;
  }
  const nextVisible: Record<Id, boolean> = { ...layout.visible };
  for (const sectionId of included) {
    nextVisible[sectionId] = visible;
  }
  return { ...layout, visible: nextVisible };
}

/** The sections to draw, in order. `isEligible` drops one that has nothing to show here. */
export function visibleSectionIds<Id extends string>(
  layout: SectionLayout<Id>,
  isEligible: (sectionId: Id) => boolean = () => true,
): Id[] {
  return layout.order.filter((sectionId) => layout.visible[sectionId] && isEligible(sectionId));
}

export function isSameSectionOrder<Id extends string>(first: readonly Id[], second: readonly Id[]): boolean {
  return first.length === second.length && first.every((sectionId, index) => second[index] === sectionId);
}

export function isSameSectionLayout<Id extends string>(first: SectionLayout<Id>, second: SectionLayout<Id>): boolean {
  return (
    isSameSectionOrder(first.order, second.order) &&
    first.order.every((sectionId) => first.visible[sectionId] === second.visible[sectionId])
  );
}
