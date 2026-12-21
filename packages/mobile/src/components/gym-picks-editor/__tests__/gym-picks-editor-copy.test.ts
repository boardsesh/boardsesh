// The editor's footer and empty state name who gets the picks. The backend
// shows them to climbers new to the gym, not to a board type, so the copy in
// every shipped catalogue says the gym, never "these boards".
import { describe, expect, it } from 'vitest';
import enUs from '@boardsesh/i18n/locales/en-US/boards.json';
import es from '@boardsesh/i18n/locales/es/boards.json';
import fr from '@boardsesh/i18n/locales/fr/boards.json';
import de from '@boardsesh/i18n/locales/de/boards.json';
import it_ from '@boardsesh/i18n/locales/it/boards.json';
import zhCn from '@boardsesh/i18n/locales/zh-CN/boards.json';

const RULE_KEYS = ['footer_one', 'footer_other', 'emptyBody'] as const;

/** The word each catalogue uses for a gym, as the staff caption does. */
const GYM_WORD = [
  ['en-US', enUs, 'gym'],
  ['es', es, 'rocódromo'],
  ['fr', fr, 'salle'],
  ['de', de, 'Halle'],
  ['it', it_, 'palestra'],
  ['zh-CN', zhCn, '岩馆'],
] as const;

describe('gym picks editor copy', () => {
  it.each(GYM_WORD)('%s says the picks go to climbers new to the gym', (_locale, catalogue, gymWord) => {
    const editorCopy = catalogue.mobile.gymPicksEditor;
    for (const key of RULE_KEYS) {
      expect(editorCopy[key]).toContain(gymWord);
    }
  });

  it('never says en-US climbers new to the boards get them', () => {
    for (const key of RULE_KEYS) {
      expect(enUs.mobile.gymPicksEditor[key]).not.toMatch(/boards?\b/);
    }
  });
});
