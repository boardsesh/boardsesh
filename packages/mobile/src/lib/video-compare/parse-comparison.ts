import { SIDES, usableMoves, type LinedUpMove, type Side } from '@boardsesh/video-compare';
import { validId } from '../attempts/types';
import type { ComparedClimb, ComparedVideo, ComparedWith, Comparison, VideoCrop } from './comparison';
import { PLAYBACK_RATES } from './playback-rates';

type Fields = Record<string, unknown>;

const fields = (stored: unknown): Fields | null =>
  typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Fields) : null;
const finite = (stored: unknown): stored is number => typeof stored === 'number' && Number.isFinite(stored);
const text = (stored: unknown): stored is string => typeof stored === 'string';
const textOrNull = (stored: unknown) => (text(stored) ? stored : null);

function parseCrop(stored: unknown): VideoCrop | null {
  const { x, y, zoom } = fields(stored) ?? {};
  if (!finite(x) || !finite(y) || !finite(zoom) || zoom < 1) {
    return null;
  }
  return { x, y, zoom };
}

function parseVideo(stored: unknown): ComparedVideo | null {
  const video = fields(stored);
  const crop = parseCrop(video?.crop);
  if (!video || !crop || !text(video.file)) {
    return null;
  }
  let attempt: ComparedVideo['attempt'];
  if (video.attempt !== undefined) {
    const { id, startMs, version } = fields(video.attempt) ?? {};
    if (video.file !== '' || !validId(id) || !finite(startMs) || startMs < 0) {
      return null;
    }
    attempt = { id, startMs, ...(text(version) ? { version } : {}) };
  } else if (!/^[\w-]+\.[a-z\d]+$/i.test(video.file)) {
    return null;
  }
  const { file, seconds, width, height, bytes, flipped } = video;
  if (!finite(seconds) || seconds <= 0 || !finite(width) || width <= 0 || !finite(height) || height <= 0) {
    return null;
  }
  return {
    ...(attempt ? { attempt } : {}),
    file,
    seconds,
    width,
    height,
    bytes: finite(bytes) ? bytes : null,
    flipped: flipped === true,
    crop,
  };
}

function parseMove(stored: unknown): LinedUpMove[] {
  const move = fields(stored);
  const at = fields(move?.at);
  const ghost = fields(move?.ghost);
  if (!move || !text(move.id) || !at || !finite(at.a) || !finite(at.b) || !ghost) {
    return [];
  }
  const { x, y, scale, turn } = ghost;
  if (!finite(x) || !finite(y) || !finite(scale) || scale <= 0 || !finite(turn)) {
    return [];
  }
  return [{ id: move.id, at: { a: at.a, b: at.b }, ghost: { x, y, scale, turn } }];
}

function parseClimb(stored: unknown): ComparedClimb | null {
  const climb = fields(stored);
  if (!climb || !text(climb.boardName) || !text(climb.uuid) || !text(climb.name)) {
    return null;
  }
  return {
    boardName: climb.boardName,
    uuid: climb.uuid,
    name: climb.name,
    difficulty: textOrNull(climb.difficulty),
    angle: finite(climb.angle) ? climb.angle : null,
  };
}

/** Only a pair that says so is two tries of their own. With any other, nobody else's video gets called theirs. */
const parseOther = ({ kind, name, reel, video }: Fields): ComparedWith =>
  kind === 'try'
    ? { kind }
    : { kind: 'climber', name: textOrNull(name), reel: textOrNull(reel), ...(text(video) ? { video } : null) };

/**
 * Whose record this is and which videos it names. Also for one this version can't open, because a
 * newer one may have written it.
 */
export function ownerAndFiles(stored: unknown): { owner: string | null; files: string[] } {
  const saved = fields(stored);
  const videos = fields(saved?.videos);
  return { owner: textOrNull(saved?.owner), files: SIDES.map((side) => fields(videos?.[side])?.file).filter(text) };
}

/** A stored comparison, or null when it is not one this version can open. */
export function parseComparison(stored: unknown): Comparison | null {
  const saved = fields(stored);
  const videos = fields(saved?.videos);
  const other = fields(saved?.other);
  const climb = parseClimb(saved?.climb);
  const a = parseVideo(videos?.a);
  const b = parseVideo(videos?.b);
  if (!saved || saved.version !== 1 || !text(saved.id) || !text(saved.owner) || !finite(saved.savedAt)) {
    return null;
  }
  if (!climb || !a || !b || !other) {
    return null;
  }
  const seconds: Record<Side, number> = { a: a.seconds, b: b.seconds };
  const moves = Array.isArray(saved.moves) ? saved.moves.flatMap(parseMove) : [];
  return {
    version: 1,
    id: saved.id,
    owner: saved.owner,
    other: parseOther(other),
    climb,
    ...(finite(saved.rate) && PLAYBACK_RATES.includes(saved.rate) ? { rate: saved.rate } : {}),
    mode: saved.mode === 'ghost' ? 'ghost' : 'split',
    videos: { a, b },
    moves: usableMoves({ seconds, moves }),
    savedAt: saved.savedAt,
  };
}
