import { describe, it, expect } from 'vitest';
import { formatBoardLine, formatBoardLines, pinFamily, pinLetters, type BoardLine } from '../card-model';
import { renderSegments, type Translate } from '../copy-keys';
import { board } from './fixtures';

/** An English stand-in for a client's catalog, enough to read lines in assertions. */
const english: Translate = (key, params = {}) => {
  const words: Record<string, string> = {
    'board.adjustable': 'adjustable',
    'board.fixedAt': `fixed at ${params.angle}°`,
    'board.fixed': 'fixed angle',
    'board.notConfirmed': 'setup not confirmed',
    'board.count': `${params.count} boards`,
    'row.moreBoards': `+${params.count} more boards`,
  };
  return words[key] ?? key;
};

const read = (line: BoardLine) => renderSegments([{ text: line.label }, ...line.qualifiers], english);

describe('formatBoardLine: what each setup source may say (verdict §4.1)', () => {
  it.each([
    ['a Kilter import', board('kilter', 'k', { layoutId: 1, sizeId: 10 }), 'Kilter Original 12×12 with kickboard'],
    ['a person on Boardsesh', board('kilter', 'o', { layoutId: 8, sizeId: 21 }), 'Kilter Homewall 10×10'],
    [
      'an adjustable crawled wall',
      board('tension', 'a', { layoutId: 10, sizeId: 6, angleState: 'adjustable' }),
      'Tension Mirror 12×12 · adjustable',
    ],
    [
      'a fixed crawled wall',
      board('tension', 'a', { layoutId: 10, sizeId: 7, angleState: 'fixed', fixedAngle: 45 }),
      'Tension Mirror 10×12 · fixed at 45°',
    ],
    ['an Aurora default', board('tension', 'd'), 'Tension · setup not confirmed'],
    ['a MoonBoard sync', board('moonboard', 'm'), 'MoonBoard · setup not confirmed'],
    ['a board from your own gyms', board('woods', null), 'Woods · setup not confirmed'],
    ['a confirmed setup this client cannot name', board('kilter', 'k', { layoutId: 999, sizeId: 999 }), 'Kilter'],
  ])('%s', (_source, input, expected) => {
    expect(read(formatBoardLine(input))).toBe(expected);
  });

  it.each([null, 0, -5])('says "fixed angle" without a number for a fixed angle of %s', (fixedAngle) => {
    const crawled = board('tension', 'a', { layoutId: 10, sizeId: 6, angleState: 'fixed' });
    const line = read(formatBoardLine({ ...crawled, fixedAngle }));
    expect(line).toBe('Tension Mirror 12×12 · fixed angle');
  });

  it('never prints a degree number for a confirmed but uncrawled board', () => {
    const imported = { ...board('kilter', 'k'), angleState: 'fixed' as const, fixedAngle: 40 };
    expect(read(formatBoardLine(imported))).not.toContain('°');
  });
});

describe('formatBoardLines', () => {
  it('collapses identical boards and orders brands Kilter, Tension, MoonBoard', () => {
    const { lines, more } = formatBoardLines([board('moonboard', 'm'), board('kilter', 'k'), board('kilter', 'k')]);
    expect(lines.map(read)).toEqual([
      'Kilter Original 12×12 with kickboard · 2 boards',
      'MoonBoard · setup not confirmed',
    ]);
    expect(lines[0].count).toBe(2);
    expect(more).toBeNull();
  });

  it('shows two lines, then counts the boards left over', () => {
    const { lines, more } = formatBoardLines([
      board('kilter', 'k'),
      board('tension', 'd'),
      board('moonboard', 'm'),
      board('moonboard', 'm'),
      board('decoy', 'o', { layoutId: 0, sizeId: 0 }),
    ]);
    expect(lines.map(read)).toEqual(['Kilter Original 12×12 with kickboard', 'Tension · setup not confirmed']);
    expect(more && english(more.key, { count: Number(more.params?.count) })).toBe('+3 more boards');
  });

  it('puts a confirmed setup before an unconfirmed one of the same brand', () => {
    const { lines } = formatBoardLines([board('kilter', 'd'), board('kilter', 'k')]);
    expect(lines.map((line) => line.confirmed)).toEqual([true, false]);
  });
});

describe('pinLetters', () => {
  it.each([
    [['kilter'], 'K'],
    [['tension', 'kilter'], 'KT'],
    [['kilter', 'tension', 'moonboard'], 'KTM'],
    [['moonboard', 'tension'], 'TM'],
    [['kilter', 'grasshopper'], 'K+'],
    [['kilter', 'tension', 'decoy'], 'KT+'],
    [['kilter', 'tension', 'moonboard', 'decoy'], 'KT+'],
    [['touchstone'], 'TS'],
    [['grasshopper'], 'G'],
    [['decoy'], 'D'],
    [['soill'], 'S'],
    [['quantum'], 'Q'],
    [['woods'], 'W'],
    [['touchstone', 'decoy'], 'D+'],
    [['a-board-from-next-year'], '+'],
    [[], ''],
  ])('%j → %s', (boardTypes, expected) => {
    expect(pinLetters(boardTypes)).toBe(expected);
    expect(pinLetters(boardTypes).length).toBeLessThanOrEqual(3);
  });
});

describe('pinFamily', () => {
  it('takes the first of Kilter, Tension, MoonBoard, else the long tail', () => {
    expect(pinFamily(['moonboard', 'kilter'])).toBe('kilter');
    expect(pinFamily(['moonboard', 'tension'])).toBe('tension');
    expect(pinFamily(['moonboard', 'woods'])).toBe('moonboard');
    expect(pinFamily(['woods'])).toBe('other');
    expect(pinFamily([])).toBe('other');
  });
});
