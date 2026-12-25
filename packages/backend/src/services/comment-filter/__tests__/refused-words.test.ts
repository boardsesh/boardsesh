import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import { de } from '../lists/de';
import { en } from '../lists/en';
import { es } from '../lists/es';
import { fr } from '../lists/fr';
import { it as italian } from '../lists/it';
import { zh } from '../lists/zh';
import { refusedWordsLanguage } from '../refused-words';
import { CLIMBING_WORDS, CLIMB_NAMES } from './climbing-words';

// The lists are the test data. A failure names an entry by its place ("de 12"),
// so nothing from them ends up in a test name or in CI's output.
const SPACED = [en, es, fr, de, italian];
const entriesOf = (lists: typeof SPACED) =>
  lists.flatMap(({ language, refused }) =>
    refused.map((entry, i) => ({ language, entry, place: `${language} ${i}`, words: entry.replace(/[\^$=]/g, '') })),
  );
const spacedEntries = entriesOf(SPACED);
const chineseEntries = entriesOf([zh]);

/** The places of the entries that come out another way than their own list says. */
const missed = (entries: typeof spacedEntries, disguise: (words: string) => string) =>
  entries.filter(({ language, words }) => refusedWordsLanguage(disguise(words)) !== language).map(({ place }) => place);

const SWAPS: Record<string, string> = { o: '0', i: '1', e: '3', a: '4', s: '5', t: '7' };
const swapped = (words: string, signs: Record<string, string>) =>
  words.replace(/(?<=[a-z])[a-z](?=[a-z])/g, (letter) => signs[letter] ?? letter);
const fullWidth = (words: string) =>
  words.replace(/[a-z]/g, (letter) => String.fromCodePoint(letter.codePointAt(0)! + 0xfee0));
const everyWord = (words: string, change: (word: string) => string) => words.split(' ').map(change).join(' ');

describe('refused words', () => {
  it.each([
    ['as they are listed', (words: string) => words],
    ['in capitals', (words: string) => words.toUpperCase()],
    ['with accents', (words: string) => words.replace(/[aeiou]/g, (vowel) => `${vowel}\u0301`.normalize('NFC'))],
    ['in full-width letters', fullWidth],
    ['with digits for letters', (words: string) => swapped(words, SWAPS)],
    ['with symbols for letters', (words: string) => swapped(words, { a: '@', s: '$', i: '!' })],
    ['with the first letter held', (words: string) => everyWord(words, (word) => word[0].repeat(3) + word)],
    ['with the last letter held', (words: string) => everyWord(words, (word) => word + word.at(-1)!.repeat(5))],
    ['with invisible characters inside', (words: string) => everyWord(words, (word) => word.split('').join('\u200b'))],
    ['between punctuation', (words: string) => `«${words}»!!! 🙂`],
  ])('are found %s', (_, disguise) => {
    expect(missed(spacedEntries, disguise)).toEqual([]);
  });

  it.each([
    ['in a sentence of their own', (words: string) => `Nice. ${words}!!! Next`],
    ['on a line of their own', (words: string) => `Nice send\n${words}\nBye`],
  ])('are found %s, unless the list says only as the whole comment', (_, among) => {
    const places = spacedEntries.filter(({ entry }) => entry.startsWith('=')).map(({ place }) => place);
    expect(missed(spacedEntries, among)).toEqual(places);
  });

  it('are found in the middle of a sentence, unless the list says they are innocent there', () => {
    const inside = spacedEntries.filter(({ words }) => refusedWordsLanguage(`well ${words} today`) !== null);
    expect(inside.map(({ place }) => place)).toEqual(
      spacedEntries.filter(({ entry }) => !/[\^$=]/.test(entry)).map(({ place }) => place),
    );
  });

  it('are not found inside a longer word', () => {
    const found = spacedEntries.filter(
      ({ words }) => refusedWordsLanguage(`x${words}`) !== null || refusedWordsLanguage(`${words}x`) !== null,
    );
    expect(found.map(({ place }) => place)).toEqual([]);
  });

  it('are found in Chinese with no space around them', () => {
    expect(missed(chineseEntries, (words) => words)).toEqual([]);
    expect(missed(chineseEntries, (words) => `完攀！${words}。`)).toEqual([]);
    const anywhere = chineseEntries.filter(({ entry }) => !/[\^$=]/.test(entry));
    expect(missed(anywhere, (words) => `好的${words}哈哈`)).toEqual([]);
  });

  it('are written in the lists the way the filter reads them, and only once', () => {
    expect(
      spacedEntries.filter(({ entry }) => !/^[\^=]?[a-z]+( [a-z]+)*\$?$/.test(entry)).map(({ place }) => place),
    ).toEqual([]);
    expect(
      chineseEntries.filter(({ entry }) => !/^\^?\p{Script=Han}+\$?$/u.test(entry)).map(({ place }) => place),
    ).toEqual([]);
    const all = [...spacedEntries, ...chineseEntries].map(({ entry }) => entry);
    expect(all.length - new Set(all).size).toBe(0);
  });
});

/** Every text in the app's own catalogs: a few thousand sentences about climbing per language. */
function catalogTexts(): string[] {
  const root = fileURLToPath(new URL('../../../../../shared/i18n/locales/', import.meta.url));
  const textsIn = (part: unknown): string[] =>
    typeof part === 'string' ? [part] : Object.values(part as Record<string, unknown>).flatMap(textsIn);
  return readdirSync(root).flatMap((locale) =>
    readdirSync(`${root}${locale}`).flatMap((file) =>
      textsIn(JSON.parse(readFileSync(`${root}${locale}/${file}`, 'utf8'))),
    ),
  );
}

const refusedOf = (texts: readonly string[]) => texts.filter((text) => refusedWordsLanguage(text) !== null);

describe('words a climber needs', () => {
  it.each(Object.entries(CLIMBING_WORDS))('are allowed in %s', (_, sentences) => {
    expect(refusedOf(sentences)).toEqual([]);
    expect(refusedOf(sentences.map((sentence) => sentence.toUpperCase()))).toEqual([]);
  });

  it('are allowed in climb names, grades and hold positions', () => {
    const vGrades = Array.from({ length: 18 }, (_, grade) => `V${grade}`);
    const fontGrades = [3, 4, 5, 6, 7, 8, 9].flatMap((grade) =>
      ['a', 'a+', 'b', 'b+', 'c', 'c+'].map((letter) => `${grade}${letter}`),
    );
    const positions = 'ABCDEFGHIJK'
      .split('')
      .flatMap((column) => Array.from({ length: 18 }, (_, row) => `${column}${row + 1}`));
    expect(refusedOf([...CLIMB_NAMES, ...vGrades, ...fontGrades, ...positions])).toEqual([]);
    expect(refusedWordsLanguage([...vGrades, ...fontGrades, ...positions].join(' '))).toBeNull();
  });

  it('are allowed in everything the app itself says', () => {
    const texts = catalogTexts();
    expect(texts.length).toBeGreaterThan(10_000);
    expect(refusedOf(texts)).toEqual([]);
  });
});

describe('a very long text', () => {
  // A pattern that tries every way to cut this up would still be busy tomorrow.
  it.each(['a', '!', 'a!', '. ', 'kill ', 'you ', '1', '黑', "'", '\u0301'])('of %j is read once', (part) => {
    const started = performance.now();
    expect(refusedWordsLanguage(part.repeat(100_000))).toBeNull();
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
