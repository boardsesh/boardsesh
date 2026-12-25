import { de } from './lists/de';
import { en } from './lists/en';
import { es } from './lists/es';
import { fr } from './lists/fr';
import { it } from './lists/it';
import { zh } from './lists/zh';
import type { WordList } from './types';

type Language = WordList['language'];
type Entry = { language: Language; words: string[]; opens: boolean; closes: boolean; isWhole: boolean };

const SPACED_LISTS = [en, es, fr, de, it];

// None of these patterns can be cut in two ways, so a long comment costs a long
// comment's time and no more.
const APOSTROPHES = /['’‘ʼ`´]/gu;
const ACCENTS_AND_INVISIBLES = /[\p{M}\p{Cf}]/gu;
const SENTENCE_END = /[.!?]\s|\n/u;
/** There is no space after a Chinese full stop. */
const CHINESE_SENTENCE_END = /[.!?。\n]/u;
/**
 * Letters and digits, or a word in another alphabet. A symbol that stands for a letter counts between two
 * others: `!` also ends a sentence.
 */
const WORD = /[\p{Script=Latin}\p{Nd}]+(?:[@$!|]+[\p{Script=Latin}\p{Nd}]+)*|(?:(?!\p{Script=Latin})\p{L})+/gu;
const RUN = /(.)\1*/gu;
const NOT_CHINESE = /(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu;
const BETWEEN_CHINESE = /[^\p{Script=Han}x]+/gu;

const SWAPS: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '!': 'i',
  '|': 'i',
};

/** One way of writing for all: no capitals, accents, full-width letters or invisible characters. */
const plain = (text: string) =>
  text
    .replace(APOSTROPHES, '')
    .normalize('NFKD')
    .replace(ACCENTS_AND_INVISIBLES, '')
    .toLowerCase()
    .replaceAll('ß', 'ss');

/** A digit is a letter only beside one: `1035` is a number. */
const wordsIn = (sentence: string) =>
  (sentence.match(WORD) ?? []).map((word) =>
    /\p{L}/u.test(word) ? word.replace(/[013457@$!|]/gu, (sign) => SWAPS[sign]) : word,
  );

const runsOf = (word: string) => word.match(RUN) ?? [];
const withoutRepeats = (word: string) => word.replace(RUN, '$1');

/**
 * The same letters, with any of them held for three or longer. Two for one, or one for
 * two, is another word: "ignore" in Dutch, a country in Africa.
 */
function isSameWord(said: string, listed: string): boolean {
  const saidRuns = runsOf(said);
  const listedRuns = runsOf(listed);
  return (
    saidRuns.length === listedRuns.length &&
    saidRuns.every((run, i) => run[0] === listedRuns[i][0] && (run.length === listedRuns[i].length || run.length >= 3))
  );
}

/** Every entry under its first word, so that a comment is read once and not once per entry. */
const entriesByFirstWord = new Map<string, Entry[]>();
for (const { language, refused } of SPACED_LISTS) {
  for (const entry of refused) {
    const words = entry.replace(/[\^$=]/gu, '').split(' ');
    const key = withoutRepeats(words[0]);
    const known = entriesByFirstWord.get(key) ?? [];
    known.push({
      language,
      words,
      opens: entry.startsWith('^'),
      closes: entry.endsWith('$'),
      isWhole: entry.startsWith('='),
    });
    entriesByFirstWord.set(key, known);
  }
}

function refusedInSentence(said: string[], isWholeComment: boolean): Language | null {
  for (const [at, word] of said.entries()) {
    const hit = entriesByFirstWord
      .get(withoutRepeats(word))
      ?.find(
        ({ words, opens, closes, isWhole }) =>
          (!opens || at === 0) &&
          (!closes || at + words.length === said.length) &&
          (!isWhole || (isWholeComment && words.length === said.length)) &&
          words.every((listed, i) => at + i < said.length && isSameWord(said[at + i], listed)),
      );
    if (hit) {
      return hit.language;
    }
  }
  return null;
}

/** `^` and `$` stand in the sentence as they do in an entry, and an `x` for words that aren't Chinese. */
function isRefusedChinese(sentence: string): boolean {
  const characters = sentence.replace(NOT_CHINESE, 'x').replace(BETWEEN_CHINESE, ' ').trim();
  return zh.refused.some((entry) => `^${characters}$`.includes(entry));
}

/**
 * Whether these words may not be in a comment: the language of the list that says so,
 * or null when they are fine. It looks for slurs against people, threats, and telling
 * somebody to hurt themselves. Swearing is fine. A wrong refusal is worse than a miss,
 * because blocking and reports are there for what this misses.
 */
export function refusedWordsLanguage(text: string): Language | null {
  const read = plain(text);
  const sentences = read
    .split(SENTENCE_END)
    .map(wordsIn)
    .filter((said) => said.length > 0);
  for (const said of sentences) {
    const language = refusedInSentence(said, sentences.length === 1);
    if (language) {
      return language;
    }
  }
  return read.split(CHINESE_SENTENCE_END).some(isRefusedChinese) ? zh.language : null;
}
