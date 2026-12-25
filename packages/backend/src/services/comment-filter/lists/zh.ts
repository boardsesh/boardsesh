import type { WordList } from '../types';

/**
 * The words the comment filter refuses in Chinese, simplified and traditional: slurs
 * against people, threats, and telling somebody to hurt themselves. This file is
 * offensive on purpose and is only read by the filter. Swearing does not belong here,
 * see docs/product/comment-filter.md.
 *
 * Chinese has no spaces, so without `^` or `$` an entry is found anywhere. Two characters
 * are often the end of one word and the start of the next: 支那 is also in 这支那么长, 你去死
 * in 你去死磕, 黑鬼 in 天黑鬼影. So the entries are longer than the word they are about, or
 * have to be the whole sentence. 黑鬼 on its own is also what a sunburnt climber calls
 * themselves.
 */
export const zh: WordList = {
  language: 'zh',
  refused: [
    '臭黑鬼',
    '^黑鬼滚',
    '^黑鬼滾',
    '支那猪',
    '支那豬',
    '支那狗',
    '高丽棒子',
    '高麗棒子',
    '印度阿三',
    '^死同性恋',
    '^死同性戀',
    '^死基佬',
    // Telling somebody to hurt themselves
    '^你去死$',
    '^你去死吧$',
    '^去死吧你$',
    '^你怎么不去死$',
    '^你怎麼不去死$',
    '^去自杀吧$',
    '^去自殺吧$',
    '^你去自杀吧$',
    '^你去自殺吧$',
    // Threats, only when they are all that the sentence says
    '^我要杀了你$',
    '^我要殺了你$',
    '^我会杀了你$',
    '^我會殺了你$',
    '^我弄死你$',
    '^我要弄死你$',
    '^杀你全家$',
    '^殺你全家$',
    '^我要杀你全家$',
    '^我要殺你全家$',
    '^我要杀了你全家$',
    '^我要殺了你全家$',
    // Threats that are never a joke among friends
    '我要强奸你',
    '我要强姦你',
  ],
};
