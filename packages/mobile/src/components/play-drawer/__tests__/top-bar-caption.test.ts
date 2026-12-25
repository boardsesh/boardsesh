import { describe, expect, it } from 'vitest';
import { resolveTopBarCaption } from '../top-bar-caption';

const NONE = {
  busyWallCaption: null,
  letsGoCaption: null,
  crewPutUpCaption: null,
  otherBoardCaption: null,
  outageCaption: null,
  previewNote: null,
  browseCaption: null,
  upNextFirstCaption: null,
};

describe('resolveTopBarCaption', () => {
  it('says nothing with nothing to say', () => {
    expect(resolveTopBarCaption(NONE)).toEqual({
      topBarCaption: null,
      previewNoteOnLine: null,
      outranksClimbLater: false,
    });
  });

  it('shows the first of the inputs that is up', () => {
    const everything = {
      busyWallCaption: 'busy',
      letsGoCaption: 'lets go',
      crewPutUpCaption: 'crew',
      otherBoardCaption: 'other board',
      outageCaption: 'No signal',
      previewNote: 'note',
      browseCaption: 'browse',
      upNextFirstCaption: 'up next first',
    };
    const remaining: typeof NONE | typeof everything = { ...everything };
    const shown: (string | null)[] = [];
    for (const key of Object.keys(everything) as (keyof typeof everything)[]) {
      shown.push(resolveTopBarCaption(remaining).topBarCaption);
      Object.assign(remaining, { [key]: null });
    }
    expect(shown).toEqual(Object.values(everything));
  });

  it('counts the preview note as shown only while no outage has its line', () => {
    const withNote = { ...NONE, previewNote: 'note' };
    expect(resolveTopBarCaption(withNote).previewNoteOnLine).toBe('note');
    expect(resolveTopBarCaption({ ...withNote, outageCaption: 'No signal' }).previewNoteOnLine).toBeNull();
  });
});
