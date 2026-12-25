import type { WordList } from '../types';

/**
 * The words the comment filter refuses in French: slurs against people, threats,
 * and telling somebody to hurt themselves. This file is offensive on purpose and
 * is only read by the filter. Swearing does not belong here, see
 * docs/product/comment-filter.md.
 *
 * Left out because climbers need them: "pédé" on its own (without accents it is
 * "asks for" in Portuguese), "pends-toi" and "va te pendre aux bacs" (hang from the
 * jugs), noir with "sale" (a black hold that needs a brush), Youpin (a shop).
 */
export const fr: WordList = {
  language: 'fr',
  refused: [
    'bougnoule',
    'bougnoules',
    'bougnoul',
    'bougnouls',
    'chinetoque',
    'chinetoques',
    'niakoue',
    'niakoues',
    'youpins',
    'sale youpin',
    'sale negre',
    'sales negres',
    'sale arabe',
    'sales arabes',
    'sale juif',
    'sales juifs',
    'sale gitan',
    'sales gitans',
    'sale pede',
    'sales pedes',
    'gros pede',
    'tarlouze',
    'tarlouzes',
    'gouine',
    'gouines',
    // Telling somebody to hurt themselves
    '^suicide toi$',
    '^va te suicider$',
    '^va te pendre$',
    '^va crever$',
    '^tue toi$',
    // Threats, only when they are all that the sentence says
    '^je vais te tuer$',
    '^jvais te tuer$',
    '^je vais te buter$',
    '^jvais te buter$',
    // Threats that are never a joke among friends
    'je vais te violer',
    'jvais te violer',
  ],
};
