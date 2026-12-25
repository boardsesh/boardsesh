import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useClimbLater, type ClimbLaterTap } from '../../hooks/use-climb-later';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import { useTell } from '../../hooks/use-tell';
import { announceQueued } from '../../lib/announce-queued';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticError, hapticSelection } from '../../lib/haptics';
import {
  climbLaterButton,
  climbLaterLine,
  problemOf,
  problemWords,
  sheetWords,
  type ClimbLaterNews,
} from './climb-later-button';
import type { ClimbSheetLater } from './ClimbSheet';
import type { SavedLineProps } from './SavedLine';
import type { RailButton } from './VideoRail';

const LINE_MS = 5_000;

type ClimbLaterOnVideo = {
  /** Null where the climb can't be saved, or on a video that is not somebody else's on a climb. */
  button: RailButton | null;
  /** Above who is climbing, for a moment after a tap. */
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
  {
    isWanted,
    isGone,
    isActive,
    isCovered,
    areWordsAway,
    onSeeList,
  }: {
    isWanted: boolean;
    isGone: boolean;
    /** The page in front of them. The next one and the one before are there as well. */
    isActive: boolean;
    /** Something lies on the page, so nobody would see the line. */
    isCovered: boolean;
    /** The line is away with the names, as in slow motion. */
    areWordsAway: RefObject<boolean>;
    onSeeList: () => void;
  },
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
  useEffect(() => {
    if (!isActive) {
      // It goes with the page, and is not there when they come back to it.
      setLast(null);
    }
  }, [isActive]);

  /** The climb they are looking at. Null while the page is covered, and once it is gone. */
  const inFront = useRef<string | null>(null);
  useEffect(() => {
    inFront.current = isActive && !isCovered ? climbKey : null;
    return () => {
      inFront.current = null;
    };
  }, [isActive, isCovered, climbKey]);
  const tapped = useCallback(
    (from: 'button' | 'menu') => {
      if (inFront.current === null) {
        // From ⋯ of a page that went while the menu was open.
        return;
      }
      const tap: ClimbLaterTap | null = toggle('video', (reason) => {
        const notWritten = tap?.action === 'removed' ? 'notRemoved' : 'notSaved';
        const problem = reason === 'full' ? 'full' : notWritten;
        if (inFront.current !== climbKey || areWordsAway.current) {
          // They went on while it was being saved, or slowed the video down. A line would be on a page they left, or
          // out of sight, as the app's own messages would be. So this names the climb.
          setLast((was) => (was?.climbKey === climbKey ? null : was));
          void tell(problemWords(t, problem), name ?? undefined);
          return;
        }
        setLast({ climbKey, news: problem });
        hapticError();
        announceQueued(problemWords(t, problem));
      });
      if (!tap) {
        return;
      }
      hapticSelection();
      const isAdded = tap.action === 'added';
      // Taken off on the rail or in the sheet, what they tapped says so itself.
      const saidByButton = !isAdded && from === 'button';
      setLast(saidByButton ? null : { climbKey, news: isAdded ? 'saved' : 'removed' });
      announceQueued(isAdded ? t('climbLater.savedTo') : t('climbLater.removedFrom'));
    },
    [toggle, t, tell, name, climbKey, areWordsAway],
  );
  const press = useCallback(() => tapped('button'), [tapped]);
  const pressInMenu = useCallback(() => tapped('menu'), [tapped]);

  const hasButton = canSave && !isMine && !isGone && stage.kind !== 'taken-down';
  const button = useMemo(
    () => (hasButton ? { ...climbLaterButton(t, isSaved, press), onMenuPress: pressInMenu } : null),
    [hasButton, t, isSaved, press, pressInMenu],
  );
  const line = useMemo(() => (news ? climbLaterLine(t, news, onSeeList) : null), [news, t, onSeeList]);
  const inSheet = useMemo(() => {
    if (!canSave) {
      return null;
    }
    const problem = problemOf(news);
    return { isSaved, problem: problem && sheetWords(t, problem), onPress: press };
  }, [canSave, news, t, isSaved, press]);
  return { button, line, inSheet };
}
