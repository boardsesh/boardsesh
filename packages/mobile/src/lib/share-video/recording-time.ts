// When a video was filmed, from the file itself. The player does not say, and the phone's library only
// tells apps that may look through all of its photos.
//
// An MP4 or a MOV is a tree of boxes: a length, a four-letter name, and what is in it. Only the headers
// are read, plus the few that hold a date, so a file of 250 MB costs about ten short reads. Cameras put
// the index (`moov`) behind the footage, so it can be anywhere in the file.

/** Reads part of the file. Shorter than asked for at the end of it. */
export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

/** What is in a box, without its header. */
type Box = { start: number; end: number };

/** From 1904, where QuickTime starts counting, to 1970. */
const EPOCH_GAP_SECONDS = 2_082_844_800;
/** Before phones filmed boards. A camera that was never set starts at 1904, 1970, 1980 or 2000. */
const NOT_BEFORE_MS = Date.UTC(2010, 0, 1);
/** The clock of the camera can be ahead of this phone's. */
const AHEAD_MS = 5 * 60_000;
/** An app that makes a new file for the share dates it now. Within this, the date says nothing about the climb. */
const JUST_MADE_MS = 3 * 60_000;

/** Damaged files can send us in circles, and a video has a handful of boxes on each level. */
const MOST_BOXES = 100;
const LARGEST_KEYS = 64 * 1024;

const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The first box of this name between two places in the file, as far as the ones before it make sense. */
async function find(read: ReadBytes, { start, end }: Box, name: string): Promise<Box | null> {
  let at = start;
  for (let count = 0; count < MOST_BOXES && at + 8 <= end; count += 1) {
    const header = await read(at, 16);
    if (header.length < 8) {
      return null;
    }
    const view = viewOf(header);
    let length = view.getUint32(0);
    let headerLength = 8;
    if (length === 1 && header.length === 16) {
      length = view.getUint32(8) * 2 ** 32 + view.getUint32(12);
      headerLength = 16;
    } else if (length === 0) {
      // The last one, up to the end.
      length = end - at;
    }
    if (length < headerLength) {
      return null;
    }
    if (text(header.subarray(4, 8)) === name) {
      return { start: at + headerLength, end: Math.min(at + length, end) };
    }
    at += length;
  }
  return null;
}

/** "2026-12-24T18:33:12+0100". Not every engine reads an offset without a colon. */
export function parseWrittenDate(written: string): number | null {
  const match = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:Z|([+-])(\d\d):?(\d\d))$/.exec(written.trim());
  if (!match) {
    return null;
  }
  const [year, month, day, hours, minutes, seconds] = match.slice(1, 7).map(Number);
  const [sign, offsetHours = '0', offsetMinutes = '0'] = match.slice(7);
  const offset = (Number(offsetHours) * 60 + Number(offsetMinutes)) * 60_000;
  return Date.UTC(year, month - 1, day, hours, minutes, seconds) - (sign === '-' ? -offset : offset);
}

/**
 * What the iPhone's camera wrote: when it started filming, with the time zone. It survives an export, unlike
 * the date in `mvhd`. The names are in one list (`keys`), and the values are numbered after it (`ilst`).
 */
async function writtenDate(read: ReadBytes, moov: Box): Promise<number | null> {
  const meta = await find(read, moov, 'meta');
  if (!meta) {
    return null;
  }
  // In an MP4 four bytes come before the boxes in here. In a MOV they start right away.
  const isPlain = text((await read(meta.start, 8)).subarray(4)) === 'hdlr';
  const inside = { start: meta.start + (isPlain ? 0 : 4), end: meta.end };
  const keys = await find(read, inside, 'keys');
  const values = await find(read, inside, 'ilst');
  if (!keys || !values || keys.end - keys.start > LARGEST_KEYS) {
    return null;
  }
  const list = await read(keys.start, keys.end - keys.start);
  const view = viewOf(list);
  let number = 0;
  let wanted = 0;
  for (let at = 8; at + 8 <= list.length && wanted === 0;) {
    const length = view.getUint32(at);
    number += 1;
    if (length < 8) {
      return null;
    }
    if (text(list.subarray(at + 8, at + length)) === 'com.apple.quicktime.creationdate') {
      wanted = number;
    }
    at += length;
  }
  if (wanted === 0) {
    return null;
  }
  const value = await find(read, values, String.fromCharCode(0, 0, wanted >> 8, wanted & 255));
  const data = value && (await find(read, value, 'data'));
  // The type and the language of the value come first, four bytes each.
  return data ? parseWrittenDate(text(await read(data.start + 8, Math.min(data.end - data.start - 8, 64)))) : null;
}

/** When the file was made, in UTC. For what comes straight from an Android camera that is when it filmed. */
async function madeDate(read: ReadBytes, moov: Box): Promise<number | null> {
  const mvhd = await find(read, moov, 'mvhd');
  if (!mvhd) {
    return null;
  }
  const head = await read(mvhd.start, 12);
  if (head.length < 12) {
    return null;
  }
  const view = viewOf(head);
  const seconds = head[0] === 1 ? view.getUint32(4) * 2 ** 32 + view.getUint32(8) : view.getUint32(4);
  return (seconds - EPOCH_GAP_SECONDS) * 1000;
}

/** Null when the file does not say, or says something that can't be right. */
export async function recordingTime(read: ReadBytes, size: number, arrivedMs: number): Promise<number | null> {
  const isPossible = (moment: number | null) =>
    moment !== null && moment >= NOT_BEFORE_MS && moment <= arrivedMs + AHEAD_MS;
  const moov = await find(read, { start: 0, end: size }, 'moov');
  if (!moov) {
    return null;
  }
  const written = await writtenDate(read, moov);
  if (isPossible(written)) {
    return written;
  }
  const made = await madeDate(read, moov);
  return made !== null && isPossible(made) && arrivedMs - made > JUST_MADE_MS ? made : null;
}
