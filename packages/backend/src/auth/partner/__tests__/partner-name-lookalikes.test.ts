import { describe, expect, it } from 'vite-plus/test';
import {
  latinPrototype,
  lookalikeTableDigest,
  lookalikesByPrototype,
} from '../../../scripts/generate-partner-name-lookalikes';
import { UTS39_LATIN_LOOKALIKES, UTS39_LATIN_LOOKALIKES_SHA256 } from '../name-lookalike-table';
import {
  compileNameRules,
  partnerNameImitation,
  partnerNameLetterProblem,
  type ProtectedName,
} from '../name-lookalikes';

describe('the lookalike table generator', () => {
  const sample = [
    '# confusables.txt sample',
    'A4D0 ;\t0042 ;\tMA\t# ( ꓐ → B ) LISU LETTER BA → LATIN CAPITAL LETTER B',
    '043A ;\t0138 ;\tMA\t# ( к → ĸ ) CYRILLIC SMALL LETTER KA → LATIN SMALL LETTER KRA',
    '00E9 ;\t0065 0301 ;\tMA\t# ( é → é ) already folds by NFKD',
    '0031 ;\t006C ;\tMA\t# ( 1 → l ) ASCII sources are left to the rules',
    '0301 ;\t0300 ;\tMA\t# a combining mark',
    '30ED ;\t53E3 ;\tMA\t# ( ロ → 口 ) a prototype outside Latin',
  ].join('\n');

  it('keeps non-ASCII letters whose prototype is ASCII or one Latin letter, and nothing else', () => {
    expect(Object.fromEntries(lookalikesByPrototype(sample))).toEqual({ b: [0xa4d0], ĸ: [0x043a] });
  });

  it('reads a prototype with its accents removed', () => {
    expect(latinPrototype('O')).toBe('o');
    expect(latinPrototype('rn')).toBe('rn');
    expect(latinPrototype('ĸ')).toBe('ĸ');
    expect(latinPrototype('口')).toBeNull();
  });

  it('committed the table the script wrote, unedited', () => {
    // The script records this digest with the table; a hand edit that skips the script changes one and not the other.
    expect(lookalikeTableDigest(UTS39_LATIN_LOOKALIKES)).toBe(UTS39_LATIN_LOOKALIKES_SHA256);
  });

  it('committed a table that knows the lookalikes the rules rely on', () => {
    expect(UTS39_LATIN_LOOKALIKES.b).toContain(0xa4d0); // Lisu ꓐ
    expect(UTS39_LATIN_LOOKALIKES.k).toContain(0x2c94); // Coptic Ⲕ
    expect(UTS39_LATIN_LOOKALIKES.o).toContain(0x09e6); // Bengali zero
    expect(UTS39_LATIN_LOOKALIKES['ĸ']).toContain(0x043a); // Cyrillic к
  });
});

describe('protected name matching', () => {
  const words = { products: ['Board', 'Climbing'], fillers: ['the', 'app', 's'] };
  const kilter: ProtectedName = { term: 'Kilter', match: 'anywhere' };
  const tension: ProtectedName = { term: 'Tension', match: 'brand-word' };
  const soIll: ProtectedName = { term: 'So iLL', match: 'whole-word' };
  const woods: ProtectedName = { term: 'Woods', match: 'brand-word' };
  const boardsesh: ProtectedName = { term: 'Boardsesh', match: 'anywhere', nearMisses: true };
  const reads = (name: string, ...names: ProtectedName[]) =>
    partnerNameImitation(name, compileNameRules(names, words))?.term ?? null;

  it('compiles a protected name to one unit per letter, m, w and d included', () => {
    const [compiledWoods, compiledSoIll, compiledKilter, compiledBoardsesh] = compileNameRules(
      [woods, soIll, kilter, boardsesh],
      words,
    ).names;
    expect(compiledWoods.units).toEqual(['vv', 'o', 'o', 'cl', 's']);
    expect(compiledSoIll.wordForms).toEqual([
      [
        ['s', 'o'],
        ['l', 'l', 'l'],
      ],
      [['s', 'o', 'l', 'l', 'l']],
      [['s', 'o', 'l', 'l', 'l', 'b', 'o', 'a', 'r', 'cl']],
      [['s', 'o', 'l', 'l', 'l', 'cl', 'l', 'rn', 'b', 'l', 'n', 'g']],
    ]);
    expect(compiledKilter.maxStandIns).toBe(2);
    // Nine letters or more: a third of them.
    expect(compiledBoardsesh.maxStandIns).toBe(3);
  });

  it('refuses a brand-word name with more than one word', () => {
    expect(() => compileNameRules([{ term: 'Tension Board', match: 'brand-word' }], words)).toThrow(/one word/);
  });

  it('lets a glyph stand in for a letter, or be passed over, but never match on glyphs alone', () => {
    expect(reads('K\u{5DE5}lter', kilter)).toBe('Kilter'); // 工 for i
    expect(reads('Kil\u{2020}er', kilter)).toBe('Kilter'); // a dagger for t
    expect(reads('Kil\u{00B7}ter', kilter)).toBe('Kilter'); // a middle dot passed over
    expect(reads('\u{1F9D7}\u{1F9D7}\u{1F9D7}ter', kilter)).toBeNull();
    expect(reads('K\u{2020}\u{2020}\u{2020}er', kilter)).toBeNull();
  });

  it('reads a brand-word name alone, with filler words, or beside a product word', () => {
    expect(reads('Tension', tension)).toBe('Tension');
    expect(reads('The Tension App', tension)).toBe('Tension');
    expect(reads('Tension Board', tension)).toBe('Tension');
    expect(reads('TensionBoard 2', tension)).toBe('Tension');
    expect(reads('Tensionboard', tension)).toBe('Tension');
    expect(reads('Tension\u{2022}Board', tension)).toBe('Tension'); // a bullet between
    expect(reads('Ten-sion', tension)).toBe('Tension');
    expect(reads('Tension Tracker', tension)).toBeNull();
    expect(reads('Time Under Tension', tension)).toBeNull();
    expect(reads('Extension Tracker', tension)).toBeNull();
    expect(reads('Hypertension', tension)).toBeNull();
    expect(reads('Tensions', tension)).toBeNull();
    expect(reads('Redwoods', woods)).toBeNull();
    expect(reads('Tension Woods', tension, woods)).toBe('Tension');
  });

  it('reads a whole-word name only as whole words, never inside a contraction', () => {
    expect(reads('SoiLL Training', soIll)).toBe('So iLL');
    expect(reads('Soillboard', soIll)).toBe('So iLL');
    expect(reads('Soil Lab', soIll)).toBeNull();
    expect(reads("So I'll Send It", soIll)).toBeNull();
  });

  it('reads a near miss of a long name as a whole word', () => {
    expect(reads('Bordsesh', boardsesh)).toBe('Boardsesh');
    expect(reads('Boarsdesh Log', boardsesh)).toBe('Boardsesh');
    expect(reads('Board Sessions', boardsesh)).toBeNull();
    expect(reads('Kiltr', kilter)).toBeNull();
  });

  it('reads a right-to-left name in the order it is shown', () => {
    expect(reads('\u{0640}sesh\u{0640}Board', boardsesh)).toBe('Boardsesh');
  });

  it('accepts an all-Greek name, words in different scripts, and refuses Greek inside a Latin word', () => {
    expect(partnerNameLetterProblem('Ξενία')).toBeNull();
    expect(partnerNameLetterProblem('Ξενία Labs')).toBeNull();
    expect(partnerNameLetterProblem('Ξενlα')).toEqual({ kind: 'mixed' });
    expect(partnerNameLetterProblem('Crimp 部 Log')).toBeNull();
  });

  it('refuses invisible characters and names with nothing to see', () => {
    expect(partnerNameLetterProblem('Crimp\u{3164}Lab')).toEqual({ kind: 'invisible' });
    expect(partnerNameLetterProblem('\u{0640}\u{0640}\u{0640}')).toEqual({ kind: 'blank' });
  });
});
