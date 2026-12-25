import type { TFunction } from 'i18next';
import type { SavedLineProps } from './SavedLine';
import type { RailButton } from './VideoRail';

/**
 * What the last tap came to, for the line above the climber. `removed` is only for a tap in ⋯: on the rail the button
 * itself says it.
 */
export type ClimbLaterNews = 'saved' | 'removed' | ClimbLaterProblem;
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

/** What went wrong, for the sheet of the climb. Its own row says the rest. */
export const problemOf = (news: ClimbLaterNews | null | undefined): ClimbLaterProblem | null =>
  !news || news === 'saved' || news === 'removed' ? null : news;

/** One line on a small phone, which the whole story of a full list is not. That one is read out, and on the page. */
export const sheetWords = (t: TFunction<'common'>, problem: ClimbLaterProblem): string =>
  problem === 'full' ? t('climbLater.errors.fullShort') : problemWords(t, problem);

/** The bookmark on the rail. `t` is of `common`. */
export const climbLaterButton = (t: TFunction<'common'>, isSaved: boolean, onPress: () => void): RailButton => ({
  key: 'climbLater',
  icon: isSaved ? 'saved.fill' : 'save',
  label: isSaved ? t('climbLater.saved') : t('climbLater.rail'),
  // In ⋯ there is no violet circle to say what a tap does.
  menuLabel: isSaved ? t('climbLater.remove') : t('climbLater.save'),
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
  if (news === 'removed') {
    return { words: t('climbLater.removedFrom'), action: null };
  }
  // Making room on a full list is done there.
  return { words: problemWords(t, news), isWrong: true, action: news === 'full' ? seeList : null };
}
