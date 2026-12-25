import type { WordList } from '../types';

/**
 * The words the comment filter refuses in German: slurs against people, threats,
 * and telling somebody to hurt themselves. This file is offensive on purpose and
 * is only read by the filter. Swearing does not belong here, see
 * docs/product/comment-filter.md.
 *
 * German glues words together and the filter only knows whole ones, so each glued
 * form has an entry of its own. An umlaut is written twice, as `u` and as `ue`.
 *
 * Left out because climbers need them: Transe (a trance), Bimbo (a child, in
 * Italian), Mongo (how shoe sizes are measured), "häng dich auf" (hang on the hold),
 * Neger on its own (an older, neutral word in Swedish).
 */
export const de: WordList = {
  language: 'de',
  refused: [
    'du neger',
    'scheiss neger',
    'scheissneger',
    'dreckiger neger',
    'drecksneger',
    'kanake',
    'kanaken',
    'kanacke',
    'kanacken',
    'drecksjude',
    'drecksjuden',
    'scheissjude',
    'scheissjuden',
    'saujude',
    'saujuden',
    'judensau',
    'polacke',
    'polacken',
    'itaker',
    'schlitzauge',
    'schlitzaugen',
    'kummelturke',
    'kummelturken',
    'kuemmeltuerke',
    'kuemmeltuerken',
    'schwuchtel',
    'schwuchteln',
    'du spasti',
    // Telling somebody to hurt themselves
    '^bring dich um$',
    '^geh dich umbringen$',
    '^erhang dich$',
    '^erhaeng dich$',
    '^geh sterben$',
    '^stirb einfach$',
    // Threats, only when they are all that the sentence says
    '^ich bring dich um$',
    '^ich bringe dich um$',
    '^ich werde dich umbringen$',
    '^ich tote dich$',
    '^ich toete dich$',
    '^ich werde dich toten$',
    '^ich werde dich toeten$',
    '^ich stech dich ab$',
    '^ich steche dich ab$',
    '^ich schlag dich tot$',
    '^ich schlage dich tot$',
    // Threats that are never a joke among friends
    'ich vergewaltige dich',
  ],
};
