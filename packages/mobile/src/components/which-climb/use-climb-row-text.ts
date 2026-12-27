import type { TickStatus } from '@boardsesh/shared-schema';
import { useTranslation } from 'react-i18next';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { projectOf, type ClimbItem } from '../../lib/which-climb/which-climb-list';
import { useReviewText } from '../attempts/review-text';
import { formatLogResult } from '../play-drawer/logbook/log-lines';

/** What the row says next to the picture. `note` is why it is there: when it was logged or lit, and how it went. */
export type ClimbRowText = { name: string; detail: string; note?: string };

/** `status` is of the log that an offer is on. */
export function useClimbRowText(item: ClimbItem, status?: TickStatus): ClimbRowText {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { t: climbs } = useTranslation('climbs');
  const { join, boardOf, angleOf, evidence } = useReviewText();
  const project = projectOf(item);
  const name = project.climbName || session('detail.unknownClimb');
  switch (item.kind) {
    case 'offer': {
      const { kind, tickAt, wallAt } = item.choice;
      const when = evidence({ loggedAt: tickAt, litAt: wallAt }) ?? (project.tickUuid && t('attempts.linked'));
      const result = status && (status === 'attempt' ? t('bulk.attempt') : t('bulk.ascent'));
      const note = join(kind === 'suggested' && t('bulk.suggested'), result, when);
      return { name, detail: boardOf(project), note: note || undefined };
    }
    case 'log': {
      const { boardDisplayName, angle, isMirror, status: went, attemptCount, climbedAt } = item.log;
      const board = boardDisplayName
        ? join(t('share.board', { board: boardDisplayName, angle }), isMirror && t('attempts.mirror'))
        : boardOf(project);
      const result = formatLogResult({ status: went, is_ascent: went !== 'attempt', tries: attemptCount }, session);
      return { name, detail: board, note: join(result, formatRelativeTime(climbedAt)) };
    }
    case 'climb': {
      const setter = item.climb.setter_username;
      // The board is in the title over it.
      return { name, detail: join(angleOf(project), setter && climbs('card.title.setBy', { setter })) };
    }
  }
}
