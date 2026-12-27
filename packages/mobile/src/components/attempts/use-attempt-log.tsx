import { toBoardName } from '@boardsesh/board-config';
import { lazy, Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { getDatabaseHandle } from '../../db';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { useLocalClimbTicks } from '../../hooks/use-local-climb-ticks';
import { attachmentSession } from '../../lib/attempts/attachment-session';
import { filmedMsOf, newestAttemptFirst, type Attempt, type AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { isBeingSaved } from '../../lib/video-post/log-to-post';
import { useClimbLogs } from '../climb-videos/use-climb-logs';
import { attachableLogs } from './attempt-view';
import { LogSend } from './LogSend';
import type { Run } from './use-one-at-a-time';

const VideoLogSheet = lazy(() => import('../climb-videos/VideoLogSheet'));

type Asked = {
  archive: Archive;
  /** Null while nothing is selected. */
  project: AttemptProject | null;
  /** Videos of that climb. */
  selected: readonly Attempt[];
  run: Run;
  busy: boolean;
  problem: string | undefined;
  onDone: () => void;
};
const NO_CLIPS: readonly Attempt[] = [];
/** Only until it is asked about a video. No log is on it. */
const NO_CLIMB: AttemptProject = {
  boardName: '',
  climbUuid: '',
  climbName: '',
  layoutId: null,
  angle: 0,
  isMirror: false,
  tickUuid: null,
  sessionId: null,
};
type NewLog = { project: AttemptProject; at: number | null; sessionId: string | null; clips: readonly Attempt[] };

/** The one value that all of them have, or undefined when they differ. */
const shared = <Value,>(values: readonly Value[]): Value | undefined =>
  values.every((value) => value === values[0]) ? values[0] : undefined;

/** "Which log?" for videos that only they have: one of the climb's logs, a new one, or none. */
export function useAttemptLog({ archive, project: selectedOn, selected, run, busy, problem, onDone }: Asked): {
  open: () => void;
  /** Which log, or a new one. */
  isOpen: boolean;
  /** The sheet for a new log is on its way, and nothing shows that yet. */
  isWaiting: boolean;
  /** It says itself what went wrong. */
  hasProblem: boolean;
  sheet: ReactNode;
} {
  const { t } = useTranslation('video');
  // The videos it was opened for, so that nothing in it changes while it goes away.
  const {
    data: asked,
    visible,
    open,
    close,
    clearIfClosed,
  } = useDeferredSheetData<{
    project: AttemptProject;
    clips: readonly Attempt[];
  }>();
  const isAsking = asked !== null;
  const { project, clips } = asked ?? { project: selectedOn ?? NO_CLIMB, clips: NO_CLIPS };
  const { boardName, climbUuid } = project;
  const climb = useMemo(() => ({ boardName, uuid: climbUuid }), [boardName, climbUuid]);
  const { logs: logbook, list, askAgain } = useClimbLogs(climb, isAsking);
  // What the phone has itself, until the server's list is here or for as long as there is no signal.
  const local = useLocalClimbTicks(toBoardName(boardName), climbUuid, isAsking && list !== 'ready');
  const logs = useMemo(
    () => attachableLogs(project, clips, logbook, (list === 'ready' ? undefined : local) ?? []),
    [project, clips, logbook, list, local],
  );
  const angle = shared(clips.map((clip) => clip.angle));
  const isMirror = shared(clips.map((clip) => clip.isMirror));
  const isMixed = angle === undefined || isMirror === undefined;
  const fits = angle === project.angle && isMirror === project.isMirror;

  const attach = useCallback(
    (chosen: readonly Attempt[], tickUuid: string | null) =>
      run(async () => {
        const sessionId = await attachmentSession(getDatabaseHandle(), archive.owner, project, chosen, tickUuid);
        await archive.attach(
          chosen.map(({ id }) => id),
          tickUuid,
          sessionId,
        );
        close();
        onDone();
      }, t('attempts.changeFailed')),
    [archive, close, onDone, project, run, t],
  );

  // Two sheets at once would tear each other down, so the second one waits until the first is gone.
  const wanted = useRef<NewLog>(undefined);
  const [logging, setLogging] = useState<NewLog>();
  const [isLogShown, setLogShown] = useState(false);
  const resolveNote = () => {
    if (isMixed) {
      return t('log.mixed');
    }
    if (logs.length > 0) {
      return t('log.fitting');
    }
    return list === 'ready' ? t('log.noneFit') : undefined;
  };
  const startNewLog = () => {
    if (isMixed) {
      return;
    }
    // The day comes from a video that says it. When none does, it is the day of the session they were imported for.
    const dated = clips.filter(({ undated }) => !undated);
    const known = dated.length > 0 ? dated : clips;
    const filmed = known.find(({ outcome }) => outcome === 'send') ?? [...known].sort(newestAttemptFirst)[0];
    const importedFor = shared(known.map(({ undated }) => undated?.sessionId ?? null)) ?? null;
    const { layoutId } = filmed;
    wanted.current = {
      project: { ...project, layoutId, angle, isMirror, tickUuid: null, sessionId: null },
      at: filmedMsOf(filmed),
      sessionId: importedFor,
      clips,
    };
    close();
  };
  const onFullyDismissed = () => {
    clearIfClosed();
    if (wanted.current) {
      setLogShown(false);
      setLogging(wanted.current);
      wanted.current = undefined;
    }
  };

  return {
    open: useCallback(() => {
      wanted.current = undefined;
      if (selectedOn && selected.length > 0) {
        open({ project: selectedOn, clips: selected });
      }
    }, [open, selected, selectedOn]),
    isOpen: isAsking || logging !== undefined,
    isWaiting: logging !== undefined && !isLogShown,
    hasProblem: isAsking && problem !== undefined,
    sheet: (
      <>
        {isAsking ? (
          <Suspense fallback={null}>
            <VideoLogSheet
              logs={logs}
              list={list}
              chosenUuid={shared(clips.map(({ tickUuid }) => tickUuid)) ?? undefined}
              newAngle={isMixed ? null : (angle ?? null)}
              cameFrom={fits ? project.tickUuid : null}
              noLog={{
                isChosen: clips.every(({ tickUuid }) => tickUuid === null),
                onPick: () => void attach(clips, null),
              }}
              note={resolveNote()}
              isSaving={busy}
              problem={problem}
              visible={visible}
              onPick={(uuid) => (uuid === null ? startNewLog() : void attach(clips, uuid))}
              onAskAgain={askAgain}
              onClose={close}
              onFullyDismissed={onFullyDismissed}
            />
          </Suspense>
        ) : null}
        {logging ? (
          <LogSend
            archive={archive}
            project={logging.project}
            at={logging.at}
            sessionId={logging.sessionId}
            onShown={() => setLogShown(true)}
            onSaving={() => {}}
            onLogged={(tickUuid) => {
              // Without its real name the videos can't point at it yet. It is in the list the next time.
              if (tickUuid !== null && !isBeingSaved(tickUuid)) {
                void attach(logging.clips, tickUuid);
              }
            }}
            onClosed={() => setLogging(undefined)}
          />
        ) : null}
      </>
    ),
  };
}
