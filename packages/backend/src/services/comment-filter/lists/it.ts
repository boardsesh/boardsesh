import type { WordList } from '../types';

/**
 * The words the comment filter refuses in Italian: slurs against people, threats,
 * and telling somebody to hurt themselves. This file is offensive on purpose and
 * is only read by the filter. Swearing does not belong here, see
 * docs/product/comment-filter.md.
 *
 * Left out because climbers need them: negro on its own (black, in Spanish), Negri
 * (a surname), finocchio (fennel), "ammazzati" (wrecked, after a hard session).
 */
export const it: WordList = {
  language: 'it',
  refused: [
    'frocio',
    'froci',
    'ricchione',
    'ricchioni',
    'culattone',
    'culattoni',
    'sporco negro',
    'sporchi negri',
    'negro di merda',
    'negri di merda',
    'sporco ebreo',
    'sporchi ebrei',
    'ebreo di merda',
    'ebrei di merda',
    'sporco zingaro',
    'sporchi zingari',
    'zingaro di merda',
    'zingari di merda',
    'terrone di merda',
    'terroni di merda',
    // Telling somebody to hurt themselves
    '^suicidati$',
    '^vai ad ammazzarti$',
    '^va ad ammazzarti$',
    '^vai a impiccarti$',
    '^devi morire$',
    // Threats, only when they are all that the sentence says
    '^ti ammazzo$',
    '^ti ammazzero$',
    '^ti uccidero$',
    '^spero che muori$',
    '^spero che tu muoia$',
    // Threats that are never a joke among friends
    'ti stupro',
    'ti stuprero',
  ],
};
