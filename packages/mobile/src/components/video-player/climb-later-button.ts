import type { TFunction } from 'i18next';
import type { SavedLineProps } from './SavedLine';
import type { RailButton } from './VideoRail';

/** What the last tap came to, for the line above the climber. A climb that was taken off needs no line. */
export type ClimbLaterNews = 'saved' | ClimbLaterProblem;
/** Why the button went back. `notRemoved` is about a climb that is still on the list. */
export type ClimbLaterProblem = 'full' | 'notSaved' | 'notRemoved';

export function problemWords(t: TFunction<'common'>, problem: ClimbLaterProblem): string {
  switch (problem) {
    case 'full':
      return t('climbLater.errors.full');
    case 'notRemoved':
      return t('climbLater.errors.notRemoved');
    case 'notSaved':
      return t('climbLater.errors.failed');
  }
}

/** One line on a small phone, which the whole story of a full list is not. That one is read out, and on the page. */
export const sheetWords = (t: TFunction<'common'>, problem: ClimbLaterProblem): string =>
  problem === 'full' ? t('climbLater.errors.fullShort') : problemWords(t, problem);

/** The bookmark on the rail. `t` is of `common`. */
export const climbLaterButton = (t: TFunction<'common'>, isSaved: boolean, onPress: () => void): RailButton => ({
  key: 'climbLater',
  icon: isSaved ? 'saved.fill' : 'save',
  label: isSaved ? t('climbLater.saved') : t('climbLater.rail'),
  // The word below changes and is a short one. What the button is stays the same, and `selected` says the rest.
  spoken: t('climbLater.title'),
  hint: isSaved ? undefined : t('climbLater.hint'),
  onPress,
  selected: isSaved,
  prominent: true,
});

export function climbLaterLine(t: TFunction<'common'>, news: ClimbLaterNews, onSeeList: () => void): SavedLineProps {
  const seeList = { label: t('climbLater.seeList'), onPress: onSeeList };
  if (news === 'saved') {
    return { words: t('climbLater.savedTo'), action: seeList };
  }
  // Making room on a full list is done there.
  return { words: problemWords(t, news), isWrong: true, action: news === 'full' ? seeList : null };
}
