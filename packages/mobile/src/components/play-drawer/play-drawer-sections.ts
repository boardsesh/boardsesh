import { isMoonboardBoardName } from '@boardsesh/board-config';
import { getDisplayDescription, type BoardName } from '@boardsesh/shared-schema';
import type { BelowFoldSectionId, PlayDrawerSectionsVisibility } from '../../lib/play-drawer-sections-preference';
import { visibleSectionIds } from '../../lib/section-layout';

/**
 * The below-the-fold sections to draw, in the climber's order. Eligibility is
 * synchronous so the first enabled header can always mount at the fold.
 */
export function visiblePlayDrawerSections({
  sections,
  order,
  boardseshGradeEnabled,
  description,
  boardName,
  climbLogsServed = true,
}: {
  sections: PlayDrawerSectionsVisibility;
  order: readonly BelowFoldSectionId[];
  boardseshGradeEnabled: boolean;
  description: string | null | undefined;
  /** The board the displayed climb is drawn on. */
  boardName: BoardName;
  /** False when the server has no list of everyone's logs to show. */
  climbLogsServed?: boolean;
}): BelowFoldSectionId[] {
  return visibleSectionIds({ order, visible: sections }, (sectionId) => {
    // MoonBoard only: other boards are too dense for a list of holds to help,
    // and a switch left on from a MoonBoard session never shows it on them.
    if (sectionId === 'activeHolds') {
      return isMoonboardBoardName(boardName);
    }
    if (sectionId === 'setterNotes') {
      return Boolean(getDisplayDescription(description));
    }
    if (sectionId === 'boardseshGrade') {
      return boardseshGradeEnabled;
    }
    if (sectionId === 'climberLogs') {
      return climbLogsServed;
    }
    return true;
  });
}

/**
 * The landscape iPad panel has its own Logbook and Beta segments, so the board
 * column beside it leaves those two out. The climber's other choices stand.
 */
export function withoutPanelSections(sections: PlayDrawerSectionsVisibility): PlayDrawerSectionsVisibility {
  return { ...sections, logbook: false, betaVideos: false };
}
