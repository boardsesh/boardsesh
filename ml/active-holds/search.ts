/** A catalogue contains single-frame climbs for the same MoonBoard layout. */
export type Climb = { uuid: string; name: string; frames: string };
type Match = { uuid: string; name: string; holds: number; exact: boolean; missing: number[] };

const lastHold = 11 * 18;

// Match every token so a damaged frame or a multi-frame sequence can't look
// like an exact match. Saved MoonBoard roles are start (42), hand (43), finish (44).
function placements(frames: string, limit: number): Set<number> {
  const token = /p([1-9]\d{0,2})r4[234]/y;
  const positions = new Set<number>();
  while (token.lastIndex < frames.length) {
    const match = token.exec(frames);
    if (!match || Number(match[1]) > limit) {
      return new Set();
    }
    positions.add(Number(match[1]));
  }
  return positions;
}

export function parseCatalogue(text: string, boardRows: 12 | 18 = 18): Climb[] {
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {
    throw new Error('Choose a JSON file with an array of MoonBoard climbs.');
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Choose a nonempty array of MoonBoard climbs.');
  }

  const seen = new Set<string>();
  return rows.map((row: unknown, index) => {
    const { uuid, name, frames } = (row ?? {}) as Partial<Climb>;
    if (
      typeof uuid !== 'string' ||
      !uuid.trim() ||
      typeof name !== 'string' ||
      typeof frames !== 'string' ||
      !placements(frames, 11 * boardRows).size
    ) {
      throw new Error(`Check climb ${index + 1}. Use a uuid, name and single frame for the selected board size.`);
    }
    if (seen.has(uuid)) {
      throw new Error(`Climb ${index + 1} repeats an earlier uuid.`);
    }
    seen.add(uuid);
    return { uuid, name, frames };
  });
}

/** Use the same keys and ANY brush as the mobile hold picker. */
export function holdsFilter(holdIds: number[]): Record<string, { ANY: 'include' }> {
  const filter: Record<string, { ANY: 'include' }> = {};
  for (const id of holdIds) {
    if (!Number.isInteger(id) || id < 1 || id > lastHold) {
      throw new Error('Choose a hold on the MoonBoard grid.');
    }
    filter[id] = { ANY: 'include' };
  }
  return filter;
}

export function search(climbs: Climb[], holdIds: number[]): Match[] {
  // Same anchored tokens as search-climbs-local. Scan the compact strings
  // first so we only allocate hold sets for climbs that contain every pick.
  const tokens = Object.keys(holdsFilter(holdIds)).map((id) => `p${id}r`);
  if (!tokens.length) {
    return [];
  }
  const matches: Match[] = [];
  for (const { uuid, name, frames } of climbs) {
    if (!tokens.every((token) => frames.includes(token))) {
      continue;
    }
    const positions = placements(frames, lastHold);
    if (positions.size) {
      const missing = [...positions].filter((id) => !holdIds.includes(id));
      matches.push({ uuid, name, holds: positions.size, exact: !missing.length, missing });
    }
  }
  return matches.sort(
    (left, right) =>
      left.holds - right.holds || left.name.localeCompare(right.name) || left.uuid.localeCompare(right.uuid),
  );
}
