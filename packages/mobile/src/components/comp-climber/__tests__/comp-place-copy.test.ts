import { describe, expect, it } from 'vitest';
import type { CompViewerYouBlock } from '../../../lib/comps/comp-viewer-types';
import { ordinalPlace, reachedLabel, reachedParts, youLine } from '../comp-climber-text';
import { COMPS_LOCALES, compsT } from './comps-catalog-t';

// "You placed 3rd in Open." (epic #8916, slice 7): a place in the You card's
// sentence is said the way the locale says it, ordinal plurals and all. And
// "Reached V5+" on a podium comes apart around the grade, which stays whole.

function done(place: number, sharedPlace = false): CompViewerYouBlock {
  return {
    status: { kind: 'done', place, sharedPlace, divisionName: 'Open' },
    lives: { left: 0, total: 3 },
    categoryName: 'Open',
    divisionName: 'Open',
  };
}

describe('the place in the You card', () => {
  it('says an English place as an ordinal, teens included', () => {
    const t = compsT('en-US');
    expect(youLine(done(3), t)).toBe('You placed 3rd in Open.');
    expect(youLine(done(2, true), t)).toBe('You tied for 2nd in Open.');
    const places = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map((place) => ordinalPlace(place, t));
    expect(places).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '101st',
      '111th',
    ]);
  });

  it('says "1er" and "21e" in French, where only the first is special', () => {
    const t = compsT('fr');
    expect(youLine(done(1), t)).toBe('Tu es 1er en Open.');
    expect(youLine(done(21), t)).toBe('Tu es 21e en Open.');
    expect(youLine(done(3, true), t)).toBe('Tu es 3e ex aequo en Open.');
  });

  it('keeps the number where the sentence already makes it a place', () => {
    expect(youLine(done(3), compsT('de'))).toBe('Du hast in Open Platz 3 erreicht.');
    expect(youLine(done(3), compsT('es'))).toBe('Quedaste en el puesto 3 en Open.');
    // 8 and 11 are Italian's "many" ordinals: they need a form of their own.
    expect(youLine(done(8), compsT('it'))).toBe('Sei arrivato in posizione 8 in Open.');
  });

  it.each(COMPS_LOCALES)('%s: every place from 1 to 120 has words, with the number in them', (locale) => {
    const t = compsT(locale);
    const english = compsT('en-US');
    for (let place = 1; place <= 120; place += 1) {
      for (const shared of [false, true]) {
        const line = youLine(done(place, shared), t);
        expect(line).toContain(String(place));
        expect(line).not.toMatch(/\{\{|climber\.|=/);
        if (locale !== 'en-US') {
          // A missing form would fall back to English.
          expect(line).not.toBe(youLine(done(place, shared), english));
        }
      }
    }
  });
});

describe('the podium reached line', () => {
  it.each(COMPS_LOCALES)('%s: splits the words from the grade, which stays whole', (locale) => {
    const t = compsT(locale);
    const row = { climbReached: 3, gradeReached: 'V5+' };
    const parts = reachedParts(row, t);
    expect(parts?.grade).toBe('V5+');
    const joined = [parts?.before, parts?.grade, parts?.after].filter(Boolean).join(' ');
    expect(joined.replaceAll(' ', '')).toBe(reachedLabel(row, t)?.replaceAll(' ', ''));
    expect(`${parts?.before}${parts?.after}`).not.toContain('V5');
  });

  it('keeps "Reached climb 4" whole when the climb has no grade, and draws nothing before a top', () => {
    const t = compsT('en-US');
    expect(reachedParts({ climbReached: 4, gradeReached: null }, t)).toEqual({
      before: 'Reached climb 4',
      grade: null,
      after: '',
    });
    expect(reachedParts({ climbReached: null, gradeReached: null }, t)).toBeNull();
  });
});
