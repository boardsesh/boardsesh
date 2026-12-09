/**
 * The `playlists.generated_recommendation` key of a Boardsesh-made playlist:
 * `board:layout:size:angle:kind`, e.g. `kilter:8:25:40:crowd-favorites`. The
 * nightly recommendations job upserts on it, so one key is one playlist.
 * Null on every playlist a climber made.
 */
/** The kinds a board cohort publishes (`jobs/cohort-playlists.ts`), one list per cohort each. */
export const COHORT_RECOMMENDATION_KINDS = ['crowd-favorites', 'hidden-gems', 'fresh'] as const;
export type CohortRecommendationKind = (typeof COHORT_RECOMMENDATION_KINDS)[number];

/**
 * The newest benchmarks of a layout at one angle (docs/data/new-benchmarks.md).
 * Its list is for every size of the layout, so its key carries
 * {@link GENERATED_KEY_EVERY_SIZE} in the size part: `kilter:1:0:40:new-benchmarks`.
 */
export const NEW_BENCHMARKS_KIND = 'new-benchmarks';

/**
 * The size part of a key whose list is not cut to one size. Size ids start at
 * 1, so 0 never names a real size; the playlist is trimmed to the viewer's
 * size when opened (`playlistBoardScopeConditions`).
 */
export const GENERATED_KEY_EVERY_SIZE = 0;

/**
 * Every kind of list the recommendations job publishes, by the slug that ends
 * its key. `discoverPlaylists`' `generatedKind` filter accepts only these.
 */
export const GENERATED_RECOMMENDATION_KINDS = [...COHORT_RECOMMENDATION_KINDS, NEW_BENCHMARKS_KIND] as const;
export type GeneratedRecommendationKind = (typeof GENERATED_RECOMMENDATION_KINDS)[number];

export function isGeneratedRecommendationKind(value: unknown): value is GeneratedRecommendationKind {
  return typeof value === 'string' && (GENERATED_RECOMMENDATION_KINDS as readonly string[]).includes(value);
}

/**
 * Which `:`-separated part of the key holds the kind, counted from 1 the way
 * Postgres `split_part` counts, so a query can filter on the kind without
 * parsing the key in JavaScript.
 */
export const GENERATED_RECOMMENDATION_KIND_PART = 5;

export type GeneratedRecommendationKey = {
  boardType: string;
  layoutId: number;
  /** {@link GENERATED_KEY_EVERY_SIZE} on a list for every size of the layout. */
  sizeId: number;
  angle: number;
  /** The kind's slug, one of {@link GENERATED_RECOMMENDATION_KINDS} today. */
  kind: string;
};

export function buildGeneratedRecommendationKey({
  boardType,
  layoutId,
  sizeId,
  angle,
  kind,
}: GeneratedRecommendationKey): string {
  return `${boardType}:${layoutId}:${sizeId}:${angle}:${kind}`;
}

const INTEGER_PATTERN = /^-?\d+$/;

/**
 * Read a key back. Null for a climber's playlist (no key) and for a key that is
 * not in the five-part shape, so a malformed row shows as a plain list instead
 * of failing the page.
 */
export function parseGeneratedRecommendationKey(key: string | null | undefined): GeneratedRecommendationKey | null {
  if (!key) {
    return null;
  }
  const parts = key.split(':');
  if (parts.length !== 5) {
    return null;
  }
  const [boardType, layoutPart, sizePart, anglePart, kind] = parts;
  if (!boardType || !kind) {
    return null;
  }
  if (![layoutPart, sizePart, anglePart].every((part) => INTEGER_PATTERN.test(part))) {
    return null;
  }
  return {
    boardType,
    layoutId: Number(layoutPart),
    sizeId: Number(sizePart),
    angle: Number(anglePart),
    kind,
  };
}
