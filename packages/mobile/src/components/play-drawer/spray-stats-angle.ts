/**
 * Whether a spray climb's grade and sends were read at another angle than the
 * one asked about. A spray wall's climb is graded only at the angles it was
 * climbed at, so its payload can carry the nearest one's numbers: those must not
 * stand in for this angle's.
 */
export function statsAreFromAnotherSprayAngle(
  boardName: string,
  climb: { statsAngle?: number | null } | null | undefined,
  angle: number,
): boolean {
  return boardName === 'spray' && climb?.statsAngle != null && climb.statsAngle !== angle;
}
