import { describe, expect, it } from 'vitest';
import {
  addSticker,
  changeSticker,
  cleanEdit,
  defaultEdit,
  drawingOf,
  drawnLength,
  isFullScreenPortrait,
  layoutOf,
  newSticker,
  onTopOf,
  placeVideo,
  shownDuring,
  toPostInput,
  withLayout,
  type NewSticker,
  type VideoEdit,
} from '..';

const PORTRAIT = 9 / 16;
const PHOTO = 3 / 4;
const LANDSCAPE = 16 / 9;
const CENTRED = { fit: 'fill', focusX: 0.5, focusY: 0.5 } as const;
const FRAME = { width: 1080, height: 1920 };
/** Seconds 5 to 15 of a clip of 19. */
const TRIMMED: VideoEdit = { ...defaultEdit(19_000), trim: { startMs: 5_000, endMs: 15_000 } };
const withStickers = (...made: NewSticker[]): VideoEdit =>
  made.reduce((edit, each, index) => addSticker(edit, newSticker(`${index + 1}`, each)), TRIMMED);

describe('isFullScreenPortrait', () => {
  // 1080 wide is 1920 high. 2% off that is 1058.4 and 1101.6.
  it.each([
    [1080, 1920, true],
    [1728, 3072, true],
    [2160, 3840, true],
    [1088, 1920, true],
    [1059, 1920, true],
    [1101, 1920, true],
    [1058, 1920, false],
    [1102, 1920, false],
    [3840, 2160, false],
    [1080, 1080, false],
    [1080, 1440, false],
    [886, 1920, false],
    [0, 1920, false],
    [1080, 0, false],
    [0, 0, false],
  ])('%i x %i: %s', (width, height, fits) => {
    expect(isFullScreenPortrait({ width, height })).toBe(fits);
    // The editor starts on Fill for the same videos.
    if (width > 0 && height > 0) {
      expect(layoutOf({}, width / height).fit).toBe(fits ? 'fill' : 'fit');
    }
  });
});

describe('how the clip sits in the frame', () => {
  it('fills it with a clip of the same shape, give or take a line of pixels, and shows all of any other', () => {
    const shapes = { PORTRAIT, almost: 1088 / 1920, PHOTO, tall: 9 / 20, square: 1, LANDSCAPE };
    expect(Object.entries(shapes).map(([name, aspect]) => [name, layoutOf({}, aspect).fit])).toEqual([
      ['PORTRAIT', 'fill'],
      ['almost', 'fill'],
      ['PHOTO', 'fit'],
      ['tall', 'fit'],
      ['square', 'fit'],
      ['LANDSCAPE', 'fit'],
    ]);
    const picked = { fit: 'fit', focusX: 0.5, focusY: 0.5 } as const;
    expect(layoutOf({ layout: picked }, PORTRAIT)).toBe(picked);
  });

  // By hand: scale is the larger (fill) or the smaller (fit) of both edges, and the focus shares out the rest.
  it.each([
    ['an exact fit', PORTRAIT, 'fill', 0.5, 0.5, { left: 0, top: 0, width: 1080, height: 1920 }],
    ['3:4, filled', PHOTO, 'fill', 0.5, 0.5, { left: -180, top: 0, width: 1440, height: 1920 }],
    ['3:4, its left edge', PHOTO, 'fill', 0, 0.5, { left: 0, top: 0, width: 1440, height: 1920 }],
    ['3:4, its right edge', PHOTO, 'fill', 1, 0.5, { left: -360, top: 0, width: 1440, height: 1920 }],
    ['3:4, all of it', PHOTO, 'fit', 0, 0, { left: 0, top: 240, width: 1080, height: 1440 }],
    ['sideways, all of it', LANDSCAPE, 'fit', 0.5, 0.5, { left: 0, top: 656.25, width: 1080, height: 607.5 }],
    ['sideways, filled', LANDSCAPE, 'fill', 0.25, 0.5, { left: -583.333, top: 0, width: 3413.333, height: 1920 }],
    ['taller than the frame', 1 / 2, 'fill', 0.5, 1, { left: 0, top: -240, width: 1080, height: 2160 }],
  ] as const)('%s', (_what, aspect, fit, focusX, focusY, rect) => {
    const placed = placeVideo(FRAME, aspect, { fit, focusX, focusY });
    Object.entries(rect).forEach(([edge, at]) => expect(placed[edge as keyof typeof rect]).toBeCloseTo(at, 2));
  });

  it('only counts as a change when one of the two copies looks different', () => {
    const fit = { fit: 'fit', focusX: 0.5, focusY: 0.5 } as const;
    const changed = withLayout(TRIMMED, PORTRAIT, fit);
    expect(changed.layout).toBe(fit);
    // That is how a sideways clip starts anyway, and without anything hidden there is nothing to point at.
    expect(withLayout(TRIMMED, LANDSCAPE, fit)).toBe(TRIMMED);
    expect(withLayout(changed, PORTRAIT, { ...fit })).toBe(changed);
    // Instagram still gets all of it. Boardsesh shows another part.
    expect(withLayout(changed, PORTRAIT, { ...fit, zoom: 1.5 }).layout?.zoom).toBe(1.5);
    // Changed and changed back is not an edit, so nobody is asked about losing it.
    expect(withLayout(changed, PORTRAIT, { ...fit, fit: 'fill' })).toEqual(TRIMMED);
    expect('layout' in withLayout(changed, PORTRAIT, { ...fit, fit: 'fill' })).toBe(false);
    expect(withLayout(TRIMMED, PORTRAIT, { fit: 'fill', focusX: 0.4, focusY: 0.5 }).layout?.focusX).toBe(0.4);
  });

  it('is the same picture in a small preview', () => {
    const layout = { fit: 'fill', focusX: 0.3, focusY: 0.5 } as const;
    const large = placeVideo(FRAME, PHOTO, layout);
    const small = placeVideo({ width: 270, height: 480 }, PHOTO, layout);
    expect([small.left * 4, small.width * 4]).toEqual([large.left, large.width]);
  });
});

describe('when a sticker shows', () => {
  const trim = { startMs: 5_000, endMs: 15_000 };
  it('is counted in the part that is kept', () => {
    expect(shownDuring('whole', trim)).toEqual(trim);
    expect(shownDuring('start', trim)).toEqual({ startMs: 5_000, endMs: 8_000 });
    expect(shownDuring('end', trim)).toEqual({ startMs: 12_000, endMs: 15_000 });
  });

  it('is all of a short one', () => {
    const short = { startMs: 5_000, endMs: 7_000 };
    expect([shownDuring('start', short), shownDuring('end', short)]).toEqual([short, short]);
  });
});

describe('drawingOf', () => {
  const placed = changeSticker(withStickers({ kind: 'flash' }, { kind: 'board' }), '1', {
    place: { x: 0.25, y: 0.75, scale: 2, turn: -10 },
  });
  const sizes = { 1: { width: 135, height: 60 }, 2: { width: 162, height: 200 } };

  it('turns the preview into the exporter’s numbers', () => {
    expect(drawingOf(placed, PORTRAIT, sizes)).toEqual({
      frame: { width: 1080, height: 1920, fit: 'fill', focusX: 0.5, focusY: 0.5 },
      opening: null,
      layers: [
        // 135 of 540 points at twice the size is half the frame. The last 3 of 10 seconds.
        { id: '1', centerX: 0.25, centerY: 0.75, width: 0.5, rotationDegrees: -10, startSeconds: 7, endSeconds: null },
        // The board is on top, all through.
        { id: '2', centerX: 0.22, centerY: 0.3, width: 0.3, rotationDegrees: 0, startSeconds: 0, endSeconds: null },
      ],
    });
  });

  it('ends one at the start after three seconds, however far into the clip the trim begins', () => {
    const [first] = drawingOf(changeSticker(placed, '1', { show: 'start' }), PORTRAIT, sizes).layers;
    expect(first).toMatchObject({ startSeconds: 0, endSeconds: 3 });
    const short = { ...changeSticker(placed, '1', { show: 'start' }), trim: { startMs: 5_000, endMs: 8_000 } };
    expect(drawingOf(short, PORTRAIT, sizes).layers[0]).toMatchObject({ startSeconds: 0, endSeconds: null });
  });

  it('hands over a board before the video by itself, and leaves the other stickers when they were', () => {
    const before = changeSticker(placed, '2', { show: 'before' });
    const drawing = drawingOf(before, PORTRAIT, sizes);
    expect(drawing.opening).toEqual({ id: '2', seconds: 2 });
    expect(drawing.layers).toEqual(drawingOf(placed, PORTRAIT, sizes).layers.slice(0, 1));
    const longer = changeSticker(before, '2', { beforeMs: 5_000 });
    expect(drawingOf(longer, PORTRAIT, sizes).opening?.seconds).toBe(5);
    expect([drawnLength(placed), drawnLength(before), drawnLength(longer)]).toEqual([10_000, 12_000, 15_000]);
    // How long it was before the video says nothing once it is on the video again.
    expect(drawnLength(changeSticker(longer, '2', { show: 'whole' }))).toBe(10_000);
  });

  it('hands over the layout that was picked', () => {
    const layout = { fit: 'fill', focusX: 0.2, focusY: 0.5 } as const;
    expect(drawingOf({ ...TRIMMED, layout }, LANDSCAPE, {}).frame).toEqual({ ...FRAME, ...layout });
    expect(drawingOf(TRIMMED, LANDSCAPE, {}).frame.fit).toBe('fit');
  });

  it('throws rather than leave a sticker out', () => {
    expect(() => drawingOf(placed, PORTRAIT, { 2: sizes[2] })).toThrow('flash');
    expect(() => drawingOf(placed, PORTRAIT, { ...sizes, 1: { width: 0 } })).toThrow('flash');
    const before = changeSticker(placed, '2', { show: 'before' });
    expect(() => drawingOf(before, PORTRAIT, { 1: sizes[1] })).toThrow('board');
    const unknown = { ...TRIMMED, layers: [{ id: 'a', kind: 'blur', version: 1, content: {} }] };
    expect(() => drawingOf(unknown, PORTRAIT, { a: { width: 10 } })).toThrow('blur');
  });
});

describe('what goes on top at Instagram', () => {
  it.each([
    ['nothing at all', TRIMMED, 'nothing'],
    ['one board nobody touched', withStickers({ kind: 'board' }), 'board'],
    ['one name and grade nobody touched', withStickers({ kind: 'nameGrade' }), 'nameGrade'],
    ['a board that was timed', changeSticker(withStickers({ kind: 'board' }), '1', { show: 'end' }), 'drawn'],
    ['a board before the video', changeSticker(withStickers({ kind: 'board' }), '1', { show: 'before' }), 'drawn'],
    [
      'a board that was before it',
      changeSticker(withStickers({ kind: 'board' }), '1', { show: 'whole', beforeMs: 3_000 }),
      'board',
    ],
    [
      'a board that was moved',
      changeSticker(withStickers({ kind: 'board' }), '1', { place: { x: 0.3, y: 0.3, scale: 1, turn: 0 } }),
      'drawn',
    ],
    ['another sticker', withStickers({ kind: 'flash' }), 'drawn'],
    ['a board and another', withStickers({ kind: 'board' }, { kind: 'flash' }), 'drawn'],
    ['a layer nobody can read', { ...TRIMMED, layers: [{ id: 'a', kind: 'blur', version: 1, content: {} }] }, 'drawn'],
    ['another layout', { ...TRIMMED, layout: { fit: 'fit', focusX: 0.5, focusY: 0.5 } }, 'drawn'],
    ['a crop, which Boardsesh gets too', { ...TRIMMED, layout: { ...CENTRED, focusX: 0.2, zoom: 1.5 } }, 'nothing'],
    ['the layout it had anyway', { ...TRIMMED, layout: CENTRED }, 'nothing'],
  ] as const)('%s', (_what, edit, onTop) => expect(onTopOf(edit, true)).toBe(onTop));

  it.each(['board', 'nameGrade'] as const)('is drawn where Instagram gets no sticker of its own: %s', (kind) =>
    expect(onTopOf(withStickers({ kind }), false)).toBe('drawn'),
  );

  it('is nothing at all there when there is no sticker', () => expect(onTopOf(TRIMMED, false)).toBe('nothing'));

  // Boardsesh always gets a 3:4 clip cropped, so only a picked Fit makes the one for Instagram another video.
  it('is a picked Fit on a clip of another shape, also after going back and forth', () => {
    const plain = withStickers({ kind: 'board' });
    const filled = withLayout(plain, PHOTO, CENTRED);
    const back = withLayout(filled, PHOTO, { ...CENTRED, fit: 'fit' });
    const again = withLayout(back, PHOTO, CENTRED);
    expect([filled, back, again].map((edit) => [layoutOf(edit, PHOTO).fit, onTopOf(edit, true)])).toEqual([
      ['fill', 'board'],
      ['fit', 'drawn'],
      ['fill', 'board'],
    ]);
  });
});

describe('what Boardsesh gets', () => {
  it('has the trim, the sound and the cover, and nothing of the rest', () => {
    const layout = { fit: 'fit', focusX: 0.5, focusY: 0.5 } as const;
    const board = changeSticker(withStickers({ kind: 'board' }), '1', { show: 'before' });
    const drawn = { ...board, layout, muted: true, coverAtMs: 6_000 };
    const clean = cleanEdit(drawn);
    expect(clean).toEqual({ ...TRIMMED, muted: true, coverAtMs: 6_000 });
    expect('layout' in clean).toBe(false);
    expect(Object.keys(toPostInput(drawn, 19_000))).toEqual(['trimStartMs', 'trimEndMs', 'muted', 'coverAtMs']);
  });
});
