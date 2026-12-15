// Keeps a list row's object identity across rebuilds while its content is the
// same. The session list rebuilds every row when a page arrives: headers,
// summaries and climb rows come back as new objects even when nothing in them
// changed, and the memo'd cells would all re-render. Comparing by key and
// value hands the previous object back instead.

/** How far into nested objects and arrays the comparison looks; deeper values compare by identity. */
const MAX_DEPTH = 4;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

/** Structural equality for plain data: objects, arrays and primitives, `depth` levels down. */
export function sameRowValue(left: unknown, right: unknown, depth = MAX_DEPTH): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (depth === 0) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => sameRowValue(item, right[index], depth - 1));
  }
  if (!isPlainObject(left) || !isPlainObject(right)) {
    return false;
  }
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) {
    return false;
  }
  return leftKeys.every((key) => Object.hasOwn(right, key) && sameRowValue(left[key], right[key], depth - 1));
}

/** `next`, with each row that equals the previous build's row of the same key swapped for that object. */
export function reuseUnchangedRows<Row extends { key: string }>(next: Row[], previous: readonly Row[]): Row[] {
  if (previous.length === 0) {
    return next;
  }
  const previousByKey = new Map<string, Row>();
  for (const row of previous) {
    previousByKey.set(row.key, row);
  }
  return next.map((row) => {
    const earlier = previousByKey.get(row.key);
    return earlier && sameRowValue(earlier, row) ? earlier : row;
  });
}
