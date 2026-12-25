import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Platform } from 'react-native';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useClimbLater, type ClimbLaterTap } from '../../hooks/use-climb-later';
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
export type ClimbLaterNews = 'saved' | ClimbLaterProblem;
/** Why the button went back. `notRemoved` is about a climb that is still on the list. */
type ClimbLaterProblem = 'full' | 'notSaved' | 'notRemoved';

function problemWords(t: TFunction<'common'>, problem: ClimbLaterProblem): string {
  switch (problem) {
    case 'full':
      return t('climbLater.errors.full');
    case 'notRemoved':
      return t('climbLater.errors.notRemoved');
    case 'notSaved':
      return t('climbLater.errors.failed');
  }
}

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

/** One line on a small phone, which the whole story of a full list is not. That one is read out, and on the page. */
export const sheetWords = (t: TFunction<'common'>, problem: ClimbLaterProblem): string =>
  problem === 'full' ? t('climbLater.errors.fullShort') : problemWords(t, problem);

export function climbLaterLine(t: TFunction<'common'>, news: ClimbLaterNews, onSeeList: () => void): SavedLineProps {
  const seeList = { label: t('climbLater.seeList'), onPress: onSeeList };
  if (news === 'saved') {
    return { words: t('climbLater.savedTo'), action: seeList };
  }
  // Making room on a full list is done there.
  return { words: problemWords(t, news), isWrong: true, action: news === 'full' ? seeList : null };
}

type ClimbLaterOnVideo = {
  /** Null where the climb can't be saved, or on a video that is not somebody else's on a climb. */
  button: RailButton | null;
  /** The last one under the climb, for a moment after a tap. */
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
    isCovered,
    isSheetOpen,
    onSeeList,
  }: {
    isWanted: boolean;
    isGone: boolean;
    /** Something lies on the page, so nobody would see the line. */
    isCovered: boolean;
    /** The sheet of the climb is up, and says in its bar what went wrong. */
    isSheetOpen: RefObject<boolean>;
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

  /** The climb they are looking at. Null while the page is covered, and once it is gone. */
  const inFront = useRef<string | null>(null);
  useEffect(() => {
    inFront.current = isCovered ? null : climbKey;
    return () => {
      inFront.current = null;
    };
  }, [isCovered, climbKey]);
  const press = useCallback(() => {
    const tap: ClimbLaterTap | null = toggle('video', (reason) => {
      const notWritten = tap?.action === 'removed' ? 'notRemoved' : 'notSaved';
      const problem = reason === 'full' ? 'full' : notWritten;
      if (inFront.current !== climbKey) {
        // They went on while it was being saved. A line there would be about another climb, or under what they
        // look at now, as the app's own messages would be. So this names the climb.
        setLast((was) => (was?.climbKey === climbKey ? null : was));
        void tell(problemWords(t, problem), name ?? undefined);
        return;
      }
      setLast({ climbKey, news: problem });
      hapticError();
      // Android reads out the bar of the sheet by itself (`accessibilityLiveRegion`), and would say it twice.
      if (Platform.OS !== 'android' || !isSheetOpen.current) {
        announceQueued(problemWords(t, problem));
      }
    });
    if (!tap) {
      return;
    }
    hapticSelection();
    const isAdded = tap.action === 'added';
    setLast(isAdded ? { climbKey, news: 'saved' } : null);
    announceQueued(isAdded ? t('climbLater.savedTo') : t('climbLater.removedFrom'));
  }, [toggle, t, tell, name, climbKey, isSheetOpen]);

  const hasButton = canSave && !isMine && !isGone && stage.kind !== 'taken-down';
  const button = useMemo(
    () => (hasButton ? climbLaterButton(t, isSaved, press) : null),
    [hasButton, t, isSaved, press],
  );
  const line = useMemo(() => (news ? climbLaterLine(t, news, onSeeList) : null), [news, t, onSeeList]);
  const inSheet = useMemo(() => {
    if (!canSave) {
      return null;
    }
    const problem = news && news !== 'saved' ? sheetWords(t, news) : null;
    return { isSaved, problem, onPress: press };
  }, [canSave, news, t, isSaved, press]);
  return { button, line, inSheet };
}
