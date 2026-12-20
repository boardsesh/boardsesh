import { describe, it, expect } from 'vitest';
import type { SaveSheetRow } from '@boardsesh/create-climb-react';
import { saveSheetRowCopy, type SaveSheetCopyContext } from '../save-sheet-copy';

const t = (key: string) => key;

const row = (id: SaveSheetRow['id'], copy: SaveSheetRow['copy'] = 'default'): SaveSheetRow => ({
  id,
  checked: false,
  disabled: false,
  soon: false,
  copy,
});

const catalogue: SaveSheetCopyContext = { sprayWall: false, sprayWallPublic: false, partnerAppsEnabled: false };
const wall: SaveSheetCopyContext = { sprayWall: true, sprayWallPublic: false, partnerAppsEnabled: false };

describe('saveSheetRowCopy', () => {
  it('tells a catalogue setter a draft is theirs alone', () => {
    expect(saveSheetRowCopy(row('draft'), catalogue, t)).toEqual({
      title: 'mobile.create.wizard.saveSheet.draft',
      description: 'mobile.create.wizard.saveSheet.draftDescription',
    });
  });

  // The server shows a wall's drafts to everyone who can see the wall (the WALL
  // draft scope), so "Only you can see it" would be false here.
  it('never says "only you" about a draft on a spray wall', () => {
    expect(saveSheetRowCopy(row('draft', 'wall'), wall, t).description).toBe(
      'mobile.create.wizard.saveSheet.draftWallDescription',
    );
    expect(saveSheetRowCopy(row('draft', 'hide'), wall, t).description).toBe(
      'mobile.create.wizard.saveSheet.draftWallDescription',
    );
  });

  it('names connected apps only on a public wall', () => {
    expect(
      saveSheetRowCopy(row('draft', 'wall'), { ...wall, partnerAppsEnabled: true, sprayWallPublic: true }, t)
        .description,
    ).toBe('mobile.create.settings.wallDraftDescriptionApps');
    expect(saveSheetRowCopy(row('draft', 'wall'), { ...wall, partnerAppsEnabled: true }, t).description).toBe(
      'mobile.create.wizard.saveSheet.draftWallDescription',
    );
  });

  it('says a catalogue draft still reaches connected apps, without its name', () => {
    expect(saveSheetRowCopy(row('draft'), { ...catalogue, partnerAppsEnabled: true }, t).description).toBe(
      'mobile.create.settings.draftDescriptionApps',
    );
  });

  it('reads "Hide it again" on a published climb still inside its edit window', () => {
    expect(saveSheetRowCopy(row('draft', 'hide'), catalogue, t)).toEqual({
      title: 'mobile.create.wizard.saveSheet.hide',
      description: 'mobile.create.wizard.saveSheet.hideDescription',
    });
  });

  it('describes Public for the board it is on', () => {
    expect(saveSheetRowCopy(row('published'), catalogue, t).description).toBe(
      'mobile.create.wizard.saveSheet.publicDescription',
    );
    expect(saveSheetRowCopy(row('published'), wall, t).description).toBe(
      'mobile.create.wizard.saveSheet.publicWallDescription',
    );
  });

  it('labels the feedback row', () => {
    expect(saveSheetRowCopy(row('feedback'), catalogue, t)).toEqual({
      title: 'mobile.create.wizard.saveSheet.feedback',
      description: 'mobile.create.wizard.saveSheet.feedbackDescription',
    });
  });
});
