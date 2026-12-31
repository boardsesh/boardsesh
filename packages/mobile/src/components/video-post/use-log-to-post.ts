import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import type { PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import { tickTimeMs } from '@boardsesh/profile-stats';
import { nowMs } from '../../lib/clock';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { isBeingSaved, logToPost, SAME_DAY_MS } from '../../lib/video-post/log-to-post';
import type { LogbookEntry } from '@boardsesh/board-react';
import { useClimbLogs, type ClimbLogs } from '../climb-videos/use-climb-logs';
import { useSprayTickStats } from '../play-drawer/use-spray-tick-stats';
import { usePublicationAudience } from '../privacy/use-publication-audience';
import type { LogAudience } from './audience';
import type { LogOnPost } from './LogAndBoardRow';
import type { NewLogFormProps } from './NewLogForm';
import { useIsLogGone, useLogAudience, type JustSaved } from './use-log-audience';
import { useNewLogDay, type Filmed } from './use-new-log-day';
import { useSaveNewLog, type NewLog } from './use-save-new-log';
import { targetAt, type VideoPostTarget } from './video-post-target';

/** Someone films what went well, and the first go at it. */
const SENT_FIRST_GO: NewLog = { status: 'send', tries: 1 };

/** What goes along with the video. Without a uuid the server finds the log that fits. */
export type LogOfPost = { uuid: string | null; audience: LogAudience; target: VideoPostTarget };

/** What they chose for a video of a selection. Nothing is saved and nothing goes up until all of it is posted. */
export type ApprovedLog = {
  /** Null for a new log. */
  uuid: string | null;
  /** The name a new one gets, and what goes in it. */
  newUuid: string;
  form: NewLog;
  audience: LogAudience;
  /** The settings that a new log's audience was chosen under. When they change it has to be chosen again. */
  privacyRevision: number | null;
  /** This phone saved it a moment ago, so the server may not have it yet. */
  isSavedHere: boolean;
  target: VideoPostTarget;
  /** Saves it when it is a new one, on this board. Rejects with `LogNotSaved`. */
  settle: (boardUuid: string | null) => Promise<LogOfPost>;
};

/** Saves the log when it is a new one, once. Rejects with `LogNotSaved`, and then nothing may be posted. */
type Settle = (boardUuid: string | null) => Promise<LogOfPost>;

export type LogToPost = {
  /** The climb as it was up for the log that is chosen. */
  target: VideoPostTarget;
  /** Who can see that log, and so who can watch. */
  audience: LogAudience;
  /** How to change that: on the log itself, or on the one that Post will make. Null where it can't be. */
  picker: { kind: 'log'; uuid: string } | { kind: 'new'; privacy: ReturnType<typeof usePublicationAudience> } | null;
  /** The chosen log, if the server can know it. Null for a new one, also once this screen has saved it. */
  existingUuid: string | null;
  on: LogOnPost;
  /** What the sheet with their logs shows. */
  choices: LogChoices;
  /** Without a log of this climb there is nothing to pick, and the same goes for a logbook on its way. */
  canPick: boolean;
  /** For a new log. */
  form: NewLogFormProps | null;
  /** The chosen log has no name yet that the server knows. That takes a moment, or a signal. */
  isWaiting: boolean;
  /** The server refuses the first send of a climb on a Spraywall that has no grade. */
  needsGrade: boolean;
  /** They picked another log here, or said something else about the new one. A log that came in by itself is no change. */
  isChanged: boolean;
  /** They chose something on this screen, so what comes in later doesn't change the log or who can watch. */
  pin: () => void;
  /** They tapped Post. What the screen says now is what is posted, however long the copy of the video takes. */
  begin: () => Settle;
  /** For a selection: what the screen says now, for later. Null while the log has no name yet. */
  approve: () => ApprovedLog | null;
};

/** For the sheet with their logs. */
export type LogChoices = {
  logs: readonly LogbookEntry[];
  list: ClimbLogs['list'];
  /** Null is a new log, and undefined none of them. */
  chosenUuid: string | null | undefined;
  /** How the climb is up for a new log. Null where there is no making one. */
  newAngle: number | null;
  onPick: (uuid: string | null) => void;
  onAskAgain: () => void;
};

/** Who they said could see a new log. Null for a log that was there, or when there was nothing to choose. */
function audienceChosenFor(before: ApprovedLog | null): PrivacyPublicationInput | null {
  if (before?.uuid !== null || before.audience === 'unknown' || before.privacyRevision === null) {
    return null;
  }
  return { audience: before.audience, privacyRevision: before.privacyRevision };
}

/**
 * The log that a new video goes on: a good guess until the climber says otherwise. One of a `selection` is
 * posted later, together with others, so there every video says which log it goes on: nothing is left to the
 * server. It opens with what they chose before. For an undated video of the library nobody guesses either: with logs
 * to choose from, the climber says which.
 */
export function useLogToPost(
  target: VideoPostTarget,
  filmed: Filmed,
  selection: { chosen: ApprovedLog | null } | null = null,
): LogToPost {
  const { climb, logUuids } = target;
  const { filmedMs } = filmed;
  const isUndated = !!filmed.undated;
  const { logs, list, askAgain } = useClimbLogs(climb);
  const [openedMs] = useState(nowMs);
  // One name for the log this screen can make, so that a second try is the same log to the server.
  const [before] = useState(selection?.chosen ?? null);
  const [newUuid] = useState(() => before?.newUuid ?? randomUUID());
  const [form, setForm] = useState(before?.form ?? SENT_FIRST_GO);
  /** Null until they chose something. In it null is a new log, and undefined leaves it to the server. */
  const [pinned, setPinned] = useState<{ uuid: string | null | undefined; isPosting: boolean } | null>(
    before && { uuid: before.uuid, isPosting: false },
  );
  /** They chose something, so the log is pinned as soon as there is one to pin. */
  const [isHeld, setHeld] = useState(false);
  const [openedForm] = useState(form);
  /** The log that was up when they first picked one. */
  const [pickedFrom, setPickedFrom] = useState<{ uuid: string | null | undefined } | null>(null);
  const [saved, setSaved] = useState<JustSaved | null>(
    before?.isSavedHere && before.uuid ? { uuid: before.uuid, audience: before.audience } : null,
  );

  const isMissing = list === 'ready' && !logs.some(({ uuid }) => logUuids?.includes(uuid));
  const missing = (isMissing && logUuids?.find((uuid) => !isBeingSaved(uuid))) || null;
  const isGone = useIsLogGone(missing);
  // They can choose something before the server has said so. A log that isn't there is nobody's choice.
  const isPinnedToGone = isGone && pinned?.uuid === missing && !pinned?.isPosting;
  const chosen = useMemo((): string | null | undefined => {
    if (pinned && !isPinnedToGone) {
      return pinned.uuid;
    }
    const cameFrom = isGone ? [] : (logUuids ?? []);
    const { angle, isMirror } = climb;
    const answer = logToPost({ logs, cameFrom, filmedMs, isUndated, nowMs: openedMs, angle, isMirror });
    if (answer.kind === 'ask') {
      return undefined;
    }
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
  }, [pinned, isPinnedToGone, isGone, logUuids, climb, logs, list, filmedMs, isUndated, openedMs]);

  const log = chosen ? (logs.find(({ uuid }) => uuid === chosen) ?? null) : null;
  const angle = log?.angle ?? climb.angle;
  const isMirror = log?.is_mirror ?? climb.isMirror;
  const asLogged = useMemo(() => targetAt(target, { angle, isMirror }), [target, angle, isMirror]);

  const { data: account } = usePrivacySettings();
  // With the settings of back then: when those changed since, they have to choose again.
  const [chosenAudience] = useState(() => audienceChosenFor(before));
  const privacy = usePublicationAudience(newUuid, true, chosenAudience);
  const ofLog = useLogAudience(chosen ?? null, saved);
  const ofNewLog = (): LogAudience => {
    if (!account) {
      return 'unknown';
    }
    return account.enabled ? privacy.audience : 'public';
  };
  const audience = chosen === null ? ofNewLog() : ofLog.audience;

  const save = useSaveNewLog(target, filmed);
  const newLogDay = useNewLogDay(filmed, openedMs);
  const pinTo = (uuid: string | null | undefined, isPosting = false) => {
    setPinned({ uuid, isPosting });
    // Bound to the settings as they are now. When those change it has to be chosen again.
    if (uuid === null && privacy.enabled && !privacy.revisionChanged) {
      privacy.chooseAudience(privacy.audience);
    }
  };
  const settle: Settle = async (boardUuid) => {
    if (chosen !== null) {
      return { uuid: chosen ?? null, audience, target: asLogged };
    }
    await save({ ...form, uuid: newUuid, boardUuid, privacy: privacy.publication });
    // From here on it is a log like any other. Posting again finds it, and doesn't make another.
    setSaved({ uuid: newUuid, audience });
    setPinned({ uuid: newUuid, isPosting: true });
    return { uuid: newUuid, audience, target };
  };
  const begin = () => {
    pinTo(chosen, true);
    return settle;
  };
  /** The server never picks the log. */
  const mustName = selection !== null || isUndated;
  const isNameless = chosen === undefined || (chosen !== null && isBeingSaved(chosen));
  const approve = (): ApprovedLog | null => {
    if (isNameless) {
      return null;
    }
    pinTo(chosen);
    return {
      uuid: chosen,
      newUuid,
      form,
      audience,
      privacyRevision: privacy.publication?.privacyRevision ?? null,
      isSavedHere: saved !== null && saved.uuid === chosen,
      target: asLogged,
      settle,
    };
  };
  const latest = useRef({ pinTo, begin, approve, chosen });
  latest.current = { pinTo, begin, approve, chosen };
  useEffect(() => {
    // One that is still being saved gets another name in a moment.
    if (isHeld && (!pinned || isPinnedToGone) && !isNameless) {
      latest.current.pinTo(chosen);
    }
  }, [isHeld, pinned, isPinnedToGone, isNameless, chosen]);

  const pick = useCallback(
    // The new log that is saved already is the new log.
    (uuid: string | null) => {
      setPickedFrom((first) => first ?? { uuid: latest.current.chosen });
      latest.current.pinTo(uuid ?? saved?.uuid ?? null);
    },
    [saved],
  );
  const change = useCallback((next: NewLog) => {
    setForm(next);
    latest.current.pinTo(null);
  }, []);
  const on = (): LogOnPost => {
    if (chosen === null) {
      return { kind: 'new', angle: climb.angle, ...newLogDay };
    }
    if (chosen === undefined) {
      if (isUndated && list === 'ready') {
        return { kind: 'which' };
      }
      return mustName ? { kind: 'getting', hasFailed: list === 'failed' } : { kind: 'waiting' };
    }
    return log ? { kind: 'log', log } : { kind: 'unseen' };
  };
  const picker = (): LogToPost['picker'] => {
    if (chosen === null) {
      return privacy.enabled ? { kind: 'new', privacy } : null;
    }
    return chosen && ofLog.canChange ? { kind: 'log', uuid: chosen } : null;
  };
  const isNewSend = chosen === null && form.status !== 'attempt';
  const { requiresGrade } = useSprayTickStats({
    boardName: climb.boardName,
    layoutId: target.layoutId,
    climbUuid: climb.uuid,
    angle: climb.angle,
    difficulty: target.difficulty,
    visible: isNewSend,
  });
  return {
    target: asLogged,
    audience,
    picker: picker(),
    existingUuid: chosen && chosen !== newUuid && !isBeingSaved(chosen) ? chosen : null,
    on: on(),
    choices: {
      logs,
      list,
      chosenUuid: chosen,
      newAngle: saved ? null : climb.angle,
      onPick: pick,
      onAskAgain: askAgain,
    },
    canPick: logs.length > 0 || list === 'failed',
    form: chosen === null ? { form, onChange: change } : null,
    isWaiting: isNameless && (chosen !== undefined || mustName),
    needsGrade: isNewSend && requiresGrade,
    isChanged:
      (pickedFrom !== null && pickedFrom.uuid !== chosen) ||
      (chosen === null && (form.status !== openedForm.status || form.tries !== openedForm.tries)),
    pin: useCallback(() => setHeld(true), []),
    begin: useCallback(() => latest.current.begin(), []),
    approve: useCallback(() => latest.current.approve(), []),
  };
}
