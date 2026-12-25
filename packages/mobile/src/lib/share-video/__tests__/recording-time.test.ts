import { describe, expect, it } from 'vitest';
import { parseWrittenDate, recordingTime } from '../recording-time';

const ARRIVED = Date.UTC(2026, 11, 24, 20, 0, 0);
const FILMED = Date.UTC(2026, 11, 24, 17, 33, 12);
const SECONDS_TO_1970 = 2_082_844_800;

const numbers = (...values: number[]) =>
  values.flatMap((value) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
const letters = (text: string) => Array.from(text, (letter) => letter.charCodeAt(0));
const box = (name: string | number[], ...inside: number[][]) => {
  const content = inside.flat();
  return [...numbers(content.length + 8), ...(typeof name === 'string' ? letters(name) : name), ...content];
};
/** The same, for one that is too long for the short way to write a length. */
const longBox = (name: string, inside: number[]) => [
  ...numbers(1),
  ...letters(name),
  ...numbers(0, inside.length + 16),
  ...inside,
];

const mvhd = (madeMs: number) => box('mvhd', numbers(0, madeMs / 1000 + SECONDS_TO_1970, 0));
const wideMvhd = (madeMs: number) => box('mvhd', [...numbers(1 << 24, 0, madeMs / 1000 + SECONDS_TO_1970)]);
const CREATED = 'com.apple.quicktime.creationdate';
const meta = (written: string, { isMp4 = false } = {}) => {
  const names = ['com.apple.quicktime.make', CREATED];
  const keys = box('keys', numbers(0, names.length), ...names.map((name) => box('mdta', letters(name))));
  const value = (text: string) => box('data', numbers(1, 0), letters(text));
  const values = box('ilst', box(numbers(1), value('Apple')), box(numbers(2), value(written)));
  return box('meta', isMp4 ? numbers(0) : [], box('hdlr', numbers(0)), keys, values);
};
const FOOTAGE = Array.from({ length: 5_000 }, () => 7);
const film = (...moov: number[][]) =>
  Uint8Array.from([...box('ftyp', letters('qt  ')), ...longBox('mdat', FOOTAGE), ...box('moov', ...moov)]);

const timeOf = (file: Uint8Array, reads: number[] = []) =>
  recordingTime(
    async (offset, length) => {
      reads.push(length);
      return file.slice(offset, offset + length);
    },
    file.length,
    ARRIVED,
  );

describe('recordingTime', () => {
  it.each([
    ['a MOV', meta('2026-12-24T18:33:12+0100')],
    ['an MP4', meta('2026-12-24T18:33:12+0100', { isMp4: true })],
  ])('is when the camera started, in its own time zone, for %s', async (_kind, written) => {
    // The export was made a day later.
    expect(await timeOf(film(mvhd(ARRIVED - 60_000), written))).toBe(FILMED);
  });

  it.each([
    ['short', mvhd],
    ['long', wideMvhd],
  ])('is when the file was made without one, written the %s way', async (_way, header) => {
    expect(await timeOf(film(header(FILMED)))).toBe(FILMED);
  });

  it('reads the headers, and none of the footage', async () => {
    const reads: number[] = [];
    await timeOf(film(mvhd(FILMED), meta('2026-12-24T18:33:12+0100')), reads);
    expect(Math.max(...reads)).toBeLessThan(200);
    expect(reads.length).toBeLessThan(30);
  });

  it.each([
    ['a file made for this share', film(mvhd(ARRIVED - 30_000))],
    ['a camera that was never set', film(mvhd(Date.UTC(2000, 0, 1)))],
    ['a date still to come', film(mvhd(ARRIVED + 3_600_000))],
    ['a file without an index', Uint8Array.from(box('ftyp', letters('qt  ')))],
    ['a file that is not a video', Uint8Array.from(letters('not a video at all, only words'))],
    ['an empty file', new Uint8Array()],
    ['a box of no length', Uint8Array.from([...numbers(4), ...letters('free'), ...numbers(0, 0)])],
  ])('does not say for %s', async (_what, file) => {
    expect(await timeOf(file)).toBeNull();
  });

  it('goes by the file when what the camera wrote makes no sense', async () => {
    expect(await timeOf(film(mvhd(FILMED), meta('yesterday')))).toBe(FILMED);
  });
});

describe('parseWrittenDate', () => {
  it.each([
    ['2026-12-24T18:33:12+0100', FILMED],
    ['2026-12-24T18:33:12+01:00', FILMED],
    ['2026-12-24T12:33:12-0500', FILMED],
    ['2026-12-24T23:03:12+0530', FILMED],
    ['2026-12-24T17:33:12Z', FILMED],
    ['2026-12-24T17:33:12.250Z', FILMED],
  ])('reads %s', (written, moment) => {
    expect(parseWrittenDate(written)).toBe(moment);
  });

  // Without a zone it could be half a day off, which is worse than nothing.
  it.each(['2026-12-24T18:33:12', '2026-12-24', ''])('does not guess at "%s"', (written) => {
    expect(parseWrittenDate(written)).toBeNull();
  });
});
