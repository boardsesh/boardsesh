// Where the comp setup screens live. Like the gym screens (gym-page-route.ts),
// each is registered twice: on the root stack (`app/gyms/comps/<screen>.tsx`)
// and as a one-line re-export in the board picker's modal stack
// (`app/boards/gyms/comps/<screen>.tsx`), so a push from a gym page inside the
// picker stays inside the picker.

import type { GymPageStack } from '../gym-page/gym-page-route';

export type CompSetupScreen =
  | 'details'
  | 'overview'
  | 'category'
  | 'division'
  | 'ladder'
  | 'rung'
  | 'playlists'
  | 'spare'
  | 'roster'
  | 'entrant'
  | 'paste'
  | 'judges'
  // Running it (slice 6): the host's console and the judge pad.
  | 'console'
  | 'judge';

export type CompSetupParams = {
  gymUuid?: string;
  compUuid?: string;
  categoryUuid?: string;
  divisionUuid?: string;
  rungUuid?: string;
  entrantUuid?: string;
  playlistUuid?: string;
  /** The playlist picker: copy a whole ladder (`import`) or pick one spare (`spare`). */
  mode?: 'import' | 'spare';
};

export type CompSetupHref = { pathname: string; params: Record<string, string> };

export function compSetupHref(screen: CompSetupScreen, params: CompSetupParams, stack: GymPageStack): CompSetupHref {
  const defined: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    if (typeof value === 'string' && value.length > 0) {
      defined[name] = value;
    }
  }
  return { pathname: `${stack === 'boards' ? '/boards' : ''}/gyms/comps/${screen}`, params: defined };
}
