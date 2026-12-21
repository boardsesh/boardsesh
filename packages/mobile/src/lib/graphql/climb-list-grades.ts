import { SEARCH_CLIMBS } from './operations';
import {
  GET_PLAYLIST_CLIMBS,
  GET_SMART_PLAYLIST,
  type GetPlaylistClimbsInput,
} from '@boardsesh/graphql/operations/playlists';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';

const climbLists = new Map([
  [SEARCH_CLIMBS, 'searchClimbs'],
  [GET_PLAYLIST_CLIMBS, 'playlistClimbs'],
  [GET_SMART_PLAYLIST, 'smartPlaylist'],
] as const);

type ListInput = Partial<GetPlaylistClimbsInput> & Pick<ClimbSearchInput, 'useMyGrades' | 'onlyDrafts'>;
type ListPage = { climbs: { myDifficulty?: number | null }[] };

function projectsGrade(document: string, input?: ListInput): boolean {
  if (document === SEARCH_CLIMBS) {
    return !!input?.useMyGrades && !input.onlyDrafts;
  }
  const view = input?.view;
  if (!view?.useMyGrades || !(view.minGrade || view.maxGrade || view.sortBy === 'difficulty')) {
    return false;
  }
  // A playlist without a complete active board uses the public grade.
  return document === GET_PLAYLIST_CLIMBS && input?.boardName
    ? input.layoutId != null && input.angle != null
    : !!input?.activeBoardName && input.activeLayoutId != null && input.activeAngle != null;
}

/** GraphQL returns null for a selected field even when a public search left
 * it out. Match SQLite: only a projected null means "no personal grade". */
export function normalizeClimbListGrades<Response>(document: string, variables: unknown, response: Response): Response {
  const root = climbLists.get(document);
  if (!root || projectsGrade(document, (variables as { input?: ListInput } | undefined)?.input)) {
    return response;
  }
  const page = (response as Partial<Record<typeof root, ListPage>>)?.[root];
  if (!page?.climbs?.some((climb) => climb.myDifficulty === null)) {
    return response;
  }
  const climbs = page.climbs.map((climb) => {
    if (climb.myDifficulty !== null) {
      return climb;
    }
    const { myDifficulty: _unprojected, ...remaining } = climb;
    return remaining;
  });
  return { ...response, [root]: { ...page, climbs } };
}
