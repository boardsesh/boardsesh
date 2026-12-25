import { memo, useCallback, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useClimbLaterStatus, useIsSavedForLater } from '../../hooks/use-climb-later-saves';
import { useClimbLaterTaps, type ClimbLaterTapSource } from '../../hooks/use-climb-later-taps';
import { isClimbLaterViewer, type ClimbLaterTarget } from '../../lib/climb-later/climb-later-session';
import { ClimbLaterBookmarkSpace, ClimbLaterBookmarkView } from './ClimbLaterBookmarkView';

type BookmarkProps = {
  /** The climb as it was climbed: its angle and mirror are kept with the save. */
  target: ClimbLaterTarget;
  source: ClimbLaterTapSource;
  climbName: string;
};

/** Null where there is nothing to offer: signed out, still loading, or a server without Climb later. */
function useBookmark({ target, source, climbName }: BookmarkProps) {
  const isSaved = useIsSavedForLater(target);
  const { tapBookmark } = useClimbLaterTaps();
  const onPress = useCallback(() => tapBookmark(target, source, climbName), [tapBookmark, target, source, climbName]);
  return isSaved === null ? null : { isSaved, onPress };
}

/** Listens to its own climb only, so a save renders again just the bookmarks of that climb. */
const RowBookmark = memo(function RowBookmark({ isSpoken, ...props }: BookmarkProps & { isSpoken: boolean }) {
  const { t } = useTranslation('common');
  const bookmark = useBookmark(props);
  if (!bookmark) {
    return null;
  }
  return (
    <ClimbLaterBookmarkView
      place="row"
      isSaved={bookmark.isSaved}
      onPress={bookmark.onPress}
      accessibilityLabel={isSpoken ? `${t('climbLater.title')}, ${props.climbName}` : undefined}
      accessibilityHint={isSpoken ? t('climbLater.hint') : undefined}
    />
  );
});

export type RowBookmarkOptions = {
  /** Null for a climb the list could never show: no bookmark, but its place, beside rows that have one. */
  target: ClimbLaterTarget | null;
  source: ClimbLaterTapSource;
  climbName: string | null | undefined;
  /** Who climbed it. Nobody gets a bookmark on their own. */
  climberId: string | null | undefined;
  /** Off in a list known to be the viewer's own. */
  isOffered?: boolean;
  /** A list with other climbers in it: the viewer's own rows leave the bookmark's width empty. */
  isMixed?: boolean;
  /** The row's menu has the same action, so a screen reader skips the bookmark. Without a menu it is read out. */
  hasMenu: boolean;
};

/**
 * What goes at the end of a row. Undefined when that is nothing, so the row can
 * lay itself out as if there were no bookmarks: an element that draws nothing
 * would still move the grade.
 */
export function useRowBookmark({
  target,
  source,
  climbName,
  climberId,
  isOffered = true,
  isMixed = false,
  hasMenu,
}: RowBookmarkOptions): ReactElement | undefined {
  const isReady = useClimbLaterStatus() === 'ready';
  if (!isReady || !isOffered) {
    return undefined;
  }
  if (isClimbLaterViewer(climberId)) {
    return isMixed ? <ClimbLaterBookmarkSpace /> : undefined;
  }
  return target && climbName ? (
    <RowBookmark target={target} source={source} climbName={climbName} isSpoken={!hasMenu} />
  ) : (
    <ClimbLaterBookmarkSpace />
  );
}

/** The bookmark beside a card's climb, a button of its own for a screen reader. */
export const ClimbLaterCardBookmark = memo(function ClimbLaterCardBookmark({
  climberId,
  ...props
}: BookmarkProps & {
  /** Who climbed or set it. Nobody gets a bookmark on their own. */
  climberId?: string | null;
}) {
  const { t } = useTranslation('common');
  const bookmark = useBookmark(props);
  if (!bookmark || isClimbLaterViewer(climberId)) {
    return null;
  }
  return (
    <ClimbLaterBookmarkView
      place="card"
      isSaved={bookmark.isSaved}
      onPress={bookmark.onPress}
      accessibilityLabel={`${t('climbLater.title')}, ${props.climbName}`}
      accessibilityHint={t('climbLater.hint')}
    />
  );
});
