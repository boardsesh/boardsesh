import { features, type PixelImage } from './features';
import { projectGrid, type Cell, type Point } from './grid';
import { diffuseConfidence, glowFeatures } from './glow';
import { projectHolds, visibleCells, type HoldMap } from './hold-map';
import { diffuseModel } from './diffuse-model';
import { glowModel } from './glow-model';
import { model } from './model';
import { rescoreLights } from './patch-lights';
import { predict } from './score';

export type { Point } from './grid';
export type Scan = { holdId: number; name: string; x: number; y: number; score: number };
// One extra required hold excludes the correct climb. A missed hold can
// still produce a useful candidate for the climber to check.
export const DEFAULT_THRESHOLD = 0.7;

function validate(image: PixelImage) {
  const { width, height } = image;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    image.data.length !== width * height * 4
  ) {
    throw new Error('Expected a decoded RGBA photo.');
  }
}

export function detect(image: PixelImage, anchors: Point[], rows: 12 | 18, top: number, bottom: number): Scan[] {
  validate(image);
  return projectGrid(image.width, image.height, anchors, rows, top, bottom).map((cell) => {
    const vector = features(image, cell);
    const score = predict(model, vector);
    const { holdId, name, x, y } = cell;
    return { holdId, name, x, y, score };
  });
}

// Isolated reflections can score highly even on a board with no LEDs.
// Abstain unless there's enough evidence to start a search. Manual picks
// don't go through this gate.
export function automaticHolds(
  cells: readonly Pick<Scan, 'holdId' | 'score'>[],
  threshold = DEFAULT_THRESHOLD,
): Set<number> {
  const selected = new Set(cells.filter((cell) => cell.score >= threshold).map((cell) => cell.holdId));
  return selected.size >= 3 ? selected : new Set();
}

export type Lighting = 'glow' | 'point' | 'diffuse';

const classifiers = {
  glow: { model: glowModel, measure: glowFeatures },
  point: { model, measure: features },
  diffuse: { model: diffuseModel, measure: glowFeatures },
};

export function boardLighting(boardName: string): Lighting {
  if (boardName === 'soill') {
    return 'diffuse';
  }
  return boardName === 'kilter' ? 'glow' : 'point';
}

/** Calibrate on the hold centre for lit faces and rims, or on the LED
 * hole for point lights. */
export function detectMapped(
  image: PixelImage,
  anchors: Point[],
  map: HoldMap,
  references: number[],
  lighting: Lighting,
): Scan[] {
  validate(image);
  return scoreCells(image, projectHolds(image.width, image.height, anchors, map, references), lighting);
}

/** Score the same hold positions that an interactive grid draws, in upright image pixels. */
export function detectProjected(
  image: PixelImage,
  positions: readonly (Pick<Cell, 'holdId' | 'x' | 'y'> & { spacing?: number })[],
  lighting: Lighting,
  layout?: string,
) {
  validate(image);
  const cells = positions
    .filter(({ x, y }) => x >= 0 && y >= 0 && x < image.width && y < image.height)
    // A known lattice can bound the window even at the cropped or outer edge.
    .map(({ holdId, x, y, spacing = 160 }) => ({ holdId, x, y, name: '#' + holdId, spacing: Math.min(160, spacing) }));
  const visible = visibleCells(cells);
  const warmth = layout === 'kilter-8' && lighting === 'glow' ? [] : undefined;
  const scores = scoreCells(image, visible, lighting, warmth);
  if (layout && lighting !== 'diffuse') {
    rescoreLights(image, visible, scores, layout, lighting, warmth);
  }
  return scores;
}

function scoreCells(image: PixelImage, cells: Cell[], lighting: Lighting, warmth?: number[]) {
  const classifier = classifiers[lighting];
  return cells.map((cell) => {
    const { holdId, name, x, y } = cell;
    const prediction = predict(classifier.model, classifier.measure(image, cell, warmth));
    const score = lighting === 'diffuse' ? Math.min(prediction, diffuseConfidence(image, cell)) : prediction;
    return { holdId, name, x, y, score };
  });
}
