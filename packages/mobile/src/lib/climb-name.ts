/** What the server calls a logged climb it has no name for. It is English for everybody, and never a name to keep. */
export const NO_NAME = 'Unknown Climb';

/** The name, or nothing when there is none and when the server only says that it has none. */
export function realClimbName(name: string | null | undefined): string {
  return !name?.trim() || name.trim() === NO_NAME ? '' : name;
}
