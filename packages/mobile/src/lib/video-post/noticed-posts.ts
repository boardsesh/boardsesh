// The posts a message on the phone has told about already, because the climber was in another app or had the phone
// locked when they went up (`background-work.ts`). Back in the app, the toast doesn't say again that they are up: they
// heard it once. It still says when only the climber can watch one, which the message doesn't know.

const noticed = new Set<string>();

export function markNoticed(ids: readonly string[]): void {
  ids.forEach((id) => noticed.add(id));
}

/** True when the message told about every one of them. Each is forgotten then, so it only counts once. */
export function takeNoticed(ids: readonly string[]): boolean {
  if (ids.length === 0 || !ids.every((id) => noticed.has(id))) {
    return false;
  }
  ids.forEach((id) => noticed.delete(id));
  return true;
}
