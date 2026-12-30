import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../../lib/analytics';
import { openImported } from '../../../lib/long-tasks/adapters/open-imported';
import type { ImportStep } from '../../attempts/open-review';

export const trackImportTap = (target: 'import' | 'post') =>
  track(SHARED_EVENTS.HomeSectionTapped, { section: 'jumpBackIn', target });

export function openImportFromHome(step: ImportStep): void {
  trackImportTap('import');
  void openImported(step, 'home');
}
