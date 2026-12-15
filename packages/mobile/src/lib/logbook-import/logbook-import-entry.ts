import { isLogbookImportBrand } from './logbook-import-model';

type Href = string | { pathname: string; params: Record<string, string> };

/**
 * Where the logbook's "link your account" card goes. With "Bring your logbook"
 * on, its route, opened on the climber's board when Boardsesh can copy from it.
 * Off, Connected apps as before. `entry` tells the list's analytics which door it was.
 */
export function boardLinkPromptHref(logbookImportEnabled: boolean, boardType: string | null | undefined): Href {
  if (!logbookImportEnabled) {
    return '/settings/integrations';
  }
  return isLogbookImportBrand(boardType)
    ? { pathname: '/import-logbook', params: { board: boardType, entry: 'link_prompt' } }
    : { pathname: '/import-logbook', params: { entry: 'link_prompt' } };
}
