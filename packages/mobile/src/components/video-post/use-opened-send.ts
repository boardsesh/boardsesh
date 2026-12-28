import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { openLinkedSend, wasCancelled } from '../../lib/video-post/open-linked-send';
import { sameVideo } from '../../lib/video-post/send-batch';
import type { CloudProgress } from '../attempts/FromCloud';
import { linkedProblem } from '../attempts/linked-problem';
import { useMayFetch } from '../attempts/use-may-fetch';
import { usePhotoAccess } from '../attempts/use-photo-access';
import { linkedDraft, sendDraft } from './send-draft';

export type OpenedSend = {
  /** The way it was once the video was open. */
  attempt: Attempt;
  draft: ReturnType<typeof sendDraft>;
};

/**
 * One private video, open for as long as this is mounted. It comes out of the climber's own photos when that is
 * where it is. One that they change there meanwhile is opened again.
 */
export function useOpenedSend(archive: Archive, clip: Attempt, matches = sameVideo) {
  const { t } = useTranslation('video');
  const mayFetch = useMayFetch();
  const { access } = usePhotoAccess();
  const [opened, setOpened] = useState<(OpenedSend & { listed: Attempt }) | null>(null);
  const [cloud, setCloud] = useState<CloudProgress | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const now = { clip, access, t };
  const latest = useRef(now);
  latest.current = now;

  // The list hears about a change a moment later than the video does, so only a change of the list counts.
  const isStale = opened !== null && !matches(opened.listed, clip) && !matches(opened.attempt, clip);
  if (isStale) {
    setOpened(null);
    setTurn(turn + 1);
  }
  useLayoutEffect(() => {
    const { clip: listed } = latest.current;
    setProblem(null);
    // A kept file may appear before the Photos row refreshes. Open that row with a source check.
    const uri = !listed.link || listed.isKept ? archive.uri(listed.id) : null;
    if (uri) {
      setOpened({ listed, attempt: listed, draft: sendDraft(archive, listed, uri) });
      return;
    }
    if (!listed.link) {
      setProblem(latest.current.t('archivePublish.failed'));
      return;
    }
    let isHere = true;
    const send = openLinkedSend(
      archive,
      listed,
      (fraction) => {
        if (isHere) {
          setCloud(fraction < 1 ? { fraction, stop: send.release } : null);
        }
      },
      mayFetch,
    );
    void send.opened.then(
      (linked) => {
        if (isHere) {
          setCloud(null);
          setOpened({ listed, attempt: linked.attempt, draft: linkedDraft(archive, linked) });
        }
      },
      (failure: unknown) => {
        if (!isHere) {
          return;
        }
        const { access: photos, t: say } = latest.current;
        setCloud(null);
        setProblem(
          (wasCancelled(failure) ? say('linked.inCloud') : linkedProblem(failure, say, photos, listed)) ??
            say('archivePublish.failed'),
        );
      },
    );
    return () => {
      isHere = false;
      send.release();
    };
  }, [archive, mayFetch, turn]);
  return {
    opened: isStale ? null : opened,
    cloud,
    problem,
    tryAgain: useCallback(() => setTurn((before) => before + 1), []),
  };
}
