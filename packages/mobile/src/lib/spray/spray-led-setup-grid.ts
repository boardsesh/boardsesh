import {
  DEFAULT_TNUT_CORNERS,
  type CableDirection,
  type CableStartCorner,
  type TnutLayout,
} from '@boardsesh/spray-wall-geometry';

export function defaultLayout(photoKey: string): TnutLayout {
  return {
    version: 1,
    columnConvention: 'all',
    photoKey,
    pattern: 'grid',
    rows: 8,
    columns: 8,
    firstRowOffset: false,
    corners: DEFAULT_TNUT_CORNERS,
    holes: [],
  };
}

/** Compare only the inputs that require rebuilding each step of the LED setup. */
export function gridSignature(layout: TnutLayout): string {
  return JSON.stringify([
    layout.pattern,
    layout.rows,
    layout.columns,
    layout.firstRowOffset,
    layout.corners,
    layout.columnConvention,
  ]);
}

export function ledSignature(layout: TnutLayout): string {
  return JSON.stringify([gridSignature(layout), layout.holes, layout.ledPlacement]);
}

export function wiringSignature(layout: TnutLayout, axis: CableDirection, corner: CableStartCorner): string {
  return JSON.stringify([layout.ledPositions?.map(({ id }) => id), axis, corner]);
}

/** Repeated Back → Align should project from the installation, not an
 * intermediate crop that may have clipped the ends of a strip. Once the
 * user edits the installation itself, those edits become the new source. */
export function resetAlignmentSource(
  review: { original: TnutLayout; projected: TnutLayout } | null,
  draft: TnutLayout,
  generatedLeds: string | null,
): TnutLayout | null {
  if (!review) {
    return null;
  }
  const { original, projected } = review;
  const before = { ...draft, corners: projected.corners };
  if (
    gridSignature(before) !== gridSignature(projected) ||
    (before.ledPositions && generatedLeds !== ledSignature(before))
  ) {
    return null;
  }
  const fields = Object.keys(before) as (keyof TnutLayout)[];
  return fields.every((key) => before[key] === projected[key]) ? original : before;
}
