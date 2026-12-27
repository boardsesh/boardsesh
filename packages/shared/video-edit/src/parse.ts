import { asSticker, isOurs } from './stickers';
import { MOST_ZOOM } from './drawing';
import { LONGEST_MS, type VideoCrop, type VideoEdit, type VideoLayer, type VideoLayout, type VideoTrim } from './types';

type Fields = Record<string, unknown>;

/** The handles once stopped a second apart. A video that was trimmed like that still has to go up. */
const SHORTEST_SAVED_MS = 1_000;

const fields = (stored: unknown): Fields | null =>
  typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Fields) : null;
/** Every moment is a whole number of milliseconds. */
const moment = (stored: unknown): stored is number => Number.isSafeInteger(stored) && (stored as number) >= 0;
const share = (stored: unknown): stored is number => typeof stored === 'number' && stored >= 0 && stored <= 1;
const name = (stored: unknown): stored is string => typeof stored === 'string' && stored !== '';

function parseTrim(stored: unknown, clipMs: number): VideoTrim | null {
  const { startMs, endMs } = fields(stored) ?? {};
  if (!moment(startMs) || !moment(endMs) || endMs > clipMs) {
    return null;
  }
  const length = endMs - startMs;
  return length > 0 && length <= LONGEST_MS && length >= Math.min(SHORTEST_SAVED_MS, Math.floor(clipMs))
    ? { startMs, endMs }
    : null;
}

function parseLayer(stored: unknown): VideoLayer | null {
  const layer = fields(stored);
  if (!layer || !name(layer.id) || !name(layer.kind) || !moment(layer.version)) {
    return null;
  }
  const read = { id: layer.id, kind: layer.kind, version: layer.version, content: layer.content };
  // One of ours has to be right. What a newer version wrote is kept as it is.
  return isOurs(read) && !asSticker(read) ? null : read;
}

/** Null for one that can't be read. Nothing for an edit that has none, as every edit before the editor. */
function parseLayout(stored: unknown): { layout?: VideoLayout } | null {
  if (stored === undefined) {
    return {};
  }
  const { fit, focusX, focusY, zoom } = fields(stored) ?? {};
  if ((fit !== 'fill' && fit !== 'fit') || !share(focusX) || !share(focusY)) {
    return null;
  }
  if (zoom === undefined) {
    return { layout: { fit, focusX, focusY } };
  }
  return typeof zoom === 'number' && zoom >= 1 && zoom <= MOST_ZOOM ? { layout: { fit, focusX, focusY, zoom } } : null;
}

/** A crop as it was saved, or null for none and for one that can't be read. */
export function parseCrop(stored: unknown): VideoCrop | null {
  const { layout } = parseLayout(fields(stored) ? { ...(stored as Fields), fit: 'fill' } : undefined) ?? {};
  if (!layout) {
    return null;
  }
  const { fit: _, ...crop } = layout;
  return crop;
}

/** Every layer has its own id, and there is at most one board, with nothing on top of it. */
function areInOrder(layers: readonly VideoLayer[]): boolean {
  const isBoard = ({ kind }: VideoLayer) => kind === 'board';
  const board = layers.findIndex(isBoard);
  return new Set(layers.map(({ id }) => id)).size === layers.length && (board < 0 || board === layers.length - 1);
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
  const layout = parseLayout(edit.layout);
  return layout && layers.every((layer) => layer !== null) && areInOrder(layers)
    ? { version: 1, trim, muted, coverAtMs, layers, ...layout }
    : null;
}
