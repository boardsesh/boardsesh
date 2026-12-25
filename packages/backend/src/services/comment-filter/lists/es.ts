import type { WordList } from '../types';

/**
 * The words the comment filter refuses in Spanish: slurs against people, threats,
 * and telling somebody to hurt themselves. This file is offensive on purpose and
 * is only read by the filter. Swearing does not belong here, see
 * docs/product/comment-filter.md.
 *
 * Left out because climbers need them: marica (a friend, in Colombia), "cuélgate"
 * (hang on the hold), "mátate" (give it everything), and negro with a swear word,
 * which is also what a hard black boulder gets called.
 */
export const es: WordList = {
  language: 'es',
  refused: [
    'maricon',
    'maricones',
    'maricona',
    'mariconas',
    'travelo',
    'travelos',
    'sudaca',
    'sudacas',
    'negrata',
    'negratas',
    'puto moro',
    'putos moros',
    'moro de mierda',
    'moros de mierda',
    'judio de mierda',
    'judios de mierda',
    'gitano de mierda',
    'gitanos de mierda',
    'indio de mierda',
    'indios de mierda',
    'retrasado mental',
    'retrasados mentales',
    // Telling somebody to hurt themselves
    '^suicidate$',
    '^ahorcate$',
    '^pegate un tiro',
    // Threats
    'te voy a matar',
    'voy a matarte',
    'te voy a violar',
    'voy a violarte',
    'ojala te mueras',
    'ojala te maten',
  ],
};
