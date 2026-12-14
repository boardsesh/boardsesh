import { BOARDSESH_RECOMMENDATIONS_USER_ID } from './playlist-cover-grade';

/**
 * The stamp on a playlist's cover (Discover round 5, "S4 Blend stamp"): who
 * made it and how many climbers saved it, in one capsule on the gradient. As
 * separate scalar props, so a memoized card takes them and a refetched page
 * with the same numbers leaves it alone. Every field absent: no stamp.
 *
 * Only public data: the creator's public name and picture (their profile shows
 * both) and the save count the playlist page already prints. Never who saved it.
 */
export type PlaylistStampProps = {
  /** Someone else's list on a shelf of several creators: their name. Absent: no face. */
  stampCreatorName?: string;
  /** Their profile picture; null or absent shows their monogram (offline too). */
  stampCreatorAvatarUrl?: string | null;
  /** Climbers other than the owner who saved it, above 0. Absent: no count. */
  stampSaveCount?: number;
};

const NO_STAMP: PlaylistStampProps = {};

export type PlaylistStampSource = {
  creatorId: string | null | undefined;
  creatorName: string | null | undefined;
  creatorAvatarUrl?: string | null;
  /** `saveCount`; absent (a document that does not select it, or offline) shows no count. */
  saveCount: number | null | undefined;
  /** Absent reads as public: Discover lists only public playlists. */
  isPublic?: boolean | null;
};

export type PlaylistStampContext = {
  /** The signed-in climber, or null. */
  viewerId: string | null | undefined;
  /** False on a shelf of one creator's lists (setter, More by, profile): the shelf already says who. */
  showFace: boolean;
};

/**
 * What a playlist's stamp shows:
 * - someone else's list: their face (where the shelf mixes creators) and the count;
 * - your own list: the count only, once it is public and others have saved it;
 * - a list Boardsesh made: the count only.
 * A private list never shows a count, and 0 saves shows none.
 */
export function playlistStampProps(
  { creatorId, creatorName, creatorAvatarUrl, saveCount, isPublic }: PlaylistStampSource,
  { viewerId, showFace }: PlaylistStampContext,
): PlaylistStampProps {
  const madeByBoardsesh = creatorId === BOARDSESH_RECOMMENDATIONS_USER_ID;
  const own = Boolean(viewerId) && creatorId === viewerId;
  const countable = isPublic !== false && saveCount != null && saveCount > 0;
  const face = !madeByBoardsesh && !own && showFace && Boolean(creatorName);
  if (!face && !countable) {
    return NO_STAMP;
  }
  return {
    ...(face && creatorName ? { stampCreatorName: creatorName, stampCreatorAvatarUrl: creatorAvatarUrl ?? null } : {}),
    ...(countable && saveCount != null ? { stampSaveCount: saveCount } : {}),
  };
}

/** The longest count a stamp prints ("1.2k", "999k"). */
export const STAMP_COUNT_MAX_CHARS = 4;

const COMPACT_UNITS = [
  { size: 1e3, suffix: 'k' },
  { size: 1e6, suffix: 'M' },
  { size: 1e9, suffix: 'B' },
] as const;

/**
 * A save count in at most four characters: "24", "999", "1.2k", "12k", "999k",
 * "1M". One decimal below ten of a unit, whole numbers above; a count that
 * rounds up to the next unit moves to it ("999.6k" reads "1M").
 */
export function compactSaveCount(count: number, decimalSeparator = '.'): string {
  const whole = Math.max(0, Math.floor(count));
  if (whole < 1000) {
    return String(whole);
  }
  for (const { size, suffix } of COMPACT_UNITS) {
    const value = whole / size;
    const tenths = Math.round(value * 10) / 10;
    if (tenths < 10) {
      const text = Number.isInteger(tenths) ? String(tenths) : tenths.toFixed(1).replace('.', decimalSeparator);
      return `${text}${suffix}`;
    }
    const rounded = Math.round(value);
    if (rounded < 1000) {
      return `${rounded}${suffix}`;
    }
  }
  return `${Math.round(whole / 1e12)}T`;
}

/** The locale's decimal mark ("." in English, "," in German), "." when the runtime can't say. */
export function decimalSeparatorFor(locale: string | undefined): string {
  try {
    const part = new Intl.NumberFormat(locale).formatToParts(1.5).find((entry) => entry.type === 'decimal');
    return part?.value ?? '.';
  } catch {
    return '.';
  }
}

type Translate = (key: string, options: Record<string, string>) => string;

/**
 * What a screen reader hears for the stamp: "Saved by 24, made by Sam", "Saved
 * by 1,240", or "Made by Sam". Null with no stamp. The count is the full number.
 */
export function playlistStampLabel(
  { stampCreatorName, stampSaveCount }: PlaylistStampProps,
  t: Translate,
  locale: string | undefined,
): string | null {
  const saves = stampSaveCount != null ? stampSaveCount.toLocaleString(locale) : null;
  if (stampCreatorName && saves) {
    return t('save.stampSavedMadeBy', { saves, name: stampCreatorName });
  }
  if (saves) {
    return t('save.stampSaved', { saves });
  }
  if (stampCreatorName) {
    return t('save.stampMadeBy', { name: stampCreatorName });
  }
  return null;
}
