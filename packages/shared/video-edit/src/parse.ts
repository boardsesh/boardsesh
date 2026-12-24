import { LONGEST_MS, SHORTEST_MS, type VideoEdit, type VideoLayer, type VideoTrim } from './types';

type Fields = Record<string, unknown>;

const fields = (stored: unknown): Fields | null =>
  typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Fields) : null;
/** Every moment is a whole number of milliseconds. */
const moment = (stored: unknown): stored is number => Number.isSafeInteger(stored) && (stored as number) >= 0;
const name = (stored: unknown): stored is string => typeof stored === 'string' && stored !== '';

function parseTrim(stored: unknown, clipMs: number): VideoTrim | null {
  const { startMs, endMs } = fields(stored) ?? {};
  if (!moment(startMs) || !moment(endMs) || endMs > clipMs) {
    return null;
  }
  const length = endMs - startMs;
  return length > 0 && length <= LONGEST_MS && length >= Math.min(SHORTEST_MS, Math.floor(clipMs))
    ? { startMs, endMs }
    : null;
}

function parseLayer(stored: unknown): VideoLayer | null {
  const layer = fields(stored);
  if (!layer || !name(layer.id) || !name(layer.kind) || !moment(layer.version)) {
    return null;
  }
  return { id: layer.id, kind: layer.kind, version: layer.version, content: layer.content };
}

/**
 * An edit as it was saved on the phone, or null when any part of it is not one this version wrote or
 * can keep. Nothing is repaired: a guess here would post a different video than the climber chose.
 */
export function parseVideoEdit(stored: unknown, clipMs: number): VideoEdit | null {
  const edit = fields(stored);
  const trim = parseTrim(edit?.trim, clipMs);
  if (!edit || edit.version !== 1 || !trim || typeof edit.muted !== 'boolean' || !Array.isArray(edit.layers)) {
    return null;
  }
  const { coverAtMs, muted } = edit;
  if (coverAtMs !== null && !(moment(coverAtMs) && coverAtMs >= trim.startMs && coverAtMs <= trim.endMs)) {
    return null;
  }
  const layers = edit.layers.map(parseLayer);
  return layers.every((layer) => layer !== null) ? { version: 1, trim, muted, coverAtMs, layers } : null;
}
