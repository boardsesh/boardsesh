export type ClimbStatsKey = {
  boardType: string;
  climbUuid: string;
  angle: number;
};

export function keyOf(key: ClimbStatsKey): string {
  return `${key.boardType} ${key.climbUuid} ${key.angle}`;
}

function compareKeys(left: ClimbStatsKey, right: ClimbStatsKey): number {
  if (left.boardType !== right.boardType) {
    return left.boardType < right.boardType ? -1 : 1;
  }
  if (left.climbUuid !== right.climbUuid) {
    return left.climbUuid < right.climbUuid ? -1 : 1;
  }
  return left.angle - right.angle;
}

/** Distinct keys in one fixed order, so every writer locks pending rows in the same order. */
export function sortedDistinct(keys: readonly ClimbStatsKey[]): ClimbStatsKey[] {
  return [...new Map(keys.map((key) => [keyOf(key), key])).values()].sort(compareKeys);
}
