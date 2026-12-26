import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { TFunction } from 'i18next';
import type { ConfirmOptions } from '../../providers/dialog-provider';
import type { CountVideos } from '../climb-videos/use-videos-on-logs';
import { logbookDeleteConfirmation } from './logbook-delete-confirmation';

/**
 * Asks before logs go. The answer is the logs whose videos go with them: those that the question was about, and
 * no others. Where nobody could say how many there are, the question doesn't mention them and none go. Null
 * when they said no.
 */
export async function askToDeleteLogs(
  entries: readonly AscentFeedItem[],
  countVideos: CountVideos,
  confirm: (question: ConfirmOptions) => Promise<boolean>,
  t: TFunction<'you'>,
): Promise<{ withVideos: ReadonlySet<string> } | null> {
  const counts = await countVideos(entries.map(({ uuid }) => uuid));
  const withVideos = entries.map(({ uuid }) => uuid).filter((uuid) => (counts.get(uuid) ?? 0) > 0);
  const videoCount = withVideos.reduce((sum, uuid) => sum + (counts.get(uuid) ?? 0), 0);
  const isSure = await confirm(logbookDeleteConfirmation(t, entries, videoCount));
  return isSure ? { withVideos: new Set(withVideos) } : null;
}
