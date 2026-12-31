import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { filmedMsOf, type Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { logOf, needsALook, type LookReason } from '../../lib/video-post/needs-a-look';
import { approvedPlace } from './approved-place';
import { sendTarget } from './send-draft';
import { usePlaceToPost, type ApprovedPlace } from './use-place-to-post';
import { useSavedTitle } from './use-post-title';

/** Nobody looks at a spinner for longer than this. What isn't known by then is for the climber to see. */
const LONGEST_WAIT_MS = 6_000;

/** What came of it: a yes to its log and board, or why the climber has to see it first. */
export type CheckReason = LookReason | 'caption';
export type Checked = { place: ApprovedPlace } | { reasons: readonly CheckReason[] };

type SendCheckProps = { archive: Archive; clip: Attempt; onChecked: (clip: Attempt, checked: Checked) => void };

/** Whether they changed the video in their photos. Undefined while the phone looks, and null when it can't say. */
function useIsChanged(archive: Archive, clip: Attempt, isAsked: boolean): boolean | null | undefined {
  // A copy in Boardsesh stays as it was, and its row says when the video in their photos is another one by now.
  const isInPhotos = clip.link !== undefined && !clip.isKept;
  const [isChanged, setChanged] = useState<boolean | null | undefined>(isInPhotos ? undefined : !!clip.isCopyOld);
  useEffect(() => {
    if (!isInPhotos || !isAsked) {
      return;
    }
    let isHere = true;
    const tell = (answer: boolean | null) => {
      if (isHere) {
        setChanged(answer);
      }
    };
    void archive.links.isSame(clip).then(
      (isSame) => tell(!isSame),
      () => tell(null),
    );
    return () => {
      isHere = false;
    };
  }, [archive, clip, isInPhotos, isAsked]);
  return isChanged;
}

/**
 * Finds out whether a ticked send can go up without its page. It has nothing to see: the log and the board come from
 * the same hook as on that page, so both always say the same. It answers once.
 */
export function SendCheck({ archive, clip: listed, onChecked }: SendCheckProps) {
  // The list gets news as soon as the phone has looked at the video. The question is about the one that was ticked.
  const [clip] = useState(listed);
  const [ofItself] = useState(() => needsALook(clip));
  const [isLate, setLate] = useState(false);
  const place = usePlaceToPost(
    useMemo(() => ({ target: sendTarget(clip), filmedMs: filmedMsOf(clip), undated: clip.undated }), [clip]),
    { approved: null },
  );
  const isChanged = useIsChanged(archive, clip, ofItself.length === 0);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), LONGEST_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  const log = logOf(clip, place);
  const caption = useSavedTitle(archive, clip, ofItself.length === 0 && log === 'found' && isChanged === false);
  const isKnown = log !== null && isChanged !== undefined;
  const isDone = ofItself.length > 0 || (isKnown && caption !== undefined) || isLate;
  const tell = useEffectEvent(() => {
    const reasons =
      ofItself.length > 0 ? ofItself : needsALook(clip, { log: log ?? 'unsure', isChanged: isChanged ?? null });
    if (caption && reasons.length === 0) {
      onChecked(clip, { reasons: ['caption'] });
      return;
    }
    const approved = reasons.length === 0 ? approvedPlace(place) : null;
    onChecked(clip, approved ? { place: approved } : { reasons: reasons.length > 0 ? reasons : ['unsure'] });
  });
  useEffect(() => {
    if (isDone) {
      tell();
    }
  }, [isDone]);
  return null;
}
