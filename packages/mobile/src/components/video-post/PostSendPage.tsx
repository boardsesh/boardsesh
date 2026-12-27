import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { VideoEdit } from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { isStillApproved, sameVideo, type ApprovedSend } from '../../lib/video-post/send-batch';
import { useClimbName } from '../attempts/use-climb-name';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { approvedPlace } from './approved-place';
import { OpeningClip } from './OpeningClip';
import { useStepWords, type PostStepOf } from './use-step-words';
import { PostStep } from './PostStep';
import { useOpenedSend, type OpenedSend } from './use-opened-send';
import { usePlaceToPost, type ApprovedPlace } from './use-place-to-post';

/** What they had changed when they went back from it without a yes. */
export type UnfinishedSend = { attempt: Attempt; edit: VideoEdit; place: ApprovedPlace | null };

type PageProps = {
  step: PostStepOf | null;
  /** What they said yes to, for as long as that stands. */
  approved: ApprovedSend | null;
  /** The log of that is gone, so it needs another one. */
  isLogGone: boolean;
  unfinished: UnfinishedSend | null;
  /** The question about all of them is up. */
  isPosting: boolean;
  problem: string | null;
  /** Next, or Post for all of them. */
  onward: { kind: 'forward' | 'send'; label: string };
  /** Why it needs a look, in words. */
  look: string | null;
  /** Leaving throws away a trim, a crop or a log that they changed on any of the pages. */
  hasChanges: boolean;
  /** `isChanged`: with a trim, a crop or a log that they chose on this page. */
  onApprove: (send: ApprovedSend, isChanged: boolean) => void;
  onTakeBack: (id: string) => void;
  /** Null on the first one. */
  onBack: ((unfinished: UnfinishedSend | null, isChanged: boolean) => void) | null;
  onClose: () => void;
};

type PostSendPageProps = PageProps & { archive: Archive; clip: Attempt };

/** One of several sends. Going on from it is the yes to what the page says. */
export function PostSendPage({ archive, clip, ...page }: PostSendPageProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const { opened, ...opening } = useOpenedSend(archive, clip);
  const { step, onBack, onClose, hasChanges } = page;
  const stepWords = useStepWords(step);
  // The page that opens after this one asks by itself.
  const { requestClose } = useUnsavedSheetGuard({ visible: !opened, dirty: hasChanges, onClose });
  if (opened) {
    return <OpenedPage {...page} {...opened} />;
  }
  return (
    <OpeningClip
      bar={{
        title: nameOf(clip.climbName),
        leading: onBack
          ? { kind: 'back', onPress: () => onBack(null, false) }
          : { kind: 'cancel', onPress: requestClose },
      }}
      about={[stepWords]}
      opening={opening}
    >
      {step ? <InsetGroupedActionRow label={t('yours.leaveOut')} onPress={step.onLeaveOut} /> : null}
    </OpeningClip>
  );
}

const nothing = () => {};

function OpenedPage({
  attempt,
  draft,
  step,
  approved: approvedBefore,
  isLogGone,
  unfinished,
  isPosting,
  problem,
  onward,
  look,
  hasChanges,
  onApprove,
  onTakeBack,
  onBack,
  onClose,
}: PageProps & OpenedSend) {
  // What they picked before belongs to the video the way it was then.
  const approved = approvedBefore && isStillApproved(approvedBefore, attempt) ? approvedBefore : null;
  const started = unfinished && sameVideo(unfinished.attempt, attempt) ? unfinished : null;
  const given = approved && !isLogGone ? approved : (started?.place ?? null);
  const place = usePlaceToPost(draft, { approved: given });
  const { isAsApproved } = place;
  const isChanged = approved !== null && !isAsApproved;
  useEffect(() => {
    if (isChanged) {
      onTakeBack(attempt.id);
    }
  }, [isChanged, onTakeBack, attempt.id]);
  const { archive: source, video } = draft;
  return (
    <>
      <PostStep
        video={video}
        edit={approved?.edit ?? started?.edit ?? source.edit}
        place={place}
        step={step}
        approvedEdit={approved?.edit}
        // They have seen it once they said yes.
        look={approved ? null : look}
        hasOtherChanges={hasChanges}
        isPosting={isPosting}
        making={null}
        canStop={false}
        problem={problem}
        savedTrim={source.savedTrim}
        isLinked={attempt.link !== undefined}
        onward={onward}
        onPost={(edit, isEdited) => {
          const now = approvedPlace(place);
          if (now) {
            onApprove({ ...now, attempt, edit }, isEdited);
          }
        }}
        onOther={() => onTakeBack(attempt.id)}
        onCropped={source.saveCrop}
        onBack={onBack && ((edit, isEdited) => onBack({ attempt, edit, place: approvedPlace(place) }, isEdited))}
        onStop={nothing}
        onClose={onClose}
      />
      {place.sheet}
    </>
  );
}
