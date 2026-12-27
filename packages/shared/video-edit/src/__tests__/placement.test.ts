import { describe, expect, it } from 'vitest';
import { MOST_ZOOM, placeVideo, zoomFor, type VideoLayout } from '..';
import placement from '../test-cases/placement.json';

type Size = { width: number; height: number };
type PlacementCase = VideoLayout & {
  name: string;
  /** In its own pixels, after rotation. */
  clip: Size;
  /** What is asked for, and what the clip gets. A clip that shows whole has no use for either. */
  zoom: number;
  given?: number;
  place: { left: number; top: number; width: number; height: number };
};

// The Swift and the Kotlin half of `modules/video-cut` are tested with this same file.
const frame: Size = placement.frame;
const cases = placement.cases as PlacementCase[];

describe('where a clip goes, by the numbers the exporter is tested with', () => {
  it.each(cases)('$name', ({ clip, zoom, given, place, ...layout }) => {
    const zoomed = zoomFor(frame, clip, zoom);
    if (given !== undefined) {
      expect(zoomed).toBeCloseTo(given, 5);
    }
    const placed = placeVideo(frame, clip.width / clip.height, { ...layout, zoom: zoomed });
    for (const edge of ['left', 'top', 'width', 'height'] as const) {
      expect(placed[edge], edge).toBeCloseTo(place[edge], 2);
    }
  });

  it('has every shape, both limits and every edge', () => {
    const zoomed = cases.filter(({ given }) => given !== undefined && given > 1);
    expect(new Set(zoomed.flatMap(({ focusX, focusY }) => [`x${focusX}`, `y${focusY}`]))).toEqual(
      new Set(['x0', 'x0.25', 'x0.5', 'x1', 'y0', 'y0.5', 'y0.7', 'y1']),
    );
    expect(cases.some(({ given }) => given === MOST_ZOOM)).toBe(true);
    // A clip that stopped before the most has 540 of its pixels left.
    const stopped = zoomed.filter(({ zoom, given = 1 }) => given < Math.min(zoom, MOST_ZOOM));
    expect(stopped.length).toBeGreaterThan(0);
    stopped.forEach(({ clip, place }) => expect((clip.width * frame.width) / place.width).toBeCloseTo(540, 1));
  });
});

describe('zoom', () => {
  const layout: VideoLayout = { fit: 'fill', focusX: 0.3, focusY: 0.8 };

  it('of 1 is the very same place as none', () => {
    for (const { clip } of cases) {
      const aspect = clip.width / clip.height;
      expect(placeVideo(frame, aspect, { ...layout, zoom: 1 })).toEqual(placeVideo(frame, aspect, layout));
    }
  });

  it('leaves the point in focus where it is in the frame', () => {
    const aspect = 3 / 4;
    const pointAt = (zoom: number) => {
      const { left, top, width, height } = placeVideo(frame, aspect, { ...layout, zoom });
      return [left + layout.focusX * width, top + layout.focusY * height];
    };
    const [x, y] = pointAt(1);
    for (const zoom of [1.2, 1.7, 2]) {
      expect(pointAt(zoom)[0]).toBeCloseTo(x, 6);
      expect(pointAt(zoom)[1]).toBeCloseTo(y, 6);
    }
  });

  it('stops at the same point in a preview of any size', () => {
    const clip = { width: 1080, height: 1440 };
    expect(zoomFor({ width: 270, height: 480 }, clip, 2)).toBeCloseTo(zoomFor(frame, clip, 2), 10);
  });
});
