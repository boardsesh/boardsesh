import { UTS39_LATIN_LOOKALIKES } from './name-lookalike-table';

/**
 * How the partner name rules read an app or publisher name: which protected
 * name it imitates, if any, and whether every character in it is one a name may
 * use. Pure, and built from tables only. docs/integrations/integration-platform.md,
 * "Name rule", is the contract.
 *
 * A name is read as a row of tokens. A character that reads as Latin letters
 * folds to them: marks go (NFKD), then UTS #39 maps lookalikes such as Lisu ꓐ,
 * Coptic Ⲕ or Cyrillic а to their Latin prototype (`name-lookalike-table.ts`),
 * then `LETTER_FOLDS` and `ASCII_FOLDS` finish the job. Every other visible
 * character (a symbol, a letter of another script, a digit that reads as no
 * letter) is a glyph, which may stand in for one letter of a protected name or
 * be passed over, but never disappears: so `B口ARDSESH` and `Kil†er` still read
 * as the names they imitate. Spaces and dashes, brackets and quotes separate
 * words. `m` reads as `rn`, `w` as `vv` and `d` as `cl`, on both sides, so `rn`,
 * `vv` and `cl` in a name match a protected `m`, `w` or `d` without eating a
 * letter that belongs to the name ("Kilter Notes" keeps its r). What a name
 * folds to is only ever compared, never shown.
 */

/** ASCII read as a letter in disguise: `B0ardsesh`, `9rasshopper`, `KiIter` (a capital I reads as l). */
const ASCII_FOLDS: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'l',
  '2': 'z',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '6': 'b',
  '7': 't',
  '8': 'b',
  '9': 'g',
  $: 's',
  '@': 'a',
  '!': 'l',
  '|': 'l',
  i: 'l',
};

/**
 * Letters outside ASCII read as ASCII ones, beyond what UTS #39 lists, keyed in
 * lower case. Three groups:
 * - Latin prototypes UTS #39 stops at, which still read as one ASCII letter:
 *   the small capitals that Cyrillic к, т, н, в and м map to, and their kin.
 * - Latin letters of everyday spelling that do not decompose: ß, ð, þ, ŋ, ə,
 *   ɛ, ɔ, ʊ, ʃ, ʒ. Without a fold a Latin letter is refused, so these keep
 *   German, Icelandic, Sámi, Azerbaijani and West African names working.
 * - Hangul ㅇ and ㅣ (as NFKC writes them) and the CJK stroke 丨, which UTS #39
 *   keeps apart from Latin but read as o and l beside Latin letters.
 */
const LETTER_FOLDS: Readonly<Record<string, string>> = {
  // Small capitals and other Latin prototypes.
  ᴀ: 'a',
  ʙ: 'b',
  ƅ: 'b',
  ᴅ: 'd',
  ᴇ: 'e',
  ꞓ: 'e',
  ɢ: 'g',
  ʜ: 'h',
  ɪ: 'l',
  ᴊ: 'j',
  ȷ: 'j',
  ĸ: 'k',
  ʟ: 'l',
  ʍ: 'm',
  ᴘ: 'p',
  ʀ: 'r',
  ɾ: 'r',
  ᴛ: 't',
  ƫ: 't',
  ʊ: 'u',
  // Everyday spelling.
  ß: 'ss',
  ð: 'd',
  þ: 'th',
  ŋ: 'n',
  ɲ: 'n',
  ə: 'e',
  ǝ: 'e',
  ɛ: 'e',
  ɜ: 'e',
  ɔ: 'o',
  ʃ: 's',
  ʒ: 'z',
  ȝ: 'z',
  // Cyrillic and Greek letters the earlier hand-made table folded, kept where UTS #39 does not.
  п: 'n',
  ь: 'b',
  κ: 'k',
  ι: 'i',
  υ: 'u',
  ω: 'w',
  η: 'n',
  // Cyrillic and Armenian letters that stand for Latin ones in faux-Latin text: ЯЦЅ, Լ.
  я: 'r',
  ц: 'u',
  լ: 'l',
  // Hangul and CJK strokes.
  ᄋ: 'o',
  ᅵ: 'l',
  丨: 'l',
};

/**
 * Han, Kana, Bopomofo and Hangul characters used as a faux Latin alphabet
 * (卂乃匚刀乇 for ABCDE). UTS #39 keeps them apart from Latin, but beside Latin
 * letters, or strung together, they read as the letters listed. Keyed as NFKC
 * writes them, since names are folded after NFKC (Hangul ㄴ becomes ᄂ).
 */
const FAUX_LATIN: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({
    a: '卂',
    b: '乃',
    c: '匚ㄈㄷ',
    d: '刀',
    e: '乇ㅌヨ',
    f: '下',
    h: '卄廾ㅐ',
    l: '工エ乚ㄥㄴレし',
    j: '丁',
    k: '长',
    m: '从爪',
    n: '几冂',
    o: '口ㄖロㅁ',
    p: '尸',
    r: '尺',
    s: '丂',
    t: '丅ㄒㅜ',
    u: '凵ㄩ',
    w: '山',
    x: '乂メ',
    y: '丫ㄚ',
    z: '乙',
  }).flatMap(([letter, characters]) =>
    Array.from(characters, (character) => [character.normalize('NFKC'), letter] as const),
  ),
);

/**
 * Second readings. A character here also reads as something else (ß as B, þ as
 * p, 6 as G, ʋ as v), so a name is refused if either reading imitates a
 * protected name. In the second reading every other Latin letter outside ASCII
 * that is not just an accented one (ʒ, œ, ɛ, ı) is a glyph, as it is drawn,
 * rather than the letters it folds to: `Boardʒesh` reads with ʒ for s.
 */
const ALTERNATE_FOLDS: Readonly<Record<string, string>> = { ß: 'b', þ: 'p', '6': 'g', ʋ: 'v' };
const NO_ALTERNATES: Readonly<Record<string, string>> = {};

/** Combining small Latin letters (U+0363 to U+036F) draw the letter they name above another. */
const COMBINING_LETTERS: Readonly<Record<string, string>> = Object.fromEntries(
  Array.from('aeiou' + 'cdhmrtvx', (letter, index) => [String.fromCodePoint(0x0363 + index), letter] as const),
);

const PROTOTYPES: ReadonlyMap<string, string> = new Map(
  Object.entries(UTS39_LATIN_LOOKALIKES).flatMap(([prototype, codePoints]) =>
    codePoints.map((codePoint) => [String.fromCodePoint(codePoint), prototype] as const),
  ),
);

/**
 * Enclosed and regional-indicator letters (🅑, 🆂, 🇧): symbols with no
 * decomposition, each block in a–z order. Circled and squared letters NFKC already turns into letters.
 */
const ENCLOSED_LETTER_BLOCKS = [0x1f150, 0x1f170, 0x1f1e6];

const ASCII = /^\p{ASCII}+$/u;
const ASCII_LETTERS = /^[a-z]+$/;
const LETTER_OR_NUMBER = /^[\p{L}\p{N}]$/u;
const LATIN = /^\p{Script=Latin}$/u;
/** Script-neutral letters and digits (the okina ʻ, ー, ①): they never make a name unsafe on their own. */
const NEUTRAL = /^[\p{Script=Common}\p{Script=Inherited}]$/u;
/** Space, and the braille blank, which draws nothing either. */
const BLANK = /^[\s\u2800]$/u;
const MARK = /^\p{M}$/u;
/**
 * A precomposed Hangul syllable is drawn as one block. NFKD would split it into
 * the jamo it is built from, and jamo such as ㅇ and ㅣ fold to Latin letters,
 * so a syllable is read whole, as a glyph.
 */
const HANGUL_SYLLABLE = /^[\uac00-\ud7a3]$/u;
const ASCII_PUNCTUATION = /^[!-/:-@[-`{-~]$/;
/** Punctuation that separates words: dashes, brackets, quotes, connectors. A dagger or a section sign does not. */
const SEPARATING_PUNCTUATION = /^[\p{Pd}\p{Ps}\p{Pe}\p{Pi}\p{Pf}\p{Pc}]$/u;
/** Characters that draw nothing at all: fillers, joiners, selectors, tags. A name may not contain one. */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;
/** Arabic tatweel only stretches the letters around it, so it is not a letter of its own. */
const TATWEEL = /\u0640/gu;
/** Letters written right to left, and the tatweel that joins them. */
const RIGHT_TO_LEFT = /^[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\u0640]$/u;

/**
 * Scripts a name may mix with Latin letters. Their few letters that look Latin
 * fold (Hebrew vav, Arabic heh, the Indic and Thai zeros, Hangul ㅇ), and every
 * other one is a glyph that can stand in for a letter, so neither can hide a
 * protected name. Chosen for the languages climbers write in; a script not
 * listed here or below is refused rather than guessed at.
 */
export const PARTNER_NAME_SCRIPTS_BESIDE_LATIN = [
  'Arabic',
  'Bengali',
  'Bopomofo',
  'Devanagari',
  'Ethiopic',
  'Gujarati',
  'Gurmukhi',
  'Han',
  'Hangul',
  'Hebrew',
  'Hiragana',
  'Kannada',
  'Katakana',
  'Khmer',
  'Lao',
  'Malayalam',
  'Myanmar',
  'Oriya',
  'Sinhala',
  'Syriac',
  'Tamil',
  'Telugu',
  'Thaana',
  'Thai',
  'Tibetan',
] as const;

/**
 * Scripts with many letters that look Latin. A word may be written in one of
 * them, never mixed with Latin or with each other inside one word.
 */
export const PARTNER_NAME_SCRIPTS_ON_THEIR_OWN = ['Greek', 'Cyrillic', 'Armenian', 'Georgian'] as const;

function scriptPattern(scripts: readonly string[]): RegExp {
  return new RegExp(`^[${scripts.map((script) => `\\p{Script=${script}}`).join('')}]$`, 'u');
}

const BESIDE_LATIN = scriptPattern(PARTNER_NAME_SCRIPTS_BESIDE_LATIN);
const ON_THEIR_OWN = PARTNER_NAME_SCRIPTS_ON_THEIR_OWN.map((script) => ({
  script,
  pattern: scriptPattern([script]),
}));

type Token =
  /**
   * One letter a-z: what a character reads as. `soft` when the character is
   * not Latin (a Greek Ρ read as p, Hebrew ט read as v): it reads as its
   * letter, and may also stand in for another, as a glyph can. `digit` when it
   * was written as a digit (`0` read as o). `pair` when it is the first or
   * second of the two letters an `m`, `w` or `d` is drawn as.
   */
  | {
      readonly kind: 'letter';
      readonly letter: string;
      readonly soft: boolean;
      readonly digit: boolean;
      readonly pair: 'first' | 'second' | null;
    }
  /**
   * A visible character that reads as no letter. It may stand in for one
   * letter, or be passed over. `letterlike` when it is a letter or digit of
   * another script (陈), not a symbol (★).
   */
  | { readonly kind: 'glyph'; readonly letterlike: boolean }
  | { readonly kind: 'space' }
  /** ASCII punctuation and separating punctuation. `apostrophe` for `'` and `’`, which can start a contraction. */
  | { readonly kind: 'punctuation'; readonly apostrophe: boolean }
  /** A capital letter straight after a small one: `TensionTracker`. */
  | { readonly kind: 'case' };

const SYMBOL: Token = { kind: 'glyph', letterlike: false };
const LETTERLIKE: Token = { kind: 'glyph', letterlike: true };
const SPACE: Token = { kind: 'space' };
const PUNCTUATION: Token = { kind: 'punctuation', apostrophe: false };
const APOSTROPHE: Token = { kind: 'punctuation', apostrophe: true };
const CASE: Token = { kind: 'case' };

const DIGIT = /^[0-9]$/;
const APOSTROPHES = /^['\u2019]$/u;

/** `m`, `w` and `d` as the letters they are drawn from, the UTS #39 direction. */
const EXPANDED: Readonly<Record<string, string>> = { m: 'rn', w: 'vv', d: 'cl' };

/** A name's letters, `m` written `rn`, `w` written `vv` and `d` written `cl`, so a match never borrows a letter. */
function letterTokens(letters: string, soft: boolean, digit: boolean): Token[] {
  const tokens: Token[] = [];
  for (const letter of letters) {
    const [first, second] = EXPANDED[letter] ?? [letter];
    if (second === undefined) {
      tokens.push({ kind: 'letter', letter, soft, digit, pair: null });
    } else {
      tokens.push({ kind: 'letter', letter: first, soft, digit, pair: 'first' });
      tokens.push({ kind: 'letter', letter: second, soft, digit, pair: 'second' });
    }
  }
  return tokens;
}

/** ASCII lower-cased, with disguised digits and symbols read as letters, or null when it is not all letters. */
function foldAscii(text: string): string | null {
  let folded = '';
  for (const character of text.toLowerCase()) {
    folded += ASCII_FOLDS[character] ?? character;
  }
  return ASCII_LETTERS.test(folded) ? folded : null;
}

/** One code point, marks already removed: the letters it reads as, or null. */
function foldCodePoint(character: string, alternates: Readonly<Record<string, string>>): string | null {
  const lower = character.toLowerCase();
  const alternate = alternates[lower];
  if (alternate !== undefined) {
    return foldAscii(alternate);
  }
  if (ASCII.test(character)) {
    return foldAscii(character);
  }
  const own = LETTER_FOLDS[lower] ?? FAUX_LATIN[character];
  if (own !== undefined) {
    return foldAscii(own);
  }
  const codePoint = character.codePointAt(0) ?? 0;
  const block = ENCLOSED_LETTER_BLOCKS.find((start) => codePoint >= start && codePoint < start + 26);
  if (block !== undefined) {
    return String.fromCharCode(0x61 + codePoint - block);
  }
  const prototype = PROTOTYPES.get(character) ?? PROTOTYPES.get(lower) ?? PROTOTYPES.get(character.toUpperCase());
  if (prototype === undefined) {
    return null;
  }
  if (ASCII.test(prototype)) {
    return foldAscii(prototype);
  }
  const latin = LETTER_FOLDS[prototype.toLowerCase()];
  return latin === undefined ? null : foldAscii(latin);
}

/** What a piece of a character that reads as no letter is: a space, a word break, or a glyph. */
function unfolded(piece: string): Token {
  if (BLANK.test(piece)) {
    return SPACE;
  }
  if (APOSTROPHES.test(piece)) {
    return APOSTROPHE;
  }
  if (ASCII_PUNCTUATION.test(piece) || SEPARATING_PUNCTUATION.test(piece)) {
    return PUNCTUATION;
  }
  return LETTER_OR_NUMBER.test(piece) ? LETTERLIKE : SYMBOL;
}

/** One character as tokens, and whether every letter or digit in it folded (script-neutral ones aside). */
function foldCharacter(
  character: string,
  alternates: Readonly<Record<string, string>>,
): { tokens: Token[]; complete: boolean } {
  if (HANGUL_SYLLABLE.test(character)) {
    return { tokens: [LETTERLIKE], complete: true };
  }
  const tokens: Token[] = [];
  let complete = true;
  const soft = !ASCII.test(character) && !LATIN.test(character) && !NEUTRAL.test(character);
  for (const piece of character.normalize('NFKD').replace(/\p{M}/gu, '')) {
    const letters = foldCodePoint(piece, alternates);
    const drawnAsGlyph =
      alternates !== NO_ALTERNATES && alternates[piece.toLowerCase()] === undefined && !soft && !ASCII.test(piece);
    if (letters !== null && drawnAsGlyph) {
      tokens.push(LETTERLIKE);
      continue;
    }
    if (letters !== null) {
      tokens.push(...letterTokens(letters, soft, DIGIT.test(piece)));
      continue;
    }
    tokens.push(unfolded(piece));
    if (LETTER_OR_NUMBER.test(piece) && !NEUTRAL.test(piece)) {
      complete = false;
    }
  }
  return { tokens, complete };
}

function tokenize(name: string, alternates: Readonly<Record<string, string>>): Token[] {
  const tokens: Token[] = [];
  let afterSmallLetter = false;
  for (const character of name) {
    if (BLANK.test(character)) {
      tokens.push(SPACE);
      afterSmallLetter = false;
      continue;
    }
    if (MARK.test(character)) {
      const shown = COMBINING_LETTERS[character];
      if (shown !== undefined) {
        tokens.push(...letterTokens(shown, true, false));
        continue;
      }
      // A mark with no letter under it draws a shape of its own: a circle on a space reads as o.
      const last = tokens.at(-1);
      if (last === undefined || last.kind === 'space' || last.kind === 'punctuation') {
        if (last !== undefined) {
          tokens.pop();
        }
        tokens.push(SYMBOL);
      }
      continue;
    }
    const capital = character !== character.toLowerCase();
    if (capital && afterSmallLetter) {
      tokens.push(CASE);
    }
    afterSmallLetter = character !== character.toUpperCase();
    tokens.push(...foldCharacter(character, alternates).tokens);
  }
  return tokens;
}

/**
 * The name as it is displayed when its first strong letter is right to left:
 * runs of left-to-right text in reverse order. `ـseshـBoard` shows as
 * `Boardـseshـ`, so the left-to-right reading has to be checked too. Null for
 * a left-to-right name, whose Latin runs keep their order whatever is between them.
 */
function rightToLeftDisplayOrder(name: string): string | null {
  const characters = Array.from(name);
  const strong = characters.find((character) => RIGHT_TO_LEFT.test(character) || LETTER_OR_NUMBER.test(character));
  if (strong === undefined || !RIGHT_TO_LEFT.test(strong)) {
    return null;
  }
  const directions = characters.map((character) => {
    if (RIGHT_TO_LEFT.test(character)) {
      return 'R';
    } else {
      if (LETTER_OR_NUMBER.test(character)) {
        return 'L';
      } else {
        return 'N';
      }
    }
  });
  // Neutrals between two left-to-right letters stay with them; any other takes the paragraph's direction.
  const resolved = directions.map((direction, index) => {
    if (direction !== 'N') {
      return direction;
    }
    let before: string | undefined;
    for (let earlier = index - 1; earlier >= 0 && before === undefined; earlier -= 1) {
      if (directions[earlier] !== 'N') {
        before = directions[earlier];
      }
    }
    const after = directions.slice(index + 1).find((candidate) => candidate !== 'N');
    return before === 'L' && after === 'L' ? 'L' : 'R';
  });
  const runs: { direction: string; text: string[] }[] = [];
  characters.forEach((character, index) => {
    const run = runs.at(-1);
    if (run && run.direction === resolved[index]) {
      run.text.push(character);
    } else {
      runs.push({ direction: resolved[index], text: [character] });
    }
  });
  return runs
    .reverse()
    .map((run) => (run.direction === 'R' ? run.text.reverse() : run.text).join(''))
    .join('');
}

type Word = readonly Token[];

/**
 * The two ways a name is cut into words; a name is refused if either reading
 * imitates a protected name.
 * - `every-break`: at spaces, punctuation, a capital after a small letter
 *   (`TensionBoard`), and wherever letters meet digits or glyphs
 *   (`Tension2`, `Tension•Board`). A glyph that is a symbol is no word at all.
 * - `spaces`: at spaces only, punctuation dropped, so `Ten-sion` and
 *   `T.e.n.s.i.o.n` are one word; an apostrophe before a contraction's ending
 *   still splits one (`I'll` is `I` and `ll`, never `Ill`).
 * In both, a run of three or more one-character words is joined back into one
 * (`T e n s i o n`, `So i L L`).
 */
type WordSplit = 'every-break' | 'spaces';
const WORD_SPLITS: readonly WordSplit[] = ['every-break', 'spaces'];

/** What follows the apostrophe in `it's`, `I'll`, `I'd`, `I'm`, `we're`, `I've` and `don't`, as tokens spell them. */
const CONTRACTION_ENDINGS: ReadonlySet<string> = new Set(['s', 'll', 'cl', 'rn', 're', 've', 't']);

function startsContraction(tokens: readonly Token[], index: number): boolean {
  if (tokens[index - 1]?.kind !== 'letter') {
    return false;
  }
  let ending = '';
  for (let next = index + 1; next < tokens.length; next += 1) {
    const token = tokens[next];
    if (token.kind !== 'letter') {
      break;
    }
    ending += token.letter;
  }
  return CONTRACTION_ENDINGS.has(ending);
}

function characterClass(token: Token): string {
  if (token.kind === 'letter') {
    return token.digit ? 'digit' : 'letter';
  }
  return token.kind;
}

function isSymbol(token: Token): boolean {
  return token.kind === 'glyph' && !token.letterlike;
}

/** A word of one character: one token, or the two an `m`, `w` or `d` is drawn as. */
function isOneCharacter(word: Word): boolean {
  return (
    word.length === 1 || (word.length === 2 && word.every((token) => token.kind === 'letter' && token.pair !== null))
  );
}

/** Runs of three or more one-character words joined back into one word. */
function joinLetterRuns(words: readonly Word[]): Word[] {
  const joined: Word[] = [];
  let run: Word[] = [];
  const flush = () => {
    if (run.length >= 3) {
      joined.push(run.flat());
    } else {
      joined.push(...run);
    }
    run = [];
  };
  for (const word of words) {
    if (isOneCharacter(word)) {
      run.push(word);
      continue;
    }
    flush();
    joined.push(word);
  }
  flush();
  return joined;
}

function wordsOf(tokens: readonly Token[], split: WordSplit): Word[] {
  const words: Token[][] = [];
  let word: Token[] = [];
  const close = () => {
    if (word.length > 0) {
      words.push(word);
    }
    word = [];
  };
  tokens.forEach((token, index) => {
    if (token.kind === 'space') {
      close();
    } else if (token.kind === 'case') {
      if (split === 'every-break') {
        close();
      }
    } else if (token.kind === 'punctuation') {
      if (split === 'every-break' || (token.apostrophe && startsContraction(tokens, index))) {
        close();
      }
    } else {
      const last = word.at(-1);
      if (split === 'every-break' && last !== undefined && characterClass(last) !== characterClass(token)) {
        close();
      }
      word.push(token);
    }
  });
  close();
  return joinLetterRuns(words).filter((joined) => !joined.every(isSymbol));
}

/**
 * Matching state: which unit of the protected name is next, how far into it (a
 * two-letter unit such as `rn`), how many stand-ins were used, and whether the
 * last token began a pair that stood in for a unit (a Cyrillic `ԁ`, drawn `cl`,
 * standing in for `w`), so the pair's second letter goes with it.
 */
interface MatchState {
  readonly unit: number;
  readonly offset: number;
  readonly standIns: number;
  readonly pairStandsIn: boolean;
}

const START: MatchState = { unit: 0, offset: 0, standIns: 0, pairStandsIn: false };

/**
 * The states one token can lead to. A letter reads as its own letter; a glyph,
 * or a soft letter, may also stand in for one whole unit (`w` included) while
 * stand-ins last; a glyph may be passed over between units.
 */
function advance(
  state: MatchState,
  token: Token,
  units: readonly string[],
  maxStandIns: number,
  mayPassOver: boolean,
): MatchState[] {
  const { unit, offset, standIns } = state;
  if (state.pairStandsIn) {
    return token.kind === 'letter' && token.pair === 'second' ? [{ ...state, pairStandsIn: false }] : [];
  }
  const target = units[unit];
  const next: MatchState[] = [];
  if (token.kind === 'letter' && target !== undefined && token.letter === target[offset]) {
    next.push(
      offset + 1 === target.length
        ? { unit: unit + 1, offset: 0, standIns, pairStandsIn: false }
        : { unit, offset: offset + 1, standIns, pairStandsIn: false },
    );
  }
  const standsIn = token.kind === 'glyph' || (token.kind === 'letter' && token.soft);
  if (standsIn && target !== undefined && offset === 0 && standIns < maxStandIns) {
    const pairStandsIn = token.kind === 'letter' && token.pair === 'first';
    next.push({ unit: unit + 1, offset: 0, standIns: standIns + 1, pairStandsIn });
  }
  if (token.kind === 'glyph' && offset === 0 && mayPassOver) {
    next.push(state);
  }
  return next;
}

function stateKey({ unit, offset, standIns, pairStandsIn }: MatchState): string {
  return `${unit}:${offset}:${standIns}:${pairStandsIn ? 1 : 0}`;
}

/** A state that has read every unit, with nothing half-read. */
function readsWhole(state: MatchState, units: readonly string[]): boolean {
  return state.unit === units.length && state.offset === 0 && !state.pairStandsIn;
}

/** Whether `tokens` hold enough letters to read as `units` at all: every unit not stood in for needs one. */
function hasLettersFor(tokens: readonly Token[], units: readonly string[], maxStandIns: number): boolean {
  let letters = 0;
  for (const token of tokens) {
    if (token.kind === 'letter') {
      letters += 1;
    }
  }
  return letters >= units.length - maxStandIns;
}

/** Fewest stand-ins that make the whole word read as `units`, or Infinity. Glyphs at either end are passed over. */
function standInsForWholeWord(word: Word, units: readonly string[], maxStandIns: number): number {
  if (!hasLettersFor(word, units, maxStandIns)) {
    return Number.POSITIVE_INFINITY;
  }
  let states = new Map<string, MatchState>([[stateKey(START), START]]);
  for (const token of word) {
    const next = new Map<string, MatchState>();
    for (const state of states.values()) {
      for (const reached of advance(state, token, units, maxStandIns, true)) {
        next.set(stateKey(reached), reached);
      }
    }
    states = next;
    if (states.size === 0) {
      return Number.POSITIVE_INFINITY;
    }
  }
  let fewest = Number.POSITIVE_INFINITY;
  for (const state of states.values()) {
    if (readsWhole(state, units)) {
      fewest = Math.min(fewest, state.standIns);
    }
  }
  return fewest;
}

/**
 * Whether `units` read anywhere in the run of letters and glyphs, with at most
 * `maxStandIns` stand-ins. With `startsWord`, a protected name that opens on a
 * two-letter unit (`m`, `w`, `d`) may not begin on a name's own `rn`, `vv` or
 * `cl` inside a word: "Afternoon" holds no "moon". A real `m` may.
 */
function readsAnywhere(
  sequence: Word,
  units: readonly string[],
  maxStandIns: number,
  startsWord?: readonly boolean[],
): boolean {
  if (!hasLettersFor(sequence, units, maxStandIns)) {
    return false;
  }
  const opensOnPair = (units[0]?.length ?? 0) > 1;
  let states = new Map<string, MatchState>();
  for (let index = 0; index < sequence.length; index += 1) {
    const token = sequence[index];
    const mayStart =
      !opensOnPair || startsWord === undefined || token.kind !== 'letter' || token.pair !== null || startsWord[index];
    if (mayStart) {
      states.set(stateKey(START), START);
    }
    const next = new Map<string, MatchState>();
    for (const state of states.values()) {
      // Passing over a glyph before the match starts is the same as starting after it.
      for (const reached of advance(state, token, units, maxStandIns, state.unit > 0)) {
        if (reached.unit === units.length) {
          return true;
        }
        next.set(stateKey(reached), reached);
      }
    }
    states = next;
  }
  return false;
}

/** The positions in `word` where `piece`, read from `from`, can end on a whole unit. */
function endsFrom(word: Word, from: number, piece: NamePiece, passOverLeading: boolean): number[] {
  let states = new Map<string, MatchState>([[stateKey(START), START]]);
  const ends: number[] = [];
  for (let index = from; index < word.length && states.size > 0; index += 1) {
    const next = new Map<string, MatchState>();
    for (const state of states.values()) {
      const mayPassOver = passOverLeading || state.unit > 0;
      for (const reached of advance(state, word[index], piece.units, piece.maxStandIns, mayPassOver)) {
        next.set(stateKey(reached), reached);
      }
    }
    states = next;
    for (const state of states.values()) {
      if (readsWhole(state, piece.units)) {
        ends.push(index + 1);
        break;
      }
    }
  }
  return ends;
}

function readsAsWholeWord(word: Word, piece: NamePiece): boolean {
  return standInsForWholeWord(word, piece.units, piece.maxStandIns) <= piece.maxStandIns;
}

/** A protected name's letters as units, the expanded `rn`, `vv` and `cl` put back together; a glyph is `*`. */
function unitsOf(word: Word): string[] {
  const letters = word.map((token) => (token.kind === 'letter' ? token.letter : '*')).join('');
  return Array.from(
    letters.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd'),
    (letter) => EXPANDED[letter] ?? letter,
  );
}

/** Whether `word` is `target` with one unit added, dropped or changed, or two next to each other swapped. */
function oneEditFrom(word: readonly string[], target: readonly string[]): boolean {
  if (Math.abs(word.length - target.length) > 1) {
    return false;
  }
  const distance = Array.from({ length: word.length + 1 }, (_, row) =>
    Array.from({ length: target.length + 1 }, (_, column) => {
      if (row === 0) {
        return column;
      } else {
        if (column === 0) {
          return row;
        } else {
          return 0;
        }
      }
    }),
  );
  for (let row = 1; row <= word.length; row += 1) {
    for (let column = 1; column <= target.length; column += 1) {
      const change = word[row - 1] === target[column - 1] ? 0 : 1;
      let fewest = Math.min(
        distance[row - 1][column] + 1,
        distance[row][column - 1] + 1,
        distance[row - 1][column - 1] + change,
      );
      const swapped =
        row > 1 && column > 1 && word[row - 1] === target[column - 2] && word[row - 2] === target[column - 1];
      if (swapped) {
        fewest = Math.min(fewest, distance[row - 2][column - 2] + 1);
      }
      distance[row][column] = fewest;
    }
  }
  return distance[word.length][target.length] <= 1;
}

/**
 * Where a protected name may not appear.
 * - `anywhere`: inside any run of letters, spaces and punctuation ignored. For
 *   made-up words: "MyKilterLog", "Board-sesh".
 * - `whole-word`: only as whole words, and run together with a product word.
 *   For a name that is also an ordinary phrase: "So iLL Holds" is refused,
 *   "So I'll Send It" is not.
 * - `brand-word`: a brand that is also an ordinary word (tension, woods). Only
 *   the brand on its own or with filler words ("Tension", "Tension App",
 *   "Official Tension"), or beside or run together with a product word
 *   ("Tension Board", "TensionBoard 2", "Tensionboard"). "Time Under Tension"
 *   and "Alex Woods" are fine.
 */
export type ProtectedNameMatch = 'anywhere' | 'whole-word' | 'brand-word';

export interface ProtectedName {
  readonly term: string;
  readonly match: ProtectedNameMatch;
  /** Also refused one letter off, as a whole word: "Bordsesh", "Moonbord". */
  readonly nearMisses?: boolean;
}

/** The ordinary words the `brand-word` rule reads beside a brand. */
export interface NameRuleWords {
  /** A brand beside one of these, or run together with it, is the product's name: "Tension Board". */
  readonly products: readonly string[];
  /** Words that add nothing to a name: a brand with only these (and numbers) beside it is the brand's own name. */
  readonly fillers: readonly string[];
}

/** One word, compiled: one unit per letter (`m` is `rn`, `w` is `vv` and `d` is `cl`, either way one unit). */
export interface NamePiece {
  readonly units: readonly string[];
  /**
   * Units a glyph or soft letter may stand in for: two, never more than leaves
   * three real letters, and a third of the letters for a name of nine or more.
   */
  readonly maxStandIns: number;
}

export interface CompiledProtectedName extends ProtectedName, NamePiece {
  /** For `whole-word`: the words as written, run together, and run together with each product word. */
  readonly wordForms: readonly (readonly (readonly string[])[])[];
}

export interface CompiledNameRules {
  readonly names: readonly CompiledProtectedName[];
  readonly products: readonly NamePiece[];
  readonly fillers: readonly NamePiece[];
  /** Fillers of two letters or more, which may be run together with a brand ("Mytension"); `s` may not ("Tensions"). */
  readonly joinableFillers: readonly NamePiece[];
}

function standInAllowance(units: number): number {
  return units >= 9 ? Math.floor(units / 3) : Math.max(0, Math.min(2, units - 3));
}

function termWords(term: string): string[][] {
  return wordsOf(tokenize(term.normalize('NFKC'), NO_ALTERNATES), 'spaces').map(unitsOf);
}

function compilePiece(term: string): NamePiece {
  const units = termWords(term).flat();
  return { units, maxStandIns: standInAllowance(units.length) };
}

export function compileNameRules(names: readonly ProtectedName[], words: NameRuleWords): CompiledNameRules {
  const products = words.products.map(compilePiece);
  const fillers = words.fillers.map(compilePiece);
  return {
    names: names.map((name) => {
      const nameWords = termWords(name.term);
      const units = nameWords.flat();
      if (name.match === 'brand-word' && nameWords.length !== 1) {
        throw new Error(`"${name.term}" has ${nameWords.length} words; a brand-word name is one word.`);
      }
      const runTogether = [units, ...products.map((product) => [...units, ...product.units])];
      return {
        ...name,
        units,
        maxStandIns: standInAllowance(units.length),
        wordForms: [...(nameWords.length > 1 ? [nameWords] : []), ...runTogether.map((form) => [form])],
      };
    }),
    products,
    fillers,
    joinableFillers: fillers.filter((filler) => filler.units.length >= 2),
  };
}

function readsAsWholeWords(words: readonly Word[], name: CompiledProtectedName): boolean {
  for (const form of name.wordForms) {
    for (let start = 0; start + form.length <= words.length; start += 1) {
      let standIns = 0;
      for (let offset = 0; offset < form.length && standIns <= name.maxStandIns; offset += 1) {
        standIns += standInsForWholeWord(words[start + offset], form[offset], name.maxStandIns - standIns);
      }
      if (standIns <= name.maxStandIns) {
        return true;
      }
    }
  }
  return false;
}

/**
 * How one word reads as `brand`: the brand alone or run together with a filler
 * (`Mytension`, `Tensionapp`): 'brand'; run together with a product word
 * (`Tensionboard`, `Boardtension`, `Mytensionboardapp`): 'product'; or null.
 * A run-together word is at most a filler or product word, the brand, a
 * product word, then a filler.
 */
function brandReading(word: Word, brand: CompiledProtectedName, rules: CompiledNameRules): 'brand' | 'product' | null {
  if (!readsAnywhere(word, brand.units, brand.maxStandIns)) {
    return null;
  }
  const length = word.length;
  const fillsTheRest = (from: number) =>
    rules.joinableFillers.some((filler) => endsFrom(word, from, filler, false).includes(length));
  const starts: [number, boolean][] = [[0, false]];
  for (const filler of rules.joinableFillers) {
    for (const end of endsFrom(word, 0, filler, true)) {
      starts.push([end, false]);
    }
  }
  for (const product of rules.products) {
    for (const end of endsFrom(word, 0, product, true)) {
      starts.push([end, true]);
    }
  }
  let reading: 'brand' | null = null;
  for (const [start, afterProduct] of starts) {
    for (const end of endsFrom(word, start, brand, start === 0)) {
      const productFollows = rules.products.some((product) =>
        endsFrom(word, end, product, false).some((after) => after === length || fillsTheRest(after)),
      );
      if (productFollows) {
        return 'product';
      }
      if (end === length || fillsTheRest(end)) {
        if (afterProduct) {
          return 'product';
        }
        reading = 'brand';
      }
    }
  }
  return reading;
}

/**
 * The `brand-word` name the words imitate, or null: a word that is a brand run
 * together with a product word; a brand beside a product word; or a name whose
 * every word is a brand, a filler, a product word or a number.
 */
function brandWordImitation(words: readonly Word[], rules: CompiledNameRules): CompiledProtectedName | null {
  const brands = rules.names.filter((name) => name.match === 'brand-word');
  const readings = words.map((word) => {
    for (const brand of brands) {
      const reading = brandReading(word, brand, rules);
      if (reading !== null) {
        return { brand, product: reading === 'product' };
      }
    }
    return null;
  });
  const first = readings.find((reading) => reading !== null);
  if (first === undefined || first === null) {
    return null;
  }
  const isProduct = (word: Word | undefined) =>
    word !== undefined && rules.products.some((product) => readsAsWholeWord(word, product));
  for (const [index, reading] of readings.entries()) {
    if (reading === null) {
      continue;
    }
    if (reading.product || isProduct(words[index - 1]) || isProduct(words[index + 1])) {
      return reading.brand;
    }
  }
  const saysNothingElse = words.every(
    (word, index) =>
      readings[index] !== null ||
      word.every((token) => token.kind === 'letter' && token.digit) ||
      isProduct(word) ||
      rules.fillers.some((filler) => readsAsWholeWord(word, filler)),
  );
  return saysNothingElse ? first.brand : null;
}

/** The letters and glyphs of a reading, and which of them begin a word (after a space, punctuation, case change or glyph). */
function lettersAndGlyphs(tokens: readonly Token[]): { sequence: Token[]; startsWord: boolean[] } {
  const sequence: Token[] = [];
  const startsWord: boolean[] = [];
  let previous: Token | undefined;
  for (const token of tokens) {
    if (token.kind === 'letter' || token.kind === 'glyph') {
      sequence.push(token);
      startsWord.push(previous?.kind !== 'letter');
    }
    previous = token;
  }
  return { sequence, startsWord };
}

function imitationIn(tokens: readonly Token[], rules: CompiledNameRules): CompiledProtectedName | null {
  const { sequence, startsWord } = lettersAndGlyphs(tokens);
  for (const name of rules.names) {
    if (name.match === 'anywhere' && readsAnywhere(sequence, name.units, name.maxStandIns, startsWord)) {
      return name;
    }
  }
  for (const split of WORD_SPLITS) {
    const words = wordsOf(tokens, split);
    for (const name of rules.names) {
      if (name.match === 'whole-word' && readsAsWholeWords(words, name)) {
        return name;
      }
      if (name.nearMisses && words.some((word) => oneEditFrom(unitsOf(word), name.units))) {
        return name;
      }
    }
    const brand = brandWordImitation(words, rules);
    if (brand !== null) {
      return brand;
    }
  }
  return null;
}

/**
 * The protected name `name` imitates, read every way it can be read (each
 * character's second reading, and display order for a right-to-left name), or
 * null. `name` is the cleaned name: NFKC, trimmed, spaces collapsed.
 */
export function partnerNameImitation(name: string, rules: CompiledNameRules): CompiledProtectedName | null {
  const displayed = rightToLeftDisplayOrder(name);
  const readings: Token[][] = [];
  for (const text of [name, ...(displayed === null ? [] : [displayed])]) {
    for (const alternates of [NO_ALTERNATES, ALTERNATE_FOLDS]) {
      const tokens = tokenize(text, alternates);
      // Most names read the same every way; each different reading is checked once.
      if (!readings.some((reading) => sameTokens(reading, tokens))) {
        readings.push(tokens);
      }
    }
  }
  for (const tokens of readings) {
    const imitated = imitationIn(tokens, rules);
    if (imitated !== null) {
      return imitated;
    }
  }
  return null;
}

function sameToken(left: Token, right: Token): boolean {
  if (left.kind !== right.kind) {
    return false;
  }
  if (left.kind === 'letter' && right.kind === 'letter') {
    return (
      left.letter === right.letter && left.soft === right.soft && left.digit === right.digit && left.pair === right.pair
    );
  }
  if (left.kind === 'glyph' && right.kind === 'glyph') {
    return left.letterlike === right.letterlike;
  }
  if (left.kind === 'punctuation' && right.kind === 'punctuation') {
    return left.apostrophe === right.apostrophe;
  }
  return true;
}

function sameTokens(left: readonly Token[], right: readonly Token[]): boolean {
  return left.length === right.length && left.every((token, index) => sameToken(token, right[index]));
}

export type PartnerNameLetterProblem =
  /** A character that draws nothing: a filler, joiner, selector or tag. */
  | { kind: 'invisible' }
  /** No visible letter or digit at all. */
  | { kind: 'blank' }
  /** A Latin letter that reads as no ASCII letter, or a letter from a script not on either list. */
  | { kind: 'unsupported'; character: string }
  /** One word with Latin, Greek, Cyrillic, Armenian or Georgian letters together. */
  | { kind: 'mixed' };

/**
 * Null when every character may appear in a name: nothing invisible, at least
 * one visible letter or digit, every letter a Latin one that folds to ASCII, a
 * script-neutral one, one from `PARTNER_NAME_SCRIPTS_BESIDE_LATIN`, or one from
 * `PARTNER_NAME_SCRIPTS_ON_THEIR_OWN`, and no word mixing two of Latin and those four.
 */
export function partnerNameLetterProblem(name: string): PartnerNameLetterProblem | null {
  if (INVISIBLE.test(name)) {
    return { kind: 'invisible' };
  }
  if (!/[\p{L}\p{N}]/u.test(name.replace(TATWEEL, ''))) {
    return { kind: 'blank' };
  }
  let scripts = new Set<string>();
  let mixed = false;
  for (const character of name) {
    if (BLANK.test(character) || ASCII_PUNCTUATION.test(character) || /^\p{P}$/u.test(character)) {
      scripts = new Set();
      continue;
    }
    if (!LETTER_OR_NUMBER.test(character) || NEUTRAL.test(character) || BESIDE_LATIN.test(character)) {
      continue;
    }
    if (LATIN.test(character)) {
      if (!foldCharacter(character, NO_ALTERNATES).complete) {
        return { kind: 'unsupported', character };
      }
      scripts.add('Latin');
    } else {
      const own = ON_THEIR_OWN.find(({ pattern }) => pattern.test(character));
      if (!own) {
        return { kind: 'unsupported', character };
      }
      scripts.add(own.script);
    }
    if (scripts.size > 1) {
      mixed = true;
    }
  }
  return mixed ? { kind: 'mixed' } : null;
}
