import { describe, expect, it } from 'vitest';
import { showsClimbTitle, titleToCheck } from '../visible-climb-name';

describe('a caption of the chosen climb', () => {
  it.each<[string, string[]]>([
    ['Deja vu', ['Déjà vu V6']],
    ['Déjà vu', ['“DEJA VU”']],
    ['Fried cookies', ['FRIED', 'COOKIES']],
    ['It’s provocative', ['"Its Provocative" V8 @ 40° on the Kilter Board']],
    ['Not sandbagged v2 🗿', ['"not sandbagged v2 g) " V9 @ 50°']],
    ['Version v2', ['Version v2 V9']],
    ['Double trouble', ['V10 Double Trouble']],
    ['Chalk', ['Chalk', 'V5']],
    ['Chalk', ['Chalk @ 45°']],
    ['Again and again', ['v10 7c+ "again and again" @ 55°']],
  ])('recognizes %s with its own wording', (name, lines) => {
    expect(showsClimbTitle(titleToCheck(name)!, lines)).toBe(true);
  });

  it.each([
    '',
    '？？？',
    'a',
    'IT',
    '7a+',
    'V11',
    'Unknown Climb',
    'Kilter Board',
    'MoonBoard',
    'Tension Board 2',
    'Lemur',
    'Reels',
  ])('skips weak names and labels like "%s" before opening a frame', (name) => expect(titleToCheck(name)).toBeNull());

  it.each<[string, string[]]>([
    ['Fried cookies', ['Kilter Board', 'Try my fried cookies tonight']],
    ['Fried cookies', ['@fried_cookies']],
    ['Fried cookies', ['https://fried-cookies']],
    ['Fried cookies', ['Melted cookies V4']],
    ['Fried cookies', ['“Fried cookies 2” V9']],
    ['Not sandbagged', ['Not sandbagged v2 V9']],
    ['Not sandbagged', ['Not sandbagged v2', 'V9']],
    ['Chalk', ['Chalk', 'Climbing gym']],
    ['Chalk', ['Friends', 'Chalk']],
    ['Fried cookies', []],
  ])('leaves %s alone when the text is unrelated or ambiguous', (name, lines) => {
    expect(showsClimbTitle(titleToCheck(name)!, lines)).toBe(false);
  });
});
