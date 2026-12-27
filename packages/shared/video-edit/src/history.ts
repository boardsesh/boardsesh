import { asSticker } from './stickers';
import type { VideoEdit, VideoLayer } from './types';

/** Taps on the same button this close together are taken back in one go. */
const ONE_GO_MS = 800;
const MOST_STEPS = 100;

export type EditHistory = {
  /** What it was before each change, the newest last. */
  past: readonly VideoEdit[];
  /** What was taken back, the next one to bring back last. */
  future: readonly VideoEdit[];
  /** What the last change was made with, and when. */
  last: { what: string; atMs: number } | null;
};

export const NO_HISTORY: EditHistory = { past: [], future: [], last: null };

/** The order of the keys can differ between an edit that was made here and one that was read back. */
const readable = ({ version, trim, muted, coverAtMs, layers, layout }: VideoEdit) => [
  version,
  trim.startMs,
  trim.endMs,
  muted,
  coverAtMs,
  layers,
  layout ? [layout.fit, layout.focusX, layout.focusY, layout.zoom ?? 1] : null,
];
export const isSameEdit = (one: VideoEdit, other: VideoEdit): boolean =>
  one === other || JSON.stringify(readable(one)) === JSON.stringify(readable(other));

/** Keeps what an edit was `before` a change. `what` names what it was changed with, so steps add up. */
export function remember(history: EditHistory, before: VideoEdit, what: string, atMs: number): EditHistory {
  const { last, past } = history;
  const isOneGo = last !== null && last.what === what && atMs - last.atMs < ONE_GO_MS && past.length > 0;
  return {
    past: isOneGo ? past : [...past, before].slice(-MOST_STEPS),
    future: [],
    last: { what, atMs },
  };
}

type Step = { history: EditHistory; edit: VideoEdit };

/** Null when there is nothing to take back. */
export function undo({ past, future }: EditHistory, now: VideoEdit): Step | null {
  const before = past.at(-1);
  return before ? { edit: before, history: { past: past.slice(0, -1), future: [...future, now], last: null } } : null;
}

/** Null when nothing was taken back. */
export function redo({ past, future }: EditHistory, now: VideoEdit): Step | null {
  const after = future.at(-1);
  return after ? { edit: after, history: { past: [...past, now], future: future.slice(0, -1), last: null } } : null;
}

export type EditPart = 'trim' | 'sound' | 'cover' | 'layout' | 'stickers' | 'text';

const isText = (layer: VideoLayer | undefined) => layer !== undefined && asSticker(layer)?.kind === 'text';

/** Which part of the editor a step was about, so undo can show what it took back. Null when nothing changed. */
export function changedPart(from: VideoEdit, to: VideoEdit): EditPart | null {
  if (from.trim.startMs !== to.trim.startMs || from.trim.endMs !== to.trim.endMs) {
    return 'trim';
  }
  if (from.coverAtMs !== to.coverAtMs) {
    return 'cover';
  }
  if (from.muted !== to.muted) {
    return 'sound';
  }
  const before = new Map(from.layers.map((layer) => [layer.id, layer]));
  const after = new Map(to.layers.map((layer) => [layer.id, layer]));
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(id);
    const now = after.get(id);
    if (JSON.stringify(old) !== JSON.stringify(now)) {
      return isText(old ?? now) ? 'text' : 'stickers';
    }
  }
  return isSameEdit(from, to) ? null : 'layout';
}
