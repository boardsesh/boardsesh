import { lazy, Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { randomUUID } from 'expo-crypto';
import { tickTimeMs } from '@boardsesh/profile-stats';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { nowMs } from '../../lib/clock';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { isBeingSaved, logToPost, SAME_DAY_MS } from '../../lib/video-post/log-to-post';
import { useClimbLogs } from '../climb-videos/use-climb-logs';
import { usePublicationAudience } from '../privacy/use-publication-audience';
import type { LogAudience } from './audience';
import type { LogOnPost, LogRowProps, NewLogFormProps } from './LogRow';
import { useLogAudience, type JustSaved } from './use-log-audience';
import { useSaveNewLog, type NewLog } from './use-save-new-log';
import { targetAt, type VideoPostTarget } from './video-post-target';

const VideoLogSheet = lazy(() => import('../climb-videos/VideoLogSheet'));

/** Someone films what went well, and the first go at it. */
const SENT_FIRST_GO: NewLog = { status: 'send', tries: 1 };

/** What goes along with the video. Without a uuid the server finds the log that fits. */
export type LogOfPost = { uuid: string | null; audience: LogAudience; target: VideoPostTarget };

export type LogToPost = {
  /** The climb as it was up for the log that is chosen. */
  target: VideoPostTarget;
  /** Who can see that log, and so who can watch. */
  audience: LogAudience;
  /** How to change that: on the log itself, or on the one that Post will make. Null where it can't be. */
  picker: { kind: 'log'; uuid: string } | { kind: 'new'; privacy: ReturnType<typeof usePublicationAudience> } | null;
  row: Pick<LogRowProps, 'on' | 'onPress'>;
  /** For a new log. */
  form: NewLogFormProps | null;
  /** The chosen log has no name yet that the server knows. That takes a moment, or a signal. */
  isWaiting: boolean;
  /** Saves the log when it is a new one, once. Rejects with `LogNotSaved`, and then nothing may be posted. */
  settle: (boardUuid: string | null) => Promise<LogOfPost>;
  sheet: ReactNode;
};

/** The log that a new video goes on: a good guess until the climber says otherwise. */
export function useLogToPost(target: VideoPostTarget, filmedMs: number | null): LogToPost {
  const { climb, logUuids } = target;
  const { logs, list, askAgain } = useClimbLogs(climb);
  const [openedMs] = useState(nowMs);
  // One name for the log this screen can make, so that a second try is the same log to the server.
  const [newUuid] = useState(() => randomUUID());
  const [form, setForm] = useState(SENT_FIRST_GO);
  /** Undefined until they picked. Null is a new log. */
  const [picked, setPicked] = useState<string | null>();
  const [saved, setSaved] = useState<JustSaved | null>(null);

  const chosen = useMemo((): string | null | undefined => {
    if (picked !== undefined) {
      return picked;
    }
    const cameFrom = logUuids ?? [];
    const { angle, isMirror } = climb;
    const answer = logToPost({ logs, cameFrom, filmedMs, nowMs: openedMs, angle, isMirror });
    if (list === 'ready' || cameFrom.length > 0) {
      return answer.kind === 'log' ? answer.uuid : null;
    }
    // Of a logbook that is still coming, only the log of that same day is good enough.
    const isOfThatDay =
      answer.kind === 'log' &&
      answer.log !== null &&
      filmedMs !== null &&
      Math.abs(tickTimeMs(answer.log.climbed_at) - filmedMs) <= SAME_DAY_MS;
    return isOfThatDay ? answer.uuid : undefined;
  }, [picked, logUuids, climb, logs, list, filmedMs, openedMs]);

  const log = chosen ? (logs.find(({ uuid }) => uuid === chosen) ?? null) : null;
  const angle = log?.angle ?? climb.angle;
  const isMirror = log?.is_mirror ?? climb.isMirror;
  const asLogged = useMemo(() => targetAt(target, { angle, isMirror }), [target, angle, isMirror]);

  const { data: account } = usePrivacySettings();
  const privacy = usePublicationAudience(newUuid);
  const ofLog = useLogAudience(chosen ?? null, saved);
  const ofNewLog = (): LogAudience => {
    if (!account) {
      return 'unknown';
    }
    return account.enabled ? privacy.audience : 'public';
  };
  const audience = chosen === null ? ofNewLog() : ofLog.audience;

  const save = useSaveNewLog(target, filmedMs);
  const settle = async (boardUuid: string | null): Promise<LogOfPost> => {
    if (chosen !== null) {
      return { uuid: chosen ?? null, audience, target: asLogged };
    }
    await save({ ...form, uuid: newUuid, boardUuid, privacy: privacy.publication });
    // From here on it is a log like any other. Posting again finds it, and doesn't make another.
    setSaved({ uuid: newUuid, audience });
    setPicked(newUuid);
    return { uuid: newUuid, audience, target };
  };
  const latest = useRef(settle);
  latest.current = settle;

  const { data: isMounted, visible, open, close, clearIfClosed } = useDeferredSheetData<true>();
  const pick = useCallback(
    (uuid: string | null) => {
      // The new log that is saved already is the new log.
      setPicked(uuid ?? saved?.uuid ?? null);
      close();
    },
    [close, saved],
  );
  const change = useCallback((next: NewLog) => {
    setForm(next);
    // They are saying how this one went, so a logbook that comes in later doesn't take it away.
    setPicked(null);
  }, []);
  const on = (): LogOnPost => {
    if (chosen === null) {
      return { kind: 'new', angle: climb.angle };
    }
    if (chosen === undefined) {
      return { kind: 'waiting' };
    }
    return log ? { kind: 'log', log } : { kind: 'unseen' };
  };
  const picker = (): LogToPost['picker'] => {
    if (chosen === null) {
      return privacy.enabled ? { kind: 'new', privacy } : null;
    }
    return chosen && ofLog.canChange ? { kind: 'log', uuid: chosen } : null;
  };
  // Without a log of this climb there is nothing to pick, and the same goes for a logbook on its way.
  const canPick = logs.length > 0 || list === 'failed';
  return {
    target: asLogged,
    audience,
    picker: picker(),
    row: { on: on(), onPress: canPick ? () => open(true) : null },
    form: chosen === null ? { form, onChange: change } : null,
    isWaiting: chosen != null && isBeingSaved(chosen),
    settle: useCallback((boardUuid: string | null) => latest.current(boardUuid), []),
    sheet: isMounted ? (
      <Suspense fallback={null}>
        <VideoLogSheet
          logs={logs}
          list={list}
          chosenUuid={chosen}
          newAngle={saved ? null : climb.angle}
          visible={visible}
          onPick={pick}
          onAskAgain={askAgain}
          onClose={close}
          onFullyDismissed={clearIfClosed}
        />
      </Suspense>
    ) : null,
  };
}
