import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useIsSavedForLater } from '../../hooks/use-climb-later-saves';
import { useClimbLaterTaps, type ClimbLaterTapSource } from '../../hooks/use-climb-later-taps';
import { isClimbLaterViewer, type ClimbLaterTarget } from '../../lib/climb-later/climb-later-session';
import { ClimbLaterBookmarkSpace, ClimbLaterBookmarkView } from './ClimbLaterBookmarkView';

type BookmarkProps = {
  /** The climb as it was climbed: its angle and mirror are kept with the save. */
  target: ClimbLaterTarget;
  source: ClimbLaterTapSource;
  /** Who climbed or set it. Nobody gets a bookmark on their own. */
  climberId?: string | null;
};

/** Null where there is nothing to offer: signed out, still loading, or a server without Climb later. */
function useBookmark({ target, source, climberId }: BookmarkProps) {
  const isSaved = useIsSavedForLater(target);
  const { tapBookmark } = useClimbLaterTaps();
  const onPress = useCallback(() => tapBookmark(target, source), [tapBookmark, target, source]);
  return isSaved === null ? null : { isSaved, onPress, isOwn: isClimbLaterViewer(climberId) };
}

/**
 * The bookmark at the end of a row. It listens to its own climb only, so a save
 * renders again just the bookmarks of that climb. The row's menu has the same
 * action, so a screen reader skips it unless `spokenName` says there is no menu.
 */
export const ClimbLaterRowBookmark = memo(function ClimbLaterRowBookmark({
  keepsPlace = false,
  spokenName,
  ...bookmarkProps
}: BookmarkProps & {
  /** On the viewer's own row of a mixed list, leave the bookmark's width empty. */
  keepsPlace?: boolean;
  spokenName?: string;
}) {
  const { t } = useTranslation('common');
  const bookmark = useBookmark(bookmarkProps);
  if (!bookmark) {
    return null;
  }
  if (bookmark.isOwn) {
    return keepsPlace ? <ClimbLaterBookmarkSpace /> : null;
  }
  return (
    <ClimbLaterBookmarkView
      place="row"
      isSaved={bookmark.isSaved}
      onPress={bookmark.onPress}
      accessibilityLabel={spokenName ? `${t('climbLater.title')}, ${spokenName}` : undefined}
      accessibilityHint={spokenName ? t('climbLater.hint') : undefined}
    />
  );
});

/** The bookmark beside a card's climb, a button of its own for a screen reader. */
export const ClimbLaterCardBookmark = memo(function ClimbLaterCardBookmark({
  climbName,
  ...bookmarkProps
}: BookmarkProps & { climbName: string }) {
  const { t } = useTranslation('common');
  const bookmark = useBookmark(bookmarkProps);
  if (!bookmark || bookmark.isOwn) {
    return null;
  }
  return (
    <ClimbLaterBookmarkView
      place="card"
      isSaved={bookmark.isSaved}
      onPress={bookmark.onPress}
      accessibilityLabel={`${t('climbLater.title')}, ${climbName}`}
      accessibilityHint={t('climbLater.hint')}
    />
  );
});
