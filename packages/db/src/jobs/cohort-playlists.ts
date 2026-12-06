/**
 * The Boardsesh-made cohort playlists ("Crowd Favorites · MoonBoard 2016 @
 * 40°"): which boards get them, which variants each one publishes, and how a
 * cohort turns into a recommendation target, a playlist name and a stable key.
 * The nightly `refresh-recommendations` job writes them; the table and its
 * threshold are documented in docs/data/cohort-playlists.md.
 *
 * A cohort is one board setup: a layout, a size, an angle, and EVERY hold set
 * that layout ships with at that size. The full set is what most climbers on
 * each layout have, and it is how a playlist page draws a board it has no
 * session for (`getBoardDetailsForPlaylist`: largest size, all sets). Every climb
 * in a cohort playlist fits that setup: it is on the layout, needs only those
 * sets, fits the size, and has crowd stats at the angle (Fresh excepted: a new
 * climb may have none yet).
 *
 * Variants are listed per cohort, picked from production data: a variant ships
 * only where at least `COHORT_MIN_QUALIFYING_CLIMBS` climbs qualify for it. A
 * board with too little data gets fewer variants or none.
 */
import { getLayoutById, MOONBOARD_LAYOUTS, MOONBOARD_SETS, type MoonBoardLayoutKey } from '@boardsesh/board-config';
import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import {
  getLayout,
  getProductSize,
  getSetsForLayoutAndSize,
  getSizesForLayoutId,
} from '@boardsesh/board-constants/product-sizes';
import type { BoardName } from '@boardsesh/shared-schema';
import {
  buildGeneratedRecommendationKey,
  type GeneratedRecommendationKind,
} from '../queries/playlists/generated-recommendation-key';
import type { BoardTarget, RecommendationType } from '../queries/recommendations';

/** Climbs a playlist holds at most. */
export const COHORT_SIZE = 50;

/**
 * How many climbs must qualify for a variant before a cohort lists it. Applied
 * when the table is written (see the doc), not at run time: a run that finds
 * fewer keeps refreshing the playlist, and one that finds none keeps the
 * previous climbs.
 */
export const COHORT_MIN_QUALIFYING_CLIMBS = 25;

export type CohortVariant = {
  type: RecommendationType;
  slug: GeneratedRecommendationKind;
  label: string;
  color: string;
  icon: string;
};

export const COHORT_VARIANTS = {
  'crowd-favorites': {
    type: 'RECOMMENDED_CROWD_FAVORITES',
    slug: 'crowd-favorites',
    label: 'Crowd Favorites',
    color: '#d65a4f',
    icon: 'LocalFireDepartmentOutlined',
  },
  'hidden-gems': {
    type: 'RECOMMENDED_HIDDEN_GEMS',
    slug: 'hidden-gems',
    label: 'Hidden Gems',
    color: '#9C27B0',
    icon: 'DiamondOutlined',
  },
  fresh: {
    type: 'RECOMMENDED_FRESH',
    slug: 'fresh',
    label: 'Fresh',
    color: '#FBBF24',
    icon: 'EnergySavingsLeafOutlined',
  },
} as const satisfies Record<CohortVariant['slug'], CohortVariant>;

export type CohortVariantSlug = keyof typeof COHORT_VARIANTS;

/** A spray wall is one climber's own wall, mostly private: never a cohort. */
export type CohortBoardType = Exclude<BoardName, 'spray'>;

export type Cohort = {
  boardType: CohortBoardType;
  layoutId: number;
  sizeId: number;
  angle: number;
  /** In publishing order. */
  variants: readonly CohortVariantSlug[];
  /**
   * Keep only climbs SET at this angle (or with no set angle recorded). MoonBoard
   * grades a problem for one angle; a 40° problem somebody logged at 25° has a
   * 25° stats row but is not a 25° problem.
   */
  setAngleOnly?: boolean;
};

const ALL_VARIANTS: readonly CohortVariantSlug[] = ['crowd-favorites', 'hidden-gems', 'fresh'];
const NO_FRESH: readonly CohortVariantSlug[] = ['crowd-favorites', 'hidden-gems'];

const moonboard = (layoutId: number, angle: number): Cohort => ({
  boardType: 'moonboard',
  layoutId,
  sizeId: 1,
  angle,
  // No Fresh: most MoonBoard problems carry no publish date and almost none are
  // from the last year, so a Fresh list would be a handful of unclimbed problems.
  variants: NO_FRESH,
  setAngleOnly: true,
});

/**
 * Every cohort. The Kilter and Tension rows are the original nine, unchanged
 * (their keys and names are pinned by the tests). The rest came from the
 * qualifying-climb counts in docs/data/cohort-playlists.md, measured on the
 * production replica on 2026-12-05.
 */
export const COHORTS: readonly Cohort[] = [
  { boardType: 'kilter', layoutId: 8, sizeId: 17, angle: 40, variants: ALL_VARIANTS }, // Homewall 7x10
  { boardType: 'kilter', layoutId: 8, sizeId: 21, angle: 40, variants: ALL_VARIANTS }, // Homewall 10x10
  { boardType: 'kilter', layoutId: 8, sizeId: 25, angle: 40, variants: ALL_VARIANTS }, // Homewall 10x12
  { boardType: 'kilter', layoutId: 8, sizeId: 25, angle: 45, variants: ALL_VARIANTS },
  { boardType: 'kilter', layoutId: 1, sizeId: 10, angle: 40, variants: ALL_VARIANTS }, // Original 12x12
  { boardType: 'kilter', layoutId: 1, sizeId: 7, angle: 40, variants: ALL_VARIANTS }, // Original 12x14
  { boardType: 'tension', layoutId: 9, sizeId: 1, angle: 40, variants: ALL_VARIANTS }, // Original Full Wall
  { boardType: 'tension', layoutId: 10, sizeId: 6, angle: 40, variants: ALL_VARIANTS }, // TB2 Mirror 12x12
  { boardType: 'tension', layoutId: 11, sizeId: 6, angle: 40, variants: ALL_VARIANTS }, // TB2 Spray 12x12
  // MoonBoard: every layout with enough climbed problems. 25° only where
  // problems are set at 25° (the two Mini boards have none). MoonBoard 2010 has
  // too few rated problems for either variant.
  moonboard(MOONBOARD_LAYOUTS['moonboard-2016'].id, 40),
  moonboard(MOONBOARD_LAYOUTS['moonboard-2016'].id, 25),
  moonboard(MOONBOARD_LAYOUTS['moonboard-2024'].id, 40),
  moonboard(MOONBOARD_LAYOUTS['moonboard-2024'].id, 25),
  moonboard(MOONBOARD_LAYOUTS['moonboard-masters-2017'].id, 40),
  moonboard(MOONBOARD_LAYOUTS['moonboard-masters-2017'].id, 25),
  moonboard(MOONBOARD_LAYOUTS['moonboard-masters-2019'].id, 40),
  moonboard(MOONBOARD_LAYOUTS['moonboard-masters-2019'].id, 25),
  moonboard(MOONBOARD_LAYOUTS['mini-moonboard-2020'].id, 40),
  moonboard(MOONBOARD_LAYOUTS['mini-moonboard-2025'].id, 40),
  // Grasshopper 2020: the GrandMaster with Tweeners at 40° and at 30° (its
  // best-climbed angle), and the Master at 40°, whose Fresh list is too thin.
  // Fresh has no stats bounds, so it ignores the angle: a 30° Fresh list would
  // hold the same 50 climbs in the same order as the 40° one. One per setup.
  { boardType: 'grasshopper', layoutId: 1, sizeId: 4, angle: 40, variants: ALL_VARIANTS },
  { boardType: 'grasshopper', layoutId: 1, sizeId: 4, angle: 30, variants: NO_FRESH },
  { boardType: 'grasshopper', layoutId: 1, sizeId: 2, angle: 40, variants: NO_FRESH },
  // Decoy Dungeon Trainer, both sizes climbers own.
  { boardType: 'decoy', layoutId: 2, sizeId: 1, angle: 40, variants: ALL_VARIANTS },
  { boardType: 'decoy', layoutId: 2, sizeId: 2, angle: 40, variants: ALL_VARIANTS },
  // Touchstone Winter 2020 is climbed at 35°; there is almost nothing at 40°.
  { boardType: 'touchstone', layoutId: 1, sizeId: 1, angle: 35, variants: NO_FRESH },
  // So iLL Summer 2024 12 x 12: Crowd Favorites only fills at 30°.
  { boardType: 'soill', layoutId: 1, sizeId: 2, angle: 30, variants: NO_FRESH },
  { boardType: 'soill', layoutId: 1, sizeId: 2, angle: 40, variants: ['hidden-gems'] },
  // Woods: no climb has 20 ascents and fewer than 10 are hidden gems, so none.
];

/** The hold sets of the cohort's board: every set its layout ships with at its size. */
export function cohortSetIds(cohort: Pick<Cohort, 'boardType' | 'layoutId' | 'sizeId'>): number[] {
  if (cohort.boardType === 'moonboard') {
    const layoutKey = getLayoutById(cohort.layoutId)?.[0];
    if (!layoutKey) return [];
    return MOONBOARD_SETS[layoutKey as MoonBoardLayoutKey].map((set) => set.id);
  }
  return getSetsForLayoutAndSize(cohort.boardType, cohort.layoutId, cohort.sizeId).map((set) => set.id);
}

export function cohortTarget(cohort: Cohort): BoardTarget {
  const setIds = cohortSetIds(cohort);
  return {
    boardType: cohort.boardType,
    layoutId: cohort.layoutId,
    sizeId: cohort.sizeId,
    angle: cohort.angle,
    setIds: setIds.length > 0 ? setIds : null,
    setAngleOnly: cohort.setAngleOnly === true,
  };
}

/**
 * The playlist's `generated_recommendation` key. Discover matches its prefix
 * (`board:layout:size:angle:`), so the shape must not change.
 */
export function cohortKey(cohort: Cohort, variant: CohortVariant): string {
  return buildGeneratedRecommendationKey({
    boardType: cohort.boardType,
    layoutId: cohort.layoutId,
    sizeId: cohort.sizeId,
    angle: cohort.angle,
    kind: variant.slug,
  });
}

function cohortLayoutName(cohort: Cohort): string {
  if (cohort.boardType === 'moonboard') return getLayoutById(cohort.layoutId)?.[1].name ?? '';
  return getLayout(cohort.boardType, cohort.layoutId)?.name ?? '';
}

/**
 * The size's name, or null when the layout comes in one size (MoonBoard,
 * Touchstone), where it only adds a word like "Standard". When two sizes of the
 * layout share a name (Grasshopper 2020 has a "Master" with and without
 * Tweeners), every size of that layout also carries its description, so
 * "Master 8 x 12" never reads as the Tweeners board.
 */
function cohortSizeName(cohort: Cohort): string | null {
  const sizes = getSizesForLayoutId(cohort.boardType, cohort.layoutId);
  if (sizes.length <= 1) return null;
  const size = getProductSize(cohort.boardType, cohort.sizeId);
  if (!size) return `size ${cohort.sizeId}`;
  // Kilter and Tension names are published and pinned by the tests; Kilter
  // Homewall repeats its size names too, but its names already say which board.
  if (cohort.boardType === 'kilter' || cohort.boardType === 'tension') return size.name;
  const sharedNames = new Set(sizes.map((entry) => entry.name)).size < sizes.length;
  return sharedNames && size.description ? `${size.name} ${size.description}` : size.name;
}

/** "Crowd Favorites · Kilter Board Homewall 10x12 @ 40°". */
export function cohortPlaylistName(variantLabel: string, cohort: Cohort): string {
  const layoutName = cohortLayoutName(cohort);
  // Layout names disambiguate same-size cohorts (e.g. TB2 Mirror vs Spray).
  // Most already lead with the brand; prefix the board label when they don't.
  const base = layoutName.toLowerCase().includes(cohort.boardType)
    ? layoutName
    : `${boardTypeLabel(cohort.boardType)} ${layoutName}`.trim();
  const sizeName = cohortSizeName(cohort);
  return `${variantLabel} · ${sizeName ? `${base} ${sizeName}` : base} @ ${cohort.angle}°`;
}
