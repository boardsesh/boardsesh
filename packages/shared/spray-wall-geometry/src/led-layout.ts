import { homographyFromAnchors, invert, mapPoint } from './homography';
import { MAX_LED_POSITIONS } from './led-limits';
export { MAX_LED_POSITIONS } from './led-limits';
import { generateTnutGrid, isValidTnutCorners, type TnutLayout, type TnutPoint } from './tnut-layout';

export type LedPosition = TnutPoint & {
  id: string;
  /** Original mounting hole. Moving an LED keeps its logical association. */
  hole?: TnutPoint;
  /** Derived mounting hole for the optional upper light; rebuilt from the original slot. */
  aboveHole?: TnutPoint;
  /** Original vertical-placement slot. Moving a marker does not move its associations. */
  origin?: TnutPoint;
};
export type CableDirection = 'horizontal' | 'vertical' | 'custom';
export type CableStartCorner = 'tl' | 'tr' | 'bl' | 'br';
export type TnutWiring = {
  direction: CableDirection;
  startCorner: CableStartCorner;
  paths: string[][];
  skips: { from: string; to: string; count: number }[];
  /** Unused physical LEDs before the first visible LED. Missing in older saves. */
  initialSkip?: number;
};
export const MAX_WIRING_SKIP = 10000;
export const MAX_WIRING_TOTAL_SKIPS = 1000000;
const validSkipCount = (count: unknown): count is number =>
  typeof count === 'number' && Number.isInteger(count) && count >= 0 && count <= MAX_WIRING_SKIP;
const boundedPoint = (point: TnutPoint) =>
  Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
const record = (candidate: unknown): candidate is Record<string, unknown> =>
  typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);
export function readLedPositions(candidate: unknown): LedPosition[] | null {
  if (!Array.isArray(candidate) || candidate.length > MAX_LED_POSITIONS) {
    return null;
  }
  const ids = new Set<string>();
  const result: LedPosition[] = [];
  for (const point of candidate) {
    if (
      !record(point) ||
      typeof point.id !== 'string' ||
      !point.id ||
      point.id.length > 100 ||
      ids.has(point.id) ||
      typeof point.x !== 'number' ||
      typeof point.y !== 'number' ||
      !boundedPoint({ x: point.x, y: point.y }) ||
      (point.hole !== undefined &&
        (!record(point.hole) ||
          typeof point.hole.x !== 'number' ||
          typeof point.hole.y !== 'number' ||
          !boundedPoint({ x: point.hole.x, y: point.hole.y }))) ||
      (point.aboveHole !== undefined &&
        (!record(point.aboveHole) ||
          typeof point.aboveHole.x !== 'number' ||
          typeof point.aboveHole.y !== 'number' ||
          !boundedPoint({ x: point.aboveHole.x, y: point.aboveHole.y }))) ||
      (point.origin !== undefined &&
        (!record(point.origin) ||
          typeof point.origin.x !== 'number' ||
          typeof point.origin.y !== 'number' ||
          !boundedPoint({ x: point.origin.x, y: point.origin.y })))
    ) {
      return null;
    }
    ids.add(point.id);
    result.push({
      id: point.id,
      x: point.x,
      y: point.y,
      ...(point.hole !== undefined ? { hole: { x: (point.hole as TnutPoint).x, y: (point.hole as TnutPoint).y } } : {}),
      ...(point.aboveHole !== undefined
        ? { aboveHole: { x: (point.aboveHole as TnutPoint).x, y: (point.aboveHole as TnutPoint).y } }
        : {}),
      ...(point.origin !== undefined
        ? { origin: { x: (point.origin as TnutPoint).x, y: (point.origin as TnutPoint).y } }
        : {}),
    });
  }
  return result;
}
const edgeKey = (from: string, to: string) => JSON.stringify([from, to].sort());
function edgeSet(paths: string[][]): Set<string> {
  return new Set(paths.flatMap((path) => path.slice(1).map((to, index) => edgeKey(path[index], to))));
}
export function readTnutWiring(candidate: unknown, leds: LedPosition[]): TnutWiring | null {
  if (
    !record(candidate) ||
    typeof candidate.direction !== 'string' ||
    !['horizontal', 'vertical', 'custom'].includes(candidate.direction) ||
    typeof candidate.startCorner !== 'string' ||
    !['tl', 'tr', 'bl', 'br'].includes(candidate.startCorner) ||
    !Array.isArray(candidate.paths) ||
    !Array.isArray(candidate.skips) ||
    (candidate.initialSkip !== undefined && !validSkipCount(candidate.initialSkip)) ||
    candidate.paths.length > leds.length ||
    candidate.skips.length > leds.length
  ) {
    return null;
  }
  const available = new Set(leds.map((point) => point.id));
  const used = new Set<string>();
  const paths: string[][] = [];
  for (const path of candidate.paths) {
    if (!Array.isArray(path) || !path.length || path.length > leds.length) {
      return null;
    }
    const copy: string[] = [];
    for (const id of path) {
      if (typeof id !== 'string' || !available.has(id) || used.has(id)) {
        return null;
      }
      used.add(id);
      copy.push(id);
    }
    paths.push(copy);
  }
  const edges = edgeSet(paths);
  const seen = new Set<string>();
  const skips: TnutWiring['skips'] = [];
  let total = (candidate.initialSkip as number | undefined) ?? 0;
  for (const skip of candidate.skips) {
    if (
      !record(skip) ||
      typeof skip.from !== 'string' ||
      typeof skip.to !== 'string' ||
      typeof skip.count !== 'number' ||
      !Number.isInteger(skip.count) ||
      skip.count < 1 ||
      skip.count > MAX_WIRING_SKIP
    ) {
      return null;
    }
    const key = edgeKey(skip.from, skip.to);
    total += skip.count;
    if (!edges.has(key) || seen.has(key) || total > MAX_WIRING_TOTAL_SKIPS) {
      return null;
    }
    seen.add(key);
    skips.push({ from: skip.from, to: skip.to, count: skip.count });
  }
  return {
    direction: candidate.direction as CableDirection,
    startCorner: candidate.startCorner as CableStartCorner,
    paths,
    skips,
    ...(candidate.initialSkip !== undefined ? { initialSkip: candidate.initialSkip as number } : {}),
  };
}
export function wallFrame(layout: Pick<TnutLayout, 'corners'>) {
  const { topLeft, topRight, bottomRight, bottomLeft } = layout.corners;
  if (!isValidTnutCorners(layout.corners)) {
    return null;
  }
  const toUnit = homographyFromAnchors(
    [topLeft, topRight, bottomRight, bottomLeft].map(({ x, y }) => [x, y]),
    { width: 1, height: 1 },
  );
  return { toUnit, toWall: invert(toUnit) };
}
/** Offsets are applied in the calibrated grid plane, as in CRUX, before projection. */
export function generateLedPositions(layout: TnutLayout): LedPosition[] {
  if (!layout.ledPlacement) {
    return [];
  }
  if (layout.ledPlacement === 'stripe') {
    return layout.ledPositions ?? [];
  }
  let points: (TnutPoint & { hole?: TnutPoint })[] = [];
  if (layout.ledPlacement === 'alternating' && layout.pattern === 'offset') {
    points = generateTnutGrid({ ...layout, pattern: 'offset', firstRowOffset: !layout.firstRowOffset });
  } else {
    const frame = wallFrame(layout);
    const customDistances =
      layout.pattern === 'custom'
        ? layout.holes
            .map((hole, index) =>
              Math.min(
                ...layout.holes
                  .filter((_, other) => other !== index)
                  .map((other) => Math.hypot(other.x - hole.x, other.y - hole.y)),
              ),
            )
            .filter((distance) => Number.isFinite(distance) && distance > 1e-8)
            .sort((left, right) => left - right)
        : [];
    const customSpacing = customDistances[Math.floor(customDistances.length / 2)] ?? 0.1;
    const columnStep =
      (layout.pattern === 'offset' && layout.columnConvention === 'all' ? 2 : 1) / Math.max(1, layout.columns - 1);
    const rowStep = 1 / Math.max(1, layout.rows - 1);
    for (const hole of layout.holes) {
      const offsets = layout.ledPlacement === 'sides' ? [-columnStep / 10, columnStep / 10] : [0];
      for (const offset of offsets) {
        if (layout.pattern === 'custom' && layout.ledPlacement !== 'center') {
          points.push({
            x: hole.x + (layout.ledPlacement === 'sides' ? (Math.sign(offset) * customSpacing) / 10 : 0),
            y: hole.y + (layout.ledPlacement === 'below' ? customSpacing / 2 : 0),
            hole: { ...hole },
          });
          continue;
        }
        if (layout.ledPlacement === 'center') {
          points.push({ ...hole, hole: { ...hole } });
          continue;
        }
        if (frame) {
          const [x, y] = mapPoint(frame.toUnit, hole.x, hole.y);
          const [mappedX, mappedY] = mapPoint(
            frame.toWall,
            x + offset,
            y + (layout.ledPlacement === 'below' ? rowStep / 2 : 0),
          );
          points.push({ x: mappedX, y: mappedY, hole: { ...hole } });
        } else {
          const horizontal = layout.corners.topRight;
          const vertical = layout.corners.bottomLeft;
          const origin = layout.corners.topLeft;
          points.push({
            hole: { ...hole },
            x:
              hole.x +
              offset * (horizontal.x - origin.x) +
              (layout.ledPlacement === 'below' ? (rowStep / 2) * (vertical.x - origin.x) : 0),
            y:
              hole.y +
              offset * (horizontal.y - origin.y) +
              (layout.ledPlacement === 'below' ? (rowStep / 2) * (vertical.y - origin.y) : 0),
          });
        }
      }
    }
  }
  const seen = new Set<string>();
  return points
    .filter((point) => {
      const key = `${point.x.toFixed(8)}:${point.y.toFixed(8)}`;
      if (!boundedPoint(point) || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .slice(0, MAX_LED_POSITIONS)
    .map((point) => ({ ...point, id: `led-${point.x.toFixed(8)}-${point.y.toFixed(8)}` }));
}
/** Calibrated row/column grouping shared by cable order and the row-major LED test. */
function ledGroups(leds: LedPosition[], direction: 'horizontal' | 'vertical', layout?: TnutLayout) {
  const frame = layout ? wallFrame(layout) : null;
  const projected = leds.map((point) => {
    const [x, y] = frame ? mapPoint(frame.toUnit, point.x, point.y) : [point.x, point.y];
    return { id: point.id, x, y };
  });
  const primary = direction === 'horizontal' ? 'y' : 'x';
  const secondary = direction === 'horizontal' ? 'x' : 'y';
  const sorted = projected.sort((left, right) => left[primary] - right[primary] || left[secondary] - right[secondary]);
  // A `sides` pair sits 0.2 of a step apart. Staying under that keeps float noise from choosing each column's order.
  const tolerance = layout ? 0.15 / Math.max(1, (direction === 'horizontal' ? layout.rows : layout.columns) - 1) : 0.01;
  const groups: (typeof projected)[] = [];
  for (const point of sorted) {
    const group = groups.at(-1);
    if (!group || Math.abs(point[primary] - group[0][primary]) > tolerance) {
      groups.push([point]);
    } else {
      group.push(point);
    }
  }
  for (const group of groups) {
    group.sort((left, right) => left[secondary] - right[secondary]);
  }
  return groups;
}
export function createWiring(
  leds: LedPosition[],
  direction: CableDirection,
  startCorner: CableStartCorner,
  layout?: TnutLayout,
  units: readonly (readonly string[])[] = [],
): TnutWiring {
  const wiring: TnutWiring = { direction, startCorner, paths: [], skips: [] };
  if (direction === 'custom' || !leds.length) {
    return wiring;
  }
  const byId = new Map(leds.map((led) => [led.id, led]));
  const stripes =
    layout?.ledPlacement === 'stripe' ? (layout.ledStripes?.stripes.map((stripe) => stripe.ledIds) ?? []) : [];
  const stripeMembers = new Set(stripes.flat());
  const cableUnits = [...stripes, ...units.filter((unit) => !unit.some((id) => stripeMembers.has(id)))];
  const unitStarts = new Map<string, { midpoint: LedPosition; members: string[] }>();
  const unitEnds = new Set<string>();
  const usedMembers = new Set<string>();
  const frame = cableUnits.length && layout ? wallFrame(layout) : null;
  for (const unit of cableUnits) {
    if (!unit.length || new Set(unit).size !== unit.length || unit.some((id) => !byId.has(id) || usedMembers.has(id))) {
      continue;
    }
    const firstId = unit[0];
    const first = byId.get(firstId)!;
    const second = byId.get(unit[unit.length - 1])!;
    const [firstX, firstY] = frame ? mapPoint(frame.toUnit, first.x, first.y) : [first.x, first.y];
    const [secondX, secondY] = frame ? mapPoint(frame.toUnit, second.x, second.y) : [second.x, second.y];
    const along = direction === 'horizontal' ? firstX - secondX : firstY - secondY;
    const across = direction === 'horizontal' ? firstY - secondY : firstX - secondX;
    unitStarts.set(firstId, {
      midpoint: {
        id: firstId,
        x: unit.reduce((total, id) => total + byId.get(id)!.x, 0) / unit.length,
        y: unit.reduce((total, id) => total + byId.get(id)!.y, 0) / unit.length,
      },
      members: (Math.abs(along) > 1e-8 ? along : across) <= 0 ? [...unit] : [...unit].reverse(),
    });
    for (const id of unit) {
      usedMembers.add(id);
    }
    for (const id of unit.slice(1)) {
      unitEnds.add(id);
    }
  }
  const stops = leds.filter(({ id }) => !unitEnds.has(id)).map((led) => unitStarts.get(led.id)?.midpoint ?? led);
  const groups = ledGroups(stops, direction, layout);
  const reversePrimary = direction === 'horizontal' ? startCorner[0] === 'b' : startCorner[1] === 'r';
  const reverseSecondary = direction === 'horizontal' ? startCorner[1] === 'r' : startCorner[0] === 'b';
  if (reversePrimary) {
    groups.reverse();
  }
  const path: string[] = [];
  groups.forEach((group, index) => {
    const backwards = reverseSecondary !== (index % 2 === 1);
    if (backwards) {
      group.reverse();
    }
    for (const { id } of group) {
      const members = unitStarts.get(id)?.members;
      if (members && stripeMembers.has(id)) {
        const entry = byId.get(path[path.length - 1]) ?? {
          x: startCorner[1] === 'r' ? 1 : 0,
          y: startCorner[0] === 'b' ? 1 : 0,
        };
        const first = byId.get(members[0])!;
        const last = byId.get(members[members.length - 1])!;
        const firstDistance = (first.x - entry.x) ** 2 + (first.y - entry.y) ** 2;
        const lastDistance = (last.x - entry.x) ** 2 + (last.y - entry.y) ** 2;
        path.push(...(lastDistance < firstDistance ? [...members].reverse() : members));
      } else {
        const resolveGroupTraversal = () => {
          if (members) {
            if (backwards) {
              return [...members].reverse();
            }
            return members;
          }
          return [id];
        };
        path.push(...resolveGroupTraversal());
      }
    }
  });
  wiring.paths = [path];
  return wiring;
}
/** Append to a section's output, defaulting to the final tail; never branch or revisit an LED. */
export function extendWiring(wiring: TnutWiring, ids: string[], from?: string): TnutWiring {
  const section = from === undefined ? wiring.paths.length - 1 : wiring.paths.findIndex((path) => path.at(-1) === from);
  // A selected end can disappear after Undo or another cable edit. Do not move
  // that edit silently to a different section or turn an interior LED into a branch.
  if (from !== undefined && section < 0) {
    return wiring;
  }
  const used = new Set(wiring.paths.flat());
  const additions: string[] = [];
  for (const id of ids) {
    if (used.size >= MAX_LED_POSITIONS) {
      break;
    }
    if (!id || id.length > 100 || used.has(id)) {
      continue;
    }
    used.add(id);
    additions.push(id);
  }
  if (!additions.length) {
    return wiring;
  }
  const paths = wiring.paths.slice();
  if (section >= 0) {
    paths[section] = [...paths[section], ...additions];
  } else {
    paths.push(additions);
  }
  return { ...wiring, paths };
}
function withPaths(wiring: TnutWiring, paths: string[][]): TnutWiring {
  const edges = edgeSet(paths);
  return { ...wiring, paths, skips: wiring.skips.filter((skip) => edges.has(edgeKey(skip.from, skip.to))) };
}
/**
 * Join free endpoints only; reversing a run never changes its physical gap counts.
 * The joined run stays at the earlier section's place and direction, so tap order
 * cannot renumber the physical LEDs.
 */
export function connectWiring(wiring: TnutWiring, from: string, to: string): TnutWiring {
  if (from === to) {
    return wiring;
  }
  const paths = wiring.paths.map((path) => [...path]);
  let first = paths.findIndex((path) => path.includes(from));
  let second = paths.findIndex((path) => path.includes(to));
  if (paths.length && first < 0 && second < 0) {
    return wiring;
  }
  if (first < 0) {
    paths.push([from]);
    first = paths.length - 1;
  }
  if (second < 0) {
    paths.push([to]);
    second = paths.length - 1;
  }
  if (first === second) {
    return wiring;
  }
  const [earlier, later, earlierEnd, laterEnd] = first < second ? [first, second, from, to] : [second, first, to, from];
  const head = paths[earlier],
    tail = paths[later];
  if ((head[0] !== earlierEnd && head.at(-1) !== earlierEnd) || (tail[0] !== laterEnd && tail.at(-1) !== laterEnd)) {
    return wiring;
  }
  if (head[0] === earlierEnd) {
    head.reverse();
  }
  if (tail.at(-1) === laterEnd) {
    tail.reverse();
  }
  head.push(...tail);
  return withPaths(
    wiring,
    paths.filter((_, index) => index !== later),
  );
}
export function cutWiring(wiring: TnutWiring, from: string, to: string): TnutWiring {
  for (let pathIndex = 0; pathIndex < wiring.paths.length; pathIndex++) {
    const path = wiring.paths[pathIndex];
    const index = path.findIndex(
      (id, index) => index < path.length - 1 && edgeKey(id, path[index + 1]) === edgeKey(from, to),
    );
    if (index >= 0) {
      return withPaths(
        wiring,
        wiring.paths.flatMap((entry, position) =>
          position === pathIndex ? [path.slice(0, index + 1), path.slice(index + 1)] : [[...entry]],
        ),
      );
    }
  }
  return wiring;
}
/** Skips are undirected: a stored skip counts for its connection in either direction. */
export function wiringSkipCount(wiring: TnutWiring | undefined, from: string, to: string): number {
  const key = edgeKey(from, to);
  return wiring?.skips.find((skip) => edgeKey(skip.from, skip.to) === key)?.count ?? 0;
}
export function setWiringSkip(wiring: TnutWiring, from: string, to: string, count: number): TnutWiring {
  if (!validSkipCount(count) || !edgeSet(wiring.paths).has(edgeKey(from, to))) {
    return wiring;
  }
  const aggregate =
    wiring.skips
      .filter((skip) => edgeKey(skip.from, skip.to) !== edgeKey(from, to))
      .reduce((total, skip) => total + skip.count, wiring.initialSkip ?? 0) + count;
  if (aggregate > MAX_WIRING_TOTAL_SKIPS) {
    return wiring;
  }
  return {
    ...wiring,
    skips: [
      ...wiring.skips.filter((skip) => edgeKey(skip.from, skip.to) !== edgeKey(from, to)),
      ...(count ? [{ from, to, count }] : []),
    ],
  };
}
/** Invalid edits are no-ops, matching edge-gap edits and persisted bounds. */
export function setWiringInitialSkip(wiring: TnutWiring, count: number): TnutWiring {
  if (!validSkipCount(count) || (wiring.initialSkip ?? 0) === count) {
    return wiring;
  }
  if (wiring.skips.reduce((total, skip) => total + skip.count, count) > MAX_WIRING_TOTAL_SKIPS) {
    return wiring;
  }
  return { ...wiring, initialSkip: count };
}
export function assignLedIndices(wiring: TnutWiring): { id: string; index: number }[] {
  const skips = new Map(wiring.skips.map((skip) => [edgeKey(skip.from, skip.to), skip.count]));
  let index = wiring.initialSkip ?? 0;
  return wiring.paths.flatMap((path) =>
    path.map((id, position) => {
      if (position) {
        index += skips.get(edgeKey(path[position - 1], id)) ?? 0;
      }
      return { id, index: index++ };
    }),
  );
}
/**
 * How many LEDs the controller must drive for this wiring: one past the highest physical index,
 * so skipped LEDs count too. `null` when nothing is wired yet.
 */
export function requiredLedCount(wiring: TnutWiring | undefined): number | null {
  if (!wiring) {
    return null;
  }
  let highest = -1;
  for (const { index } of assignLedIndices(wiring)) {
    highest = Math.max(highest, index);
  }
  return highest < 0 ? null : highest + 1;
}
/** Physical LED indices in top-to-bottom rows, left-to-right within every row. */
export function rowMajorLedIndices(leds: LedPosition[], wiring: TnutWiring, layout?: TnutLayout): number[] {
  const indices = new Map(assignLedIndices(wiring).map(({ id, index }) => [id, index]));
  const ordered: number[] = [];
  for (const group of ledGroups(leds, 'horizontal', layout)) {
    for (const point of group) {
      const index = indices.get(point.id);
      if (index !== undefined) {
        ordered.push(index);
      }
    }
  }
  return ordered;
}
/** Hits along the stroke are ordered by traversal, with each LED visited once. */
export function traceLedPath(leds: LedPosition[], polyline: TnutPoint[], tolerance: number): string[] {
  if (!(tolerance >= 0) || !polyline.length || !leds.length) {
    return [];
  }
  const hits: string[] = [];
  const seen = new Set<string>();
  // Index once per completed gesture. Each short segment only visits LEDs in
  // its padded x-range, instead of allocating a candidate for every LED.
  const byX = leds.map((point, order) => ({ point, order })).sort((left, right) => left.point.x - right.point.x);
  const toleranceSquared = tolerance * tolerance;
  for (let index = 0; index < polyline.length; index++) {
    const start = polyline[Math.max(0, index - 1)],
      end = polyline[index];
    const minX = Math.min(start.x, end.x) - tolerance,
      maxX = Math.max(start.x, end.x) + tolerance;
    const minY = Math.min(start.y, end.y) - tolerance,
      maxY = Math.max(start.y, end.y) + tolerance;
    let first = 0,
      last = byX.length;
    while (first < last) {
      const middle = (first + last) >>> 1;
      if (byX[middle].point.x < minX) {
        first = middle + 1;
      } else {
        last = middle;
      }
    }
    const dx = end.x - start.x,
      dy = end.y - start.y,
      lengthSquared = dx * dx + dy * dy;
    const candidates: { id: string; order: number; progress: number; distanceSquared: number }[] = [];
    for (let candidate = first; candidate < byX.length; candidate++) {
      const { point, order } = byX[candidate];
      if (point.x > maxX) {
        break;
      }
      if (point.y < minY || point.y > maxY || seen.has(point.id)) {
        continue;
      }
      const progress = lengthSquared
        ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared))
        : 0;
      const offsetX = point.x - start.x - progress * dx,
        offsetY = point.y - start.y - progress * dy;
      const distanceSquared = offsetX * offsetX + offsetY * offsetY;
      if (distanceSquared <= toleranceSquared) {
        candidates.push({ id: point.id, order, progress, distanceSquared });
      }
    }
    candidates.sort(
      (left, right) =>
        left.progress - right.progress || left.distanceSquared - right.distanceSquared || left.order - right.order,
    );
    for (const hit of candidates) {
      if (seen.has(hit.id)) {
        continue;
      }
      seen.add(hit.id);
      hits.push(hit.id);
    }
  }
  return hits;
}
