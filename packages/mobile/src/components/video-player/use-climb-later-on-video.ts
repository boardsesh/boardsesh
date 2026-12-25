import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useClimbLater, type ClimbLaterFailure } from '../../hooks/use-climb-later';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import { useTell } from '../../hooks/use-tell';
import { announceQueued } from '../../lib/announce-queued';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticError, hapticSelection } from '../../lib/haptics';
import type { ClimbSheetLater } from './ClimbSheet';
import type { SavedLineProps } from './SavedLine';
import type { RailButton } from './VideoRail';

const LINE_MS = 5_000;

/** What the last tap came to, for the line under the climb. A climb that was taken off needs no line. */
export type ClimbLaterNews = 'saved' | ClimbLaterFailure;

/** The button in the rail as it is drawn. Pure, so the stories show the same one. */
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
  switch (news) {
    case 'saved':
      return { words: t('climbLater.savedTo'), action: seeList };
    case 'full':
      // Taking some off is done on the list.
      return { words: t('climbLater.errors.full'), isWrong: true, action: seeList };
    case 'failed':
      return { words: t('climbLater.errors.failed'), isWrong: true, action: null };
  }
}

type ClimbLaterOnVideo = {
  /** Null where the climb can't be saved, or on a video that is not somebody else's on a climb. */
  button: RailButton | null;
  /** Stands where the board does, for a moment after a tap. */
  line: SavedLineProps | null;
  /** For the climb's sheet, which is the only way on the climber's own videos. */
  inSheet: ClimbSheetLater | null;
};

/**
 * Save the climb of a video for later, or take it off again. Everything comes from the video itself: which climb,
 * at what angle and which way round. So it works before this phone has found the climb, and when it can't.
 */
export function useClimbLaterOnVideo(
  { climb: { boardName, uuid, name, angle, isMirror }, isMine, stage }: ShownVideo,
  { isWanted, isGone, onSeeList }: { isWanted: boolean; isGone: boolean; onSeeList: () => void },
): ClimbLaterOnVideo {
  const { t } = useTranslation('common');
  const tell = useTell();
  const isScreenReaderOn = useScreenReaderEnabled();
  // Without a name it is on a wall they can't see.
  const isTheirsToSave = isWanted && uuid !== '' && name !== null;
  const { isSaved, isReady, toggle } = useClimbLater(
    isTheirsToSave ? { boardType: boardName, climbUuid: uuid, angle, isMirror } : null,
  );
  const canSave = isTheirsToSave && isReady;

  // About this climb and no other, whatever the page shows by the time there is something to say.
  const climbKey = `${boardName}:${uuid}`;
  const [last, setLast] = useState<{ climbKey: string; news: ClimbLaterNews } | null>(null);
  const news = canSave && last?.climbKey === climbKey ? last.news : null;
  useEffect(() => {
    // A screen reader needs longer than that to get to See list.
    if (last === null || isScreenReaderOn) {
      return;
    }
    const timer = setTimeout(() => setLast(null), LINE_MS);
    return () => clearTimeout(timer);
  }, [last, isScreenReaderOn]);

  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const press = useCallback(() => {
    const tap = toggle('video', (reason) => {
      const words = reason === 'full' ? t('climbLater.errors.full') : t('climbLater.errors.failed');
      if (!isHere.current) {
        // They left while it was being saved, and the app's own messages can be under another player.
        void tell(words, name ?? undefined);
        return;
      }
      setLast({ climbKey, news: reason });
      hapticError();
      announceQueued(words);
    });
    if (!tap) {
      return;
    }
    hapticSelection();
    const isAdded = tap.action === 'added';
    setLast(isAdded ? { climbKey, news: 'saved' } : null);
    announceQueued(isAdded ? t('climbLater.savedTo') : t('climbLater.removedFrom'));
  }, [toggle, t, tell, name, climbKey]);

  const hasButton = canSave && !isMine && !isGone && stage.kind !== 'taken-down';
  const button = useMemo(
    () => (hasButton ? climbLaterButton(t, isSaved, press) : null),
    [hasButton, t, isSaved, press],
  );
  const line = useMemo(() => (news ? climbLaterLine(t, news, onSeeList) : null), [news, t, onSeeList]);
  const inSheet = useMemo(
    () => (canSave ? { isSaved, problem: line?.isWrong ? line.words : null, onPress: press } : null),
    [canSave, isSaved, line, press],
  );
  return { button, line, inSheet };
}
