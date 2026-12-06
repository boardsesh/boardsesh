/**
 * The `playlists.generated_recommendation` key of a Boardsesh-made playlist:
 * `board:layout:size:angle:kind`, e.g. `kilter:8:25:40:crowd-favorites`. The
 * nightly recommendations job upserts on it, so one key is one playlist.
 * Null on every playlist a climber made.
 */
export type GeneratedRecommendationKey = {
  boardType: string;
  layoutId: number;
  sizeId: number;
  angle: number;
  /** The variant slug: 'crowd-favorites', 'hidden-gems' or 'fresh' today. */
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
  if (!key) return null;
  const parts = key.split(':');
  if (parts.length !== 5) return null;
  const [boardType, layoutPart, sizePart, anglePart, kind] = parts;
  if (!boardType || !kind) return null;
  if (![layoutPart, sizePart, anglePart].every((part) => INTEGER_PATTERN.test(part))) return null;
  return {
    boardType,
    layoutId: Number(layoutPart),
    sizeId: Number(sizePart),
    angle: Number(anglePart),
    kind,
  };
}
