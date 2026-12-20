// The CI corpus has 10,002 paths. A sequence modulo three alone would
// exercise each path as either HTML or Flight for the entire hour.
export function isFlightRequest(sequence, pathCount) {
  const position = sequence % pathCount;
  const lap = Math.floor(sequence / pathCount);
  return (position + lap) % 3 === 0;
}

export function fetchClimb(origin, path, flight, sequence) {
  return fetch(`${origin}${path}${flight ? '?_rsc=' : ''}`, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: {
      ...(flight ? { rsc: '1' } : {}),
      'user-agent': `Mozilla/5.0 Chrome/${120 + (sequence % 40)}.0.0.0 Safari/537.36`,
    },
  });
}

// A navigation served a fallback HTML page is not a successful Flight render.
export function isRenderedClimb(flight, contentType, body) {
  const mime = contentType?.split(';', 1)[0].trim().toLowerCase();
  if (!body.includes('climb-similar-heading')) {
    return false;
  }
  return flight ? mime === 'text/x-component' && body.includes('"h1"') : mime === 'text/html' && /<h1[\s>]/.test(body);
}

// The minute timer can fire slightly early. Keep one drained baseline near
// the start of the final 30 minutes, regardless of total run length.
export function retentionBaselineDue(minutes, now, endAt) {
  return minutes >= 60 && now >= endAt - 30.5 * 60_000;
}

/** Rejections count as attempted traffic but deliver no climb to a visitor. */
export function renderedRateFraction(statuses, invalidClimbBodies, targetRequests) {
  return ((statuses[200] ?? 0) - invalidClimbBodies) / targetRequests;
}

/** Peak and rejection counters retain incidents between the minute samples. */
export function withinRenderBudget(samples, completed) {
  return (
    samples.at(-1)?.guard?.admitted >= completed &&
    samples.every(
      ({ guard }) => guard?.peakActive <= 16 && !guard.pressure && guard.pressureRejected === 0 && guard.deadline === 0,
    )
  );
}
