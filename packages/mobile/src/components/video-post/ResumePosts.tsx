import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { filmedMsOf } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import type { Leftover } from '../../lib/video-post/post-jobs';
import { videoPosts } from '../../lib/video-post/video-posts';
import { useBatchFetchPermission } from '../attempts/use-may-fetch';
import { sendJobs, checkPostsTogether, type CheckPosts } from './send-jobs';
import { useBatchLogs } from './use-batch-logs';
import { useSaveNewLog } from './use-save-new-log';
import { targetWithoutClimb } from './video-post-target';

/** The archive opens within a few seconds. One that can't be opened keeps nobody waiting for good. */
const ARCHIVE_TAKES_MS = 60_000;

/**
 * Goes on with the sends that were being made ready when the app was closed. They have their yes already, for these
 * people and with this edit, and each is checked against that again before it goes up (`queueSends`).
 */
export function ResumePosts({ owner }: { owner: string }) {
  const leftovers = useSyncExternalStore(videoPosts.subscribe, videoPosts.leftovers, videoPosts.leftovers);
  const opened = useArchive();
  const archive = opened?.owner === owner ? opened : null;
  const isStuck = archive === null && leftovers.some(({ isPreparing }) => isPreparing);
  useEffect(() => {
    if (!isStuck) {
      return;
    }
    const timer = setTimeout(videoPosts.giveUp, ARCHIVE_TAKES_MS);
    return () => clearTimeout(timer);
  }, [isStuck]);
  return archive && leftovers.length > 0 ? <Leftovers archive={archive} leftovers={leftovers} /> : null;
}

function Leftovers({ archive, leftovers }: { archive: Archive; leftovers: readonly Leftover[] }) {
  const isAnyToCome = leftovers.some(({ isPreparing }) => isPreparing);
  // Before the archive moves what was filmed here to their photos, which it does as soon as it is open.
  useLayoutEffect(() => (isAnyToCome ? archive.films.hold() : undefined), [archive, isAnyToCome]);
  const names = leftovers.map(({ id }) => id).join();
  const occupied = useMemo(
    () =>
      checkPostsTogether(
        archive,
        leftovers.map(({ send }) => send),
      ),
    // Another list for the same ones only says how far they are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [archive, names],
  );
  return leftovers.map((leftover) => (
    <ResumePost key={leftover.id} archive={archive} leftover={leftover} occupied={occupied} />
  ));
}

type ResumePostProps = { archive: Archive; leftover: Leftover; occupied: CheckPosts };

/** Stays until its video is in the queue, because a new log is saved with what this knows by then. */
function ResumePost({ archive, leftover, occupied }: ResumePostProps) {
  const { t } = useTranslation('video');
  const { id, edit, send, isWaiting } = leftover;
  const { attempt, log, boardUuid, wallSizeId, source } = send;
  const generation = useAuthGeneration();
  const fetchPermission = useBatchFetchPermission();
  const { askAgain } = useBatchLogs(NONE);
  const { climb, layoutId, isBenchmark, isHidden } = log.target;
  const target = useMemo(
    () => ({ ...targetWithoutClimb(climb, null), layoutId, isBenchmark, isHidden, isFromLog: true }),
    [climb, layoutId, isBenchmark, isHidden],
  );
  const save = useSaveNewLog(target, { filmedMs: filmedMsOf(attempt), undated: attempt.undated });
  const resume = () => {
    const { uuid, newUuid, form, audience, privacyRevision } = log;
    const settle = async (on: string | null) => {
      if (uuid === null) {
        const privacy = audience === 'unknown' || privacyRevision === null ? undefined : { audience, privacyRevision };
        await save({ ...form, uuid: newUuid, boardUuid: on, privacy });
      }
      return { uuid: uuid ?? newUuid, audience, target };
    };
    const approved = {
      attempt,
      edit,
      board: boardUuid === null ? null : { uuid: boardUuid },
      wallSize: wallSizeId === null ? null : { id: wallSizeId },
      log: { ...log, target, settle },
    };
    const [job] = sendJobs({
      archive,
      sends: [approved],
      generation,
      fetchPermission,
      waitForWifi: send.waitForWifi,
      askLogs: askAgain,
      t,
      before: { source, occupied },
    });
    videoPosts.resume(id, job);
  };
  useEffect(() => {
    if (isWaiting) {
      resume();
    }
    // Once for each time it is put back: with the archive that is open, and what they approved then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWaiting, archive, id]);
  return null;
}

const NONE: readonly never[] = [];
