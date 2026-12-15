type ReplayResponse = { response: unknown };

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);
}

/**
 * Recorded tick metadata can be unknown, never guessed from other metadata.
 * Reject any recording that already contains the requested field, and clone
 * every visited object so replay cannot change the recorded response bytes.
 */
function addUnknownField(
  source: unknown,
  anchor: 'isNoMatch' | 'hasBetaVideo',
  field: 'characteristics' | 'hasTickBetaVideo',
): { adapted: unknown } | null {
  if (Array.isArray(source)) {
    const adapted: unknown[] = [];
    for (const child of source) {
      const result = addUnknownField(child, anchor, field);
      if (!result) {
        return null;
      }
      adapted.push(result.adapted);
    }
    return { adapted };
  }
  if (!isRecord(source)) {
    return { adapted: source };
  }
  if (field in source) {
    return null;
  }
  const adapted: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(source)) {
    const result = addUnknownField(child, anchor, field);
    if (!result) {
      return null;
    }
    adapted[key] = result.adapted;
    if (key === anchor) {
      adapted[field] = null;
    }
  }
  return { adapted };
}

function adaptResponse(
  response: unknown,
  anchor: 'isNoMatch' | 'hasBetaVideo',
  field: 'characteristics' | 'hasTickBetaVideo',
): ReplayResponse | null {
  if (!isRecord(response) || response.data === undefined) {
    return null;
  }
  const result = addUnknownField(response.data, anchor, field);
  return result ? { response: { ...response, data: result.adapted } } : null;
}

/** Accept only the exact nullable selection after every recorded tick marker. */
function withoutAddedSelection(requested: string, anchor: string, field: string): string | null {
  const pieces = requested.split(`${anchor} ${field}`);
  if (
    pieces.length < 2 ||
    requested.split(anchor).length !== pieces.length ||
    requested.split(field).length !== pieces.length
  ) {
    return null;
  }
  return pieces.join(anchor);
}

/** Normalized documents only; the caller owns the permitted operation names. */
export function replayTickCharacteristics(
  requested: string,
  recorded: string,
  response: unknown,
): ReplayResponse | null {
  if (withoutAddedSelection(requested, 'isNoMatch', 'characteristics') !== recorded) {
    return null;
  }
  return adaptResponse(response, 'isNoMatch', 'characteristics');
}

/**
 * Exact per-ascent availability was not recorded. A climb-wide beta badge
 * cannot establish it, so nullable unknown is the only honest replay answer.
 * The fallback composes with the earlier nullable characteristics addition.
 */
export function replayAscentBetaAvailability(
  requested: string,
  recorded: string,
  response: unknown,
  fallback: (legacyDocument: string) => ReplayResponse | null,
): ReplayResponse | null {
  const legacy = withoutAddedSelection(requested, 'hasBetaVideo', 'hasTickBetaVideo');
  if (legacy === null) {
    return null;
  }
  const compatible = legacy === recorded ? { response } : fallback(legacy);
  return compatible ? adaptResponse(compatible.response, 'hasBetaVideo', 'hasTickBetaVideo') : null;
}
