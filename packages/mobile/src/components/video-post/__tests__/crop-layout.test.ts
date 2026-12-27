import { describe, expect, it } from 'vitest';
import { DESIGN_FRAME, placeVideo, type VideoLayout } from '@boardsesh/video-edit';
import { fillFrame } from '../../video-compare/stage-layout';
import { toCrop, toLayout } from '../crop-layout';

const CROPS: [name: string, aspect: number, layout: VideoLayout][] = [
  ['landscape', 16 / 9, { fit: 'fill', focusX: 0.2, focusY: 0.5 }],
  ['landscape, zoomed in', 16 / 9, { fit: 'fill', focusX: 0.9, focusY: 0.1, zoom: 1.6 }],
  ['square', 1, { fit: 'fill', focusX: 1, focusY: 0.5 }],
  ['3:4, zoomed in', 3 / 4, { fit: 'fill', focusX: 0, focusY: 1, zoom: 2 }],
  ['upright, zoomed in', 9 / 16, { fit: 'fill', focusX: 0.3, focusY: 0.7, zoom: 1.25 }],
  ['taller than a phone', 9 / 21, { fit: 'fill', focusX: 0.5, focusY: 0.35 }],
];

describe('the crop on the screen and the crop in the file', () => {
  it.each(CROPS)('show the same part of a clip: %s', (_name, aspect, layout) => {
    const cut = placeVideo(DESIGN_FRAME, aspect, layout);
    const drawn = fillFrame(DESIGN_FRAME, aspect, toCrop(aspect, layout));
    for (const side of ['left', 'top', 'width', 'height'] as const) {
      expect(drawn[side]).toBeCloseTo(cut[side], 3);
    }
  });

  it.each(CROPS)('come back as they were saved: %s', (_name, aspect, layout) => {
    const back = toLayout(aspect, toCrop(aspect, layout));
    expect(back.focusX).toBeCloseTo(layout.focusX, 4);
    expect(back.focusY).toBeCloseTo(layout.focusY, 4);
    expect(back.zoom).toBe(layout.zoom);
    expect(back.fit).toBe('fill');
  });

  it('never keep a direction that has nothing to choose', () => {
    expect(toLayout(16 / 9, { x: 0.5, y: 0.9, zoom: 1 })).toEqual({ fit: 'fill', focusX: 0.5, focusY: 0.5 });
  });
});
