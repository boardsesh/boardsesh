import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import type { ClimbVideoBoard, ClimbVideoWallSize } from '../../lib/video-post/climb-video-requests';
import { isSamePlace } from './approved-place';
import type { Audience } from './audience';
import type { NewLogFormProps } from './NewLogForm';
import type { VideoDraft } from './open-post-video';
import { useBoardToPost, type BoardToPost } from './use-board-to-post';
import { useIsHidden } from './use-is-hidden';
import { useLogToPost, type ApprovedLog, type LogToPost } from './use-log-to-post';
import { usePostAudience } from './use-post-audience';
import { useShortAudience } from './use-short-audience';
import type { VideoPostTarget } from './video-post-target';

const PlaceSheet = lazy(() => import('./PlaceSheet'));

/** The log and the board they said yes to, for one of several sends. */
export type ApprovedPlace = {
  log: ApprovedLog;
  board: ClimbVideoBoard | null;
  /** Instead of a board. */
  wallSize: ClimbVideoWallSize | null;
  /** They were never asked for the board, so no board is not their answer. */
  isBoardOpen?: true;
  /** And that is how they left it, so nothing is guessed for it either. */
  isBoardLeftOpen?: true;
};

export type PlaceToPost = {
  /** The climb as it was up for the log that is chosen. */
  target: VideoPostTarget;
  audience: Audience;
  log: LogToPost;
  board: ClimbVideoBoard | null;
  /** How big the wall was, when they said that instead of a board. */
  wallSize: ClimbVideoWallSize | null;
  /** Whether the server has answered about the boards. */
  boardList: BoardToPost['list'];
  /** Nobody has said which board it was, also when the server has yet to say what there is to pick. */
  isBoardOpen: boolean;
  isBoardLeftOpen: boolean;
  /** The type of the board, which everybody sees. */
  boardName: string;
  layoutId?: number;
  /** What they can pick, or null when no board of theirs fits and there is no size to say. */
  boards: BoardToPost['choices'];
  /** Log audience or climb restrictions, in words. */
  watchers: string;
  /** To change that, or null where they can't. */
  picker: LogToPost['picker'];
  /** Opens the sheet with all of it, or null when there is nothing to change. */
  onChange: (() => void) | null;
  newLog: NewLogFormProps | null;
  /** The log and its audience are known. How a new log went can still be open. */
  isSettled: boolean;
  /** It is not settled, and only they can do something about that. */
  needsAnswer: boolean;
  /** Everything there is to know has been said, so it can be posted. */
  isReady: boolean;
  /** What they have to do first, when that isn't on the page by itself. */
  problem: string | null;
  /** Still what they said yes to earlier, or there is no such thing. */
  isAsApproved: boolean;
  sheet: ReactNode;
};

/** The same log for the same people. Those who can see it are not known right away. */
function isSameLog({ uuid, newUuid, form, audience }: ApprovedLog, now: LogToPost): boolean {
  const { chosenUuid } = now.choices;
  // A new one is saved while it is posted.
  const isIt = chosenUuid === uuid || (uuid === null && chosenUuid === newUuid);
  const asBefore = now.form === null || (now.form.form.status === form.status && now.form.form.tries === form.tries);
  const isKnown = audience !== 'unknown' && now.audience !== 'unknown';
  return isIt && asBefore && (!isKnown || audience === now.audience);
}

/**
 * What a new video goes on, who can see the log, and where it was. One of `several` never leaves its log
 * to the server, and opens again with what they said yes to.
 */
export function usePlaceToPost(
  { target: picked, filmedMs, undated }: Pick<VideoDraft, 'target' | 'filmedMs' | 'undated'>,
  several: { approved: ApprovedPlace | null } | null = null,
): PlaceToPost {
  const { t: settingsT } = useTranslation('settings');
  const { t } = useTranslation('video');
  const audiences = useShortAudience();
  const log = useLogToPost(picked, { filmedMs, undated }, several && { chosen: several.approved?.log ?? null });
  const { pin, picker } = log;
  const approved = several?.approved ?? null;
  const [before] = useState(approved);
  const {
    board,
    wallSize,
    boardName,
    layoutId,
    list: boardList,
    isOpen: isBoardOpen,
    isLeftOpen: isBoardLeftOpen,
    choices,
  } = useBoardToPost(
    picked,
    log.existingUuid,
    pin,
    before && (!before.isBoardOpen || before.isBoardLeftOpen)
      ? { board: before.board, wallSize: before.wallSize, isLeftOpen: before.isBoardLeftOpen }
      : undefined,
  );
  // The same at any angle, so the one it opened with is what is looked up.
  const isHidden = useIsHidden(picked);
  const target = useMemo(
    // The server draws no sticker of a draft or a hidden climb, and a log didn't say that it is one.
    () => ({ ...log.target, isHidden, sticker: isHidden ? null : log.target.sticker }),
    [log.target, isHidden],
  );
  const audience = usePostAudience(target, log.audience);
  // Their settings changed on another phone, so what they chose here has to be chosen again.
  const mustChoose = picker?.kind === 'new' && picker.privacy.revisionChanged;
  // On a climb that isn't public yet nobody else watches, whatever the log says.
  const shownPicker = mustChoose || audience !== 'owner' ? picker : null;
  const canChange = log.canPick || shownPicker !== null || choices !== null;

  // `true` while the sheet is there, also on its way out.
  const { data: isMounted, visible, open, close, clearIfClosed } = useDeferredSheetData<true>();
  const change = useCallback(() => {
    // What they looked at is what they go by from then on.
    pin();
    open(true);
  }, [pin, open]);
  const isSettled = !log.isWaiting && !mustChoose;
  // A board that comes in by itself is no other answer than none was.
  const isSameBoard = !!approved?.isBoardOpen || isSamePlace(approved, { board, wallSize });
  const problem = () => {
    if (log.needsGrade) {
      return t('log.needsGrade');
    }
    return mustChoose ? settingsT('privacy.revisionChanged') : null;
  };
  return {
    target,
    audience,
    log,
    board,
    wallSize,
    boardList,
    isBoardOpen,
    isBoardLeftOpen,
    boardName,
    layoutId,
    boards: choices,
    watchers: audiences[audience],
    picker: shownPicker,
    onChange: canChange ? change : null,
    newLog: log.form,
    isSettled,
    needsAnswer:
      !isSettled &&
      canChange &&
      (mustChoose || log.on.kind === 'which' || (log.on.kind === 'getting' && log.on.hasFailed)),
    isReady: !log.isWaiting && !log.needsGrade && !mustChoose,
    problem: problem(),
    isAsApproved: approved === null || (isSameLog(approved.log, log) && isSameBoard),
    sheet: isMounted ? (
      <Suspense fallback={null}>
        <PlaceSheet
          log={log}
          picker={shownPicker}
          board={{ boardName, choices }}
          visible={visible}
          onClose={close}
          onFullyDismissed={clearIfClosed}
        />
      </Suspense>
    ) : null,
  };
}
