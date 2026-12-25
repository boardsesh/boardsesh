import { describe, expect, it } from 'vitest';
import { piecesOf, withTime } from '../comment-times';

const links = (body: string, seconds: number | null) =>
  piecesOf(body, seconds)
    .filter((piece) => piece.seconds !== null)
    .map((piece) => [piece.text, piece.seconds]);

describe('piecesOf', () => {
  it('finds the times, and keeps every letter around them', () => {
    const body = '0:07 left foot, then 1:02!';
    expect(links(body, 90)).toEqual([
      ['0:07', 7],
      ['1:02', 62],
    ]);
    expect(
      piecesOf(body, 90)
        .map(({ text }) => text)
        .join(''),
    ).toBe(body);
  });

  it('leaves a time that the video does not have', () => {
    expect(links('see you at 18:30, 0:20 is the crux', 21)).toEqual([['0:20', 20]]);
    expect(links('0:22', 21)).toEqual([]);
    expect(links('0:21', 21)).toEqual([['0:21', 21]]);
  });

  it('leaves what is no time', () => {
    expect(links('1:02:03 and 10:075 and 0:7 and 3:75 and 12.0:07', 9000)).toEqual([]);
  });

  it('links nothing where there is no video', () => {
    expect(piecesOf('0:07 left foot', null)).toEqual([{ text: '0:07 left foot', seconds: null }]);
    expect(piecesOf('', 20)).toEqual([]);
  });
});

describe('withTime', () => {
  it('leaves room to go on typing', () => {
    expect(withTime('', '0:07')).toBe('0:07 ');
    expect(withTime('Left foot', '0:07')).toBe('Left foot 0:07 ');
    expect(withTime('Left foot ', '0:07')).toBe('Left foot 0:07 ');
  });
});
