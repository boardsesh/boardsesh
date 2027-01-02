import { useTranslation } from 'react-i18next';
import type { HomeBoardSummary } from './home-board-summary';

export type HomeBoardPillState =
  | { kind: 'loading' }
  /** The stored board could not be read. */
  | { kind: 'failed' }
  | { kind: 'noBoard' }
  | { kind: 'board'; summary: HomeBoardSummary };

export type HomeBoardPillCopy = {
  title: string;
  /** Under the title. `place` shortens first; `angle` is never cut. */
  place: string | null;
  angle: string | null;
  /** All of it in full, whatever had to be cut on screen. */
  accessibilityLabel: string;
  accessibilityHint?: string;
};

/** The pill's words, for the pill itself and for its button on the iPhone Duo's side rail. */
export function useHomeBoardPillCopy(state: HomeBoardPillState): HomeBoardPillCopy {
  const { t } = useTranslation('feed');
  const { t: tClimbs } = useTranslation('climbs');
  const { t: tCommon } = useTranslation('common');
  switch (state.kind) {
    case 'loading': {
      const title = tCommon('actions.loading');
      return { title, place: null, angle: null, accessibilityLabel: title };
    }
    case 'failed': {
      const title = tCommon('actions.retry');
      const place = tClimbs('mobile.emptyState.boardRestoreFailed.title');
      return { title, place, angle: null, accessibilityLabel: `${title}, ${place}` };
    }
    case 'noBoard': {
      const title = t('mobile.home.boardCard.findTitle');
      return {
        title,
        place: null,
        angle: null,
        accessibilityLabel: title,
        accessibilityHint: t('mobile.home.boardCard.findBody'),
      };
    }
    case 'board': {
      const { name, place, angle } = state.summary;
      const detail = [place, angle].filter(Boolean).join(' · ');
      return {
        title: name,
        place,
        angle,
        accessibilityLabel: [t('mobile.home.boardCard.youreOn'), name, detail].filter(Boolean).join(', '),
        accessibilityHint: t('mobile.home.boardCard.switchHint'),
      };
    }
  }
}
