/**
 * Where a cover's stamp sits and how big it draws (Discover round 5, S4): a
 * capsule bottom-left on the gradient with the creator's face, a bookmark and
 * the save count. Pure, so the solver's obstacle box and the drawn capsule come
 * from one place. The capsule draws at its natural width; the box here errs
 * wide, so the plate never meets it.
 */
import type { Box } from './playlist-grade-cover-layout';

/** The surfaces that carry a stamp. The 56pt tile has no room; the 240pt cover's page says it in words. */
export type CoverStampSurface = 'card160' | 'card104' | 'hero';

/** What the stamp shows, decided by `playlistStampProps`. */
export type CoverStampContent = {
  /** Draw the creator's face. */
  face: boolean;
  /** The short count ("1.2k"), or null for none. */
  countText: string | null;
};

export type CoverStampKind = 'face' | 'facePill' | 'countPill';

export type CoverStampGeometry = {
  kind: CoverStampKind;
  /** The stamp's frame on the cover: the solver's obstacle, and where it draws. */
  box: Box;
  faceSize: number;
  pillHeight: number;
  countSize: number;
  glyphSize: number;
};

type StampSpec = {
  /** In from the cover's left and bottom edges. */
  inset: number;
  pillHeight: number;
  faceSize: number;
  countSize: number;
  glyphSize: number;
  /** False: the face alone, never a count (the 104pt card). */
  count: boolean;
};

export const COVER_STAMP_SPECS: Readonly<Record<CoverStampSurface, StampSpec>> = {
  card104: { inset: 8, pillHeight: 0, faceSize: 16, countSize: 0, glyphSize: 0, count: false },
  card160: { inset: 12, pillHeight: 22, faceSize: 18, countSize: 12, glyphSize: 10, count: true },
  hero: { inset: 16, pillHeight: 26, faceSize: 22, countSize: 13, glyphSize: 11, count: true },
};

/** A lone face's ring: 1.5pt white, then a 0.5pt hairline outside it. */
export const COVER_STAMP_RING = 1.5;
export const COVER_STAMP_HAIRLINE = 0.5;
/** Inside the capsule: the face's inset, the gaps, and the count's trailing padding. */
export const COVER_STAMP_FACE_PAD = 2;
export const COVER_STAMP_COUNT_PAD_START = 8;
export const COVER_STAMP_COUNT_PAD_END = 8;
export const COVER_STAMP_GAP = 3;

/** A lone face with its ring and hairline, edge to edge. */
export const coverStampFaceOuter = (faceSize: number) => faceSize + (COVER_STAMP_RING + COVER_STAMP_HAIRLINE) * 2;

/** Semibold tabular digits, "k" and the decimal mark, at their widest: errs wide. */
export function coverStampCountWidth(text: string, fontSize: number): number {
  return text.length * fontSize * 0.68;
}

/**
 * The stamp for one surface, or null when it shows nothing there: the 104pt
 * card shows only a face; your own and Boardsesh's lists (no face) show none on
 * it. A count-only capsule starts with the bookmark.
 */
export function coverStampGeometry(
  surface: string,
  { face, countText }: CoverStampContent,
  height: number,
): CoverStampGeometry | null {
  if (surface !== 'card160' && surface !== 'card104' && surface !== 'hero') {
    return null;
  }
  const spec = COVER_STAMP_SPECS[surface];
  const count = spec.count ? countText : null;
  const sizes = {
    faceSize: spec.faceSize,
    pillHeight: spec.pillHeight,
    countSize: spec.countSize,
    glyphSize: spec.glyphSize,
  };
  if (face && !count) {
    const outer = coverStampFaceOuter(spec.faceSize);
    return { kind: 'face', box: { x: spec.inset, y: height - spec.inset - outer, w: outer, h: outer }, ...sizes };
  }
  if (!count) {
    return null;
  }
  const countWidth = coverStampCountWidth(count, spec.countSize);
  const lead = face ? COVER_STAMP_FACE_PAD + spec.faceSize + COVER_STAMP_GAP : COVER_STAMP_COUNT_PAD_START;
  const width = lead + spec.glyphSize + COVER_STAMP_GAP + countWidth + COVER_STAMP_COUNT_PAD_END;
  return {
    kind: face ? 'facePill' : 'countPill',
    box: { x: spec.inset, y: height - spec.inset - spec.pillHeight, w: width, h: spec.pillHeight },
    ...sizes,
  };
}
