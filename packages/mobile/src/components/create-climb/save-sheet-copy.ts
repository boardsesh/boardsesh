import type { SaveSheetRow } from '@boardsesh/create-climb-react';

/** Minimal translate signature so this stays a pure, renderer-free util. */
type Translate = (key: string) => string;

export type SaveSheetCopyContext = {
  /** The climb is on a spray wall, whose drafts the wall's climbers can see. */
  sprayWall: boolean;
  /** Only a public wall hands its drafts' names to connected apps (#7387). */
  sprayWallPublic: boolean;
  /** Partner apps are on: a catalogue draft is unlisted, not private. */
  partnerAppsEnabled: boolean;
};

export type SaveSheetRowCopy = { title: string; description: string };

/**
 * The words on one Save sheet row. Pure so the board-aware draft line can be
 * table-tested: on a catalogue board a draft is the climber's own, but on a
 * spray wall everyone who can see the wall can see its drafts too (the server's
 * WALL draft scope), so "Only you can see it" would be false there.
 *
 * Keys are static literals so the i18n orphan checker still sees them.
 */
export function saveSheetRowCopy(row: SaveSheetRow, context: SaveSheetCopyContext, t: Translate): SaveSheetRowCopy {
  switch (row.id) {
    case 'published':
      return {
        title: t('mobile.create.wizard.saveSheet.public'),
        description: context.sprayWall
          ? t('mobile.create.wizard.saveSheet.publicWallDescription')
          : t('mobile.create.wizard.saveSheet.publicDescription'),
      };
    case 'feedback':
      return {
        title: t('mobile.create.wizard.saveSheet.feedback'),
        description: t('mobile.create.wizard.saveSheet.feedbackDescription'),
      };
    case 'draft':
    default:
      return {
        title:
          row.copy === 'hide' ? t('mobile.create.wizard.saveSheet.hide') : t('mobile.create.wizard.saveSheet.draft'),
        description: draftDescription(row, context, t),
      };
  }
}

function draftDescription(row: SaveSheetRow, context: SaveSheetCopyContext, t: Translate): string {
  if (context.sprayWall) {
    if (context.partnerAppsEnabled && context.sprayWallPublic) {
      return t('mobile.create.settings.wallDraftDescriptionApps');
    }
    return t('mobile.create.wizard.saveSheet.draftWallDescription');
  }
  if (context.partnerAppsEnabled) {
    return t('mobile.create.settings.draftDescriptionApps');
  }
  return row.copy === 'hide'
    ? t('mobile.create.wizard.saveSheet.hideDescription')
    : t('mobile.create.wizard.saveSheet.draftDescription');
}
