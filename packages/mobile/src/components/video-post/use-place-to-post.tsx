import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import type { Audience } from './audience';
import type { LogAndBoardRowProps } from './LogAndBoardRow';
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
export type ApprovedPlace = { log: ApprovedLog; board: ClimbVideoBoard | null };

export type PlaceToPost = {
  /** The climb as it was up for the log that is chosen. */
  target: VideoPostTarget;
  audience: Audience;
  log: LogToPost;
  board: ClimbVideoBoard | null;
  /** Whether the server has answered about the boards. */
  boardList: BoardToPost['list'];
  row: Omit<LogAndBoardRowProps, 'disabled'>;
  newLog: NewLogFormProps | null;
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
 * What a new video goes on, who can watch because of that, and where it was. One of `several` never leaves its log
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
  const { board, boardName, list: boardList, choices } = useBoardToPost(picked, log.existingUuid, pin, before?.board);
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
    boardList,
    row: {
      on: log.on,
      audience: audiences[audience],
      board: choices && { board, boardName },
      onPress: canChange ? change : null,
    },
    newLog: log.form,
    isReady: !log.isWaiting && !log.needsGrade && !mustChoose,
    problem: problem(),
    isAsApproved:
      approved === null || (isSameLog(approved.log, log) && (approved.board?.uuid ?? null) === (board?.uuid ?? null)),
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
