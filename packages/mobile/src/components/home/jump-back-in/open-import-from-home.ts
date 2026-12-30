import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../../lib/analytics';
import { hiddenImportCard } from '../../../lib/attempts/hidden-import-card';
import type { Archive } from '../../../lib/attempts/use-archive';
import { openImported } from '../../../lib/long-tasks/adapters/open-imported';
import type { ImportStep } from '../../attempts/open-review';

type ImportTap = 'importCheck' | 'importWorking' | 'importDone' | 'importRetry' | 'importHide' | 'post';

export const trackImportTap = (target: ImportTap) =>
  track(SHARED_EVENTS.HomeSectionTapped, { section: 'jumpBackIn', target });

const OPENS = { check: 'importCheck', working: 'importWorking', done: 'importDone' } as const;

export function openImportFromHome(step: ImportStep): void {
  trackImportTap(OPENS[step]);
  void openImported(step, 'home');
}

/** All that waits, from any import. With a step only the last import would open. */
export function openWaitingFromHome(): void {
  trackImportTap('importCheck');
  void openImported(undefined, 'home');
}

/** Until the next import. The videos stay under Your videos. */
export function hideImportOnHome(archive: Archive, runId: string | null): void {
  trackImportTap('importHide');
  hiddenImportCard.hide(archive.key, runId);
}
