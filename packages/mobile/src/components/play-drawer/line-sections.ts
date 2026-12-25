import { BETA_SHELF_SECTION_KEY } from '../../lib/beta-shelf-collapse';
import type { BelowFoldSectionId } from '../../lib/play-drawer-sections-preference';

/**
 * The sections whose collapsed line needs a request, with the expand state their
 * header starts in. Shared by the header and the peek's request gate, so the gate
 * reads the same saved state the header shows.
 */
export const LINE_SECTION_EXPANSION = {
  betaVideos: { persistKey: BETA_SHELF_SECTION_KEY, defaultExpanded: true },
  boardseshGrade: { persistKey: 'boardseshGrade', defaultExpanded: true },
  community: { persistKey: 'community', defaultExpanded: true },
  similarClimbs: { persistKey: 'similarClimbs', defaultExpanded: false },
} as const satisfies Partial<Record<BelowFoldSectionId, { persistKey: string; defaultExpanded: boolean }>>;
export type LineSectionId = keyof typeof LINE_SECTION_EXPANSION;

export function isLineSection(sectionId: BelowFoldSectionId | undefined): sectionId is LineSectionId {
  return sectionId !== undefined && sectionId in LINE_SECTION_EXPANSION;
}
