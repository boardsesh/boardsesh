import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VideoEdit } from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { isStillApproved, sameVideo, type ApprovedSend } from '../../lib/video-post/send-batch';
import { useClimbName } from '../attempts/use-climb-name';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { approvedPlace } from './approved-place';
import { LastAttempt } from './LastAttempt';
import { OpeningClip } from './OpeningClip';
import type { PostNotice } from './PostSendView';
import { PostStep } from './PostStep';
import { needsALook, type LookReason } from '../../lib/video-post/needs-a-look';
import { useLookWords } from './use-look-words';
import { sameSendTarget } from '../../lib/video-post/batch-choice';
import { useOpenedSend, type OpenedSend } from './use-opened-send';
import { usePlaceToPost, type ApprovedPlace } from './use-place-to-post';

/** What they had changed when they went back from it without a yes. */
export type UnfinishedSend = { attempt: Attempt; edit: VideoEdit; place: ApprovedPlace | null };

type PageProps = {
  /** "1 of 2", or null for the name of its climb. */
  title: string | null;
  /** Null for a send on its own: then the way out is to close. */
  onLeaveOut: (() => void) | null;
  /** It was no send after all, although it was filed as one for them. */
  onAttempt: () => void;
  /** What they said yes to, for as long as that stands. */
  approved: ApprovedSend | null;
  /** The log of that is gone, so it needs another one. */
  isLogGone: boolean;
  unfinished: UnfinishedSend | null;
  /** The question about all of them is up. */
  isPosting: boolean;
  problem: string | null;
  /** Why it needs a look. */
  reasons: readonly LookReason[];
  /** Leaving throws away a yes, or a trim, a crop or a log that they changed on any of the pages. */
  hasChanges: boolean;
  /** `isChanged`: with a trim, a crop or a log that they chose on this page. */
  onApprove: (send: ApprovedSend, isChanged: boolean) => void;
  onTakeBack: (id: string) => void;
  /** To the page before it, or the list that they opened this from. Null on the first one. */
  onBack: ((unfinished: UnfinishedSend | null, isChanged: boolean) => void) | null;
  /** They called the video of the page before an attempt. Undo leaves this page like `onBack` does. */
  lastAttempt: {
    hasFailed: boolean;
    onUndo: (unfinished: UnfinishedSend | null, isChanged: boolean) => void;
  } | null;
  onClose: () => void;
};

type PostSendPageProps = PageProps & { archive: Archive; clip: Attempt };

/** One of the sends that need a look. Going on from it is the yes to what the page says. */
export function PostSendPage({ archive, clip, ...page }: PostSendPageProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const { opened, ...opening } = useOpenedSend(archive, clip, sameSendTarget);
  const [paused, setPaused] = useState<UnfinishedSend | null>(null);
  const { title, onLeaveOut, lastAttempt, onBack, onClose, hasChanges } = page;
  // The page that opens after this one asks by itself.
  const { requestClose } = useUnsavedSheetGuard({ visible: !opened, dirty: hasChanges || !!paused, onClose });
  if (opened) {
    const kept = paused && sameVideo(paused.attempt, opened.attempt) ? paused : null;
    return (
      <OpenedPage
        {...page}
        {...opened}
        unfinished={kept ?? page.unfinished}
        hasChanges={hasChanges || !!kept}
        onApprove={(send, edited) => page.onApprove(send, edited || !!kept)}
        lastAttempt={
          lastAttempt && {
            ...lastAttempt,
            onUndo: (left, edited) => lastAttempt.onUndo(left, edited || !!kept),
          }
        }
        onBack={onBack && ((left, edited) => onBack(left, edited || !!kept))}
        onPause={setPaused}
      />
    );
  }
  return (
    <OpeningClip
      bar={{
        title: title ?? nameOf(clip.climbName),
        leading: onBack
          ? { kind: 'back', onPress: () => onBack(paused, !!paused), disabled: page.isPosting }
          : { kind: 'close', onPress: requestClose },
      }}
      about={title === null ? undefined : [nameOf(clip.climbName)]}
      status={
        lastAttempt && (
          <LastAttempt hasFailed={lastAttempt.hasFailed} onUndo={() => lastAttempt.onUndo(paused, !!paused)} />
        )
      }
      opening={opening}
    >
      {onLeaveOut ? (
        <InsetGroupedActionRow label={t('yours.leaveOut')} disabled={page.isPosting} onPress={onLeaveOut} />
      ) : null}
    </OpeningClip>
  );
}

function OpenedPage({
  attempt,
  draft,
  title,
  onLeaveOut,
  onAttempt,
  approved: approvedBefore,
  isLogGone,
  unfinished,
  isPosting,
  problem,
  reasons,
  hasChanges,
  onApprove,
  onTakeBack,
  onPause,
  lastAttempt,
  onBack,
  onClose,
}: PageProps & OpenedSend & { onPause: (edit: UnfinishedSend) => void }) {
  const pause = useCallback((edit: VideoEdit) => onPause({ attempt, edit, place: null }), [onPause, attempt]);
  // What they picked before belongs to the video the way it was then.
  const approved = approvedBefore && isStillApproved(approvedBefore, attempt) ? approvedBefore : null;
  const started = unfinished && sameVideo(unfinished.attempt, attempt) ? unfinished : null;
  const previousPlace = started && sameSendTarget(started.attempt, attempt) ? started.place : null;
  const given = approved && !isLogGone ? approved : previousPlace;
  const place = usePlaceToPost(draft, { approved: given });
  const { isAsApproved } = place;
  const isChanged = approved !== null && !isAsApproved;
  useEffect(() => {
    if (isChanged) {
      onTakeBack(attempt.id);
    }
  }, [isChanged, onTakeBack, attempt.id]);
  const { archive: source, video } = draft;
  const isFiledForThem = attempt.checkFinishBeforePost === true;
  const leftWith = (edit: VideoEdit): UnfinishedSend => ({ attempt, edit, place: approvedPlace(place) });
  // They have seen it once they said yes.
  const words = useLookWords()(approved ? [] : reasons);
  // What changed in their photos is for the video to show. Anything else is about its log.
  const look: PostNotice | null = words && { words: words.line, onPress: words.isAboutLog ? place.onChange : null };
  return (
    <>
      <PostStep
        video={video}
        edit={approved?.edit ?? started?.edit ?? source.edit}
        place={place}
        title={title}
        videoKey={attempt.id}
        approvedEdit={approved?.edit}
        look={look}
        lastAttempt={
          lastAttempt && {
            ...lastAttempt,
            onUndo: (edit, isEdited) => lastAttempt.onUndo(leftWith(edit), isEdited),
          }
        }
        isFiledForThem={isFiledForThem}
        needsCrop={needsALook(attempt).includes('crop')}
        menu={{ onLeaveOut, onAttempt: isFiledForThem ? onAttempt : null }}
        hasOtherChanges={hasChanges}
        isPosting={isPosting}
        problem={problem}
        savedTrim={source.savedTrim}
        onNext={(edit, isEdited) => {
          const now = approvedPlace(place);
          if (now) {
            onApprove({ ...now, attempt, edit }, isEdited);
          }
        }}
        onOther={() => onTakeBack(attempt.id)}
        onPauseEdit={pause}
        onCropped={source.saveCrop}
        onBack={onBack && ((edit, isEdited) => onBack(leftWith(edit), isEdited))}
        onClose={onClose}
      />
      {place.sheet}
    </>
  );
}
