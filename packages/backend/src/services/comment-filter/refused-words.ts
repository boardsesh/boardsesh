import { de } from './lists/de';
import { en } from './lists/en';
import { es } from './lists/es';
import { fr } from './lists/fr';
import { it } from './lists/it';
import { innocentZh, zh } from './lists/zh';
import type { WordList } from './types';

type Language = WordList['language'];
type Entry = { language: Language; words: string[]; opens: boolean; closes: boolean };

const SPACED_LISTS = [en, es, fr, de, it];

// None of these patterns can be cut in two ways, so a long comment costs a long
// comment's time and no more.
const APOSTROPHES = /['’‘ʼ`´]/gu;
const ACCENTS_AND_INVISIBLES = /[\p{M}\p{Cf}]/gu;
const SENTENCE_END = /[.,;:!?]\s|\n/u;
/** Letters and digits. A symbol that stands for a letter counts between two others: `!` also ends a sentence. */
const WORD = /[\p{Script=Latin}\p{Nd}]+(?:[@$!|]+[\p{Script=Latin}\p{Nd}]+)*/gu;
const RUN = /(.)\1*/gu;
const CHINESE = /\p{Script=Han}+/gu;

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
    const words = entry.replace(/[\^$]/gu, '').split(' ');
    const key = withoutRepeats(words[0]);
    const known = entriesByFirstWord.get(key) ?? [];
    known.push({ language, words, opens: entry.startsWith('^'), closes: entry.endsWith('$') });
    entriesByFirstWord.set(key, known);
  }
}

function refusedInSentence(sentence: string): Language | null {
  const said = wordsIn(sentence);
  for (const [at, word] of said.entries()) {
    const hit = entriesByFirstWord
      .get(withoutRepeats(word))
      ?.find(
        ({ words, opens, closes }) =>
          (!opens || at === 0) &&
          (!closes || at + words.length === said.length) &&
          words.every((listed, i) => at + i < said.length && isSameWord(said[at + i], listed)),
      );
    if (hit) {
      return hit.language;
    }
  }
  return null;
}

/** Chinese between two other signs is a sentence. `^` and `$` then stand in it as they do in an entry. */
function isRefusedChinese(characters: string): boolean {
  const said = innocentZh.reduce((rest, innocent) => rest.replaceAll(innocent, ' '), `^${characters}$`);
  return zh.refused.some((entry) => said.includes(entry));
}

/**
 * Whether these words may not be in a comment: the language of the list that says so,
 * or null when they are fine. It looks for slurs against people, threats, and telling
 * somebody to hurt themselves. Swearing is fine. A wrong refusal is worse than a miss,
 * because reports and blocking catch what this doesn't.
 */
export function refusedWordsLanguage(text: string): Language | null {
  const read = plain(text);
  for (const sentence of read.split(SENTENCE_END)) {
    const language = refusedInSentence(sentence);
    if (language) {
      return language;
    }
  }
  return (read.match(CHINESE) ?? []).some(isRefusedChinese) ? zh.language : null;
}
