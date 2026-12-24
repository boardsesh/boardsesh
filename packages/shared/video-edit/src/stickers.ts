import type { VideoEdit, VideoLayer } from './types';

/** `whole` is the whole video, the other two are its first and last seconds. */
export const STICKER_SHOWS = ['whole', 'start', 'end'] as const;
export type StickerShow = (typeof STICKER_SHOWS)[number];

/**
 * Where a sticker is. `x` and `y` are its middle, as shares of the finished frame from the top left.
 * `scale` is 1 at the size it was designed in, and `turn` is in degrees, clockwise.
 */
export type StickerPlace = { x: number; y: number; scale: number; turn: number };

/** White on dark, black on white, white on violet: always a colour that can be read on any video. */
export const TEXT_LOOKS = ['white', 'black', 'violet'] as const;
export type TextLook = (typeof TEXT_LOOKS)[number];

type Placed = { place: StickerPlace; show: StickerShow };
export type StickerContents = {
  board: Placed;
  nameGrade: Placed;
  flash: Placed;
  send: Placed;
  attempts: Placed & { tries: number };
  emoji: Placed & { emoji: string };
  text: Placed & { text: string; look: TextLook };
};
export type StickerKind = keyof StickerContents;
/** A layer this version can read, draw and change. */
export type Sticker = {
  [Kind in StickerKind]: { id: string; kind: Kind; version: 1; content: StickerContents[Kind] };
}[StickerKind];

/** What the exporter takes at most. */
export const MOST_STICKERS = 20;
export const MOST_TRIES = 999;
export const LONGEST_TEXT = 80;
export const SMALLEST_SCALE = 0.4;
export const LARGEST_SCALE = 3;

/**
 * Clear of what Reels draws itself: about 13% at the top and 22% at the bottom. The board starts in the
 * top leading corner, next to the climber rather than over them.
 */
const START: Record<StickerKind, StickerPlace> = {
  board: { x: 0.22, y: 0.3, scale: 1, turn: 0 },
  nameGrade: { x: 0.5, y: 0.69, scale: 1, turn: 0 },
  flash: { x: 0.5, y: 0.56, scale: 1, turn: 0 },
  send: { x: 0.5, y: 0.56, scale: 1, turn: 0 },
  attempts: { x: 0.5, y: 0.56, scale: 1, turn: 0 },
  emoji: { x: 0.7, y: 0.4, scale: 1, turn: 0 },
  text: { x: 0.5, y: 0.46, scale: 1, turn: 0 },
};
/** The next emoji or words land beside the last ones, not on top of them. */
const STEP_ASIDE = 0.05;

/** How it went. The video says one of these at a time. */
const RESULTS: readonly StickerKind[] = ['flash', 'send', 'attempts'];
export const isResult = (kind: StickerKind) => RESULTS.includes(kind);

/** Whatever the climber adds about how it went shows at the end, where the send is. */
const startOf = (kind: StickerKind): Placed => ({ place: START[kind], show: isResult(kind) ? 'end' : 'whole' });

/** What a new sticker is made of. Everything else about it starts at its default. */
export type NewSticker =
  | { kind: 'board' | 'nameGrade' | 'flash' | 'send' }
  | { kind: 'attempts'; tries: number }
  | { kind: 'emoji'; emoji: string }
  | { kind: 'text'; text: string; look: TextLook };

export function newSticker(id: string, made: NewSticker): Sticker {
  const { kind, ...own } = made;
  return { id, kind, version: 1, content: { ...startOf(kind), ...own } } as Sticker;
}

type Fields = Record<string, unknown>;
const finiteIn = (stored: unknown, lowest: number, highest: number): stored is number =>
  typeof stored === 'number' && stored >= lowest && stored <= highest;
const wordsUpTo = (stored: unknown, longest: number): stored is string =>
  typeof stored === 'string' && stored.trim() !== '' && stored.length <= longest;

function isPlaced(content: Fields): boolean {
  const { x, y, scale, turn } = (content.place ?? {}) as Fields;
  return (
    finiteIn(x, 0, 1) &&
    finiteIn(y, 0, 1) &&
    finiteIn(scale, SMALLEST_SCALE, LARGEST_SCALE) &&
    typeof turn === 'number' &&
    Number.isFinite(turn) &&
    STICKER_SHOWS.some((show) => show === content.show)
  );
}

const HAS_ITS_OWN: Record<StickerKind, (content: Fields) => boolean> = {
  board: () => true,
  nameGrade: () => true,
  flash: () => true,
  send: () => true,
  attempts: ({ tries }) => Number.isInteger(tries) && finiteIn(tries, 1, MOST_TRIES),
  emoji: ({ emoji }) => wordsUpTo(emoji, 32),
  text: ({ text, look }) => wordsUpTo(text, LONGEST_TEXT) && TEXT_LOOKS.some((known) => known === look),
};

const isKind = (kind: string): kind is StickerKind => Object.hasOwn(HAS_ITS_OWN, kind);

/** Whether this version is the one that says what is in this layer. */
export const isOurs = ({ kind, version }: VideoLayer): boolean => isKind(kind) && version === 1;

/** The layer as a sticker, or null when this version can't read it. */
export function asSticker(layer: VideoLayer): Sticker | null {
  const { kind, version, content } = layer;
  if (!isKind(kind) || version !== 1 || typeof content !== 'object' || content === null) {
    return null;
  }
  return isPlaced(content as Fields) && HAS_ITS_OWN[kind](content as Fields) ? (layer as Sticker) : null;
}

/** The stickers of an edit, the last one on top. */
export const stickersOf = ({ layers }: Pick<VideoEdit, 'layers'>): Sticker[] =>
  layers.map(asSticker).filter((sticker) => sticker !== null);

const isSamePlace = (one: StickerPlace, other: StickerPlace) =>
  one.x === other.x && one.y === other.y && one.scale === other.scale && one.turn === other.turn;

/** Still where and how it started: nobody moved, turned, sized or timed it. */
export const isUntouched = ({ kind, content: { place, show } }: Sticker): boolean =>
  isSamePlace(place, START[kind]) && show === startOf(kind).show;

/** The board goes last, so nothing ever covers the climb. */
const boardOnTop = (layers: readonly VideoLayer[]): VideoLayer[] => [
  ...layers.filter(({ kind }) => kind !== 'board'),
  ...layers.filter(({ kind }) => kind === 'board'),
];

function aside(sticker: Sticker, layers: readonly VideoLayer[]): Sticker {
  const { place } = sticker.content;
  const isTaken = stickersOf({ layers }).some((other) => isSamePlace(other.content.place, place));
  if (!isTaken || place.y + STEP_ASIDE > 1) {
    return sticker;
  }
  return aside(withContent(sticker, { place: { ...place, y: place.y + STEP_ASIDE } }), layers);
}

const withContent = (sticker: Sticker, changes: Partial<StickerContents[StickerKind]>): Sticker =>
  ({ ...sticker, content: { ...sticker.content, ...changes } }) as Sticker;

/**
 * Puts a sticker on the video, under the board. There is one board and one name and grade. Another
 * result takes the place of the one that was there. The same edit comes back when there is no room.
 */
export function addSticker(edit: VideoEdit, added: Sticker): VideoEdit {
  const there = stickersOf(edit);
  if (isResult(added.kind)) {
    const old = there.find(({ kind }) => isResult(kind));
    if (old) {
      const { place, show } = old.content;
      return withLayer(edit, old.id, () => withContent(added, { place, show }));
    }
  } else if (added.kind !== 'emoji' && added.kind !== 'text' && there.some(({ kind }) => kind === added.kind)) {
    return edit;
  }
  if (edit.layers.length >= MOST_STICKERS) {
    return edit;
  }
  return { ...edit, layers: boardOnTop([...edit.layers, aside(added, edit.layers)]) };
}

function withLayer(edit: VideoEdit, id: string, change: (sticker: Sticker) => Sticker): VideoEdit {
  const layers = edit.layers.map((layer) => {
    const sticker = layer.id === id ? asSticker(layer) : null;
    return sticker ? change(sticker) : layer;
  });
  return layers.some((layer, index) => layer !== edit.layers[index]) ? { ...edit, layers } : edit;
}

/** Moves, sizes, turns or times a sticker, or changes what it says. */
export function changeSticker(edit: VideoEdit, id: string, changes: Partial<StickerContents[StickerKind]>): VideoEdit {
  return withLayer(edit, id, (sticker) => {
    const changed = withContent(sticker, changes);
    return JSON.stringify(changed) === JSON.stringify(sticker) ? sticker : changed;
  });
}

export function removeSticker(edit: VideoEdit, id: string): VideoEdit {
  const layers = edit.layers.filter((layer) => layer.id !== id);
  return layers.length === edit.layers.length ? edit : { ...edit, layers };
}
