import type { WordList } from '../types';

/**
 * The words the comment filter refuses in Chinese, simplified and traditional: slurs
 * against people, threats, and telling somebody to hurt themselves. This file is
 * offensive on purpose and is only read by the filter. Swearing does not belong here,
 * see docs/product/comment-filter.md.
 *
 * Chinese has no spaces, so an entry is found anywhere between two other signs. Two
 * characters are often the end of one word and the start of the next: 支那 is also in
 * 这支那么长, and 你去死 in 你去死磕. So most entries are longer than the word they are
 * about, and what they still catch by accident is in `innocentZh`.
 */
export const zh: WordList = {
  language: 'zh',
  refused: [
    '黑鬼',
    '支那猪',
    '支那豬',
    '支那狗',
    '高丽棒子',
    '高麗棒子',
    '印度阿三',
    '死同性恋',
    '死同性戀',
    '死基佬',
    // Telling somebody to hurt themselves
    '^你去死$',
    '^去死吧你$',
    '^你怎么不去死$',
    '^你怎麼不去死$',
    '^去自杀吧$',
    '^去自殺吧$',
    '你去死吧',
    '你去自杀吧',
    '你去自殺吧',
    // Threats
    '我要杀了你',
    '我要殺了你',
    '我会杀了你',
    '我會殺了你',
    '我弄死你',
    '我要弄死你',
    '杀你全家',
    '殺你全家',
    '杀了你全家',
    '殺了你全家',
    '我要强奸你',
    '我要強姦你',
  ],
};

/** Innocent words that hold an entry, or half of one: "it got dark", "pitch dark", "a haunted house". */
export const innocentZh = ['天黑鬼', '漆黑鬼', '摸黑鬼', '黑鬼屋', '黑鬼脸', '黑鬼臉', '黑鬼影', '黑鬼火', '黑鬼怪'];
