import { isStackStateLike, resolveAppStackState } from './phone-split-player';
import { isAnySheetVisible } from './sheet-visibility-store';

/**
 * The app's own pages that are plain pushes over the tabs. A page missing here
 * counts as covering, which only means its message comes as a dialog.
 */
const isPlainPage = (routeName: string) =>
  routeName === '(tabs)' || routeName === 'settings' || routeName.startsWith('users/');
/** The one page inside a tab that is a modal: the summary after a session. */
const MODAL_IN_A_TAB = 'summary';

/**
 * Whether that summary is open, on top or under the pages opened from it. iOS
 * draws a toast behind all of those, and none of them can tell.
 */
export function isSessionSummaryOpen(rootState: unknown): boolean {
  return (resolveAppStackState(rootState)?.routes ?? []).some(({ state }) => {
    let nested = state;
    while (isStackStateLike(nested)) {
      if (nested.routes.some(({ name }) => name === MODAL_IN_A_TAB)) {
        return true;
      }
      nested = nested.routes[nested.index]?.state;
    }
    return false;
  });
}

/**
 * Whether a toast shown now can be seen. iOS draws toasts behind a sheet and
 * behind any modal page. For words that arrive long after the tap, when nobody
 * knows what is on screen: a toast when this is true, a dialog (`useTell`) when
 * it is not.
 *
 * Every page of the stack has to be plain, not only the top one: whatever is
 * pushed over a modal page is presented as a modal too.
 */
export function isToastInSight(rootState: unknown): boolean {
  const appStack = resolveAppStackState(rootState);
  return (
    appStack !== null &&
    !isAnySheetVisible() &&
    appStack.routes.every(({ name }) => isPlainPage(name)) &&
    !isSessionSummaryOpen(rootState)
  );
}
