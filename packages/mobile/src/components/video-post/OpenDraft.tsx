import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { defaultEdit, type VideoEdit } from '@boardsesh/video-edit';
import { announceQueued } from '../../lib/announce-queued';
import { callAttempt } from '../../lib/attempts/import-pipeline/attempt-after-all';
import { useArchive } from '../../lib/attempts/use-archive';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { needsALook } from '../../lib/video-post/needs-a-look';
import { approvedPlace } from './approved-place';
import type { VideoDraft } from './open-post-video';
import { PostStep } from './PostStep';
import { SendDetails } from './SendDetails';
import { StillOfEdit } from './StillOfEdit';
import { usePlaceToPost } from './use-place-to-post';
import { usePostDraft } from './use-post-draft';

type OpenDraftProps = { id: string; picked: VideoDraft; onClose: () => void };

/** One video: a look at it, and then where it goes, with Post. */
export function OpenDraft({ id, picked, onClose }: OpenDraftProps) {
  const { t } = useTranslation('video');
  // The account that picked it. Nothing here outlives its sign-out.
  const [generation] = useState(captureAuthCredentialGeneration);
  const place = usePlaceToPost(picked);
  const { target, log, board, wallSize } = place;
  const draft = useMemo(() => ({ ...picked, target }), [picked, target]);
  const { archive, video } = draft;
  const latestPlace = useRef(place);
  latestPlace.current = place;
  const approve = useCallback(() => approvedPlace(latestPlace.current), []);
  const { isPosted, post } = usePostDraft(
    id,
    draft,
    {
      boardUuid: board?.uuid ?? null,
      wallSizeId: wallSize?.id ?? null,
      logUuid: log.choices.chosenUuid ?? null,
      approve,
      begin: log.begin,
    },
    generation,
    onClose,
  );
  /** How it opens, and then the way they last left the page with the video. */
  const [edit, setEdit] = useState<VideoEdit>(() => archive?.edit ?? defaultEdit(video.seconds * 1000));
  /** They had their look. Any change after that asks for another one. */
  const [isSeen, setSeen] = useState(false);
  /** They went on from the page once, so closing throws at least that away. */
  const [hasGoneOn, setGoneOn] = useState(false);
  const [isDetails, setDetails] = useState(false);
  const [isMarkFailed, setMarkFailed] = useState(false);
  const library = useArchive();
  const attempt = archive?.attempt;
  const isFiledForThem = attempt?.checkFinishBeforePost === true;

  const markAttempt = async () => {
    if (!attempt || !library || library.owner !== archive?.owner) {
      return;
    }
    setMarkFailed(false);
    try {
      await callAttempt(library, attempt.id);
    } catch {
      setMarkFailed(true);
      return;
    }
    if (library.current()) {
      announceQueued(t('bulk.attempt'));
      onClose();
    }
  };
  if (isDetails && isSeen) {
    return (
      <SendDetails
        sends={[
          {
            id,
            target,
            still: <StillOfEdit uri={video.uri} edit={edit} />,
            place,
            problem: null,
            onPress: isPosted ? null : () => setDetails(false),
          },
        ]}
        leading={{ kind: 'back', onPress: () => setDetails(false) }}
        number={1}
        isLinked={archive?.linked !== undefined}
        isBusy={isPosted}
        onPost={() => post(edit)}
      />
    );
  }
  return (
    <>
      <PostStep
        video={video}
        videoKey={id}
        edit={edit}
        approvedEdit={isSeen ? edit : null}
        place={place}
        isFiledForThem={isFiledForThem}
        needsCrop={attempt ? needsALook(attempt).includes('crop') : video.width > video.height}
        savedTrim={archive?.savedTrim}
        menu={{ onLeaveOut: null, onAttempt: isFiledForThem ? () => void markAttempt() : null }}
        hasOtherChanges={hasGoneOn}
        isPosting={isPosted}
        problem={isMarkFailed ? t('attempts.changeFailed') : null}
        onNext={(next) => {
          setEdit(next);
          setGoneOn(true);
          setSeen(true);
          setDetails(true);
        }}
        onOther={() => setSeen(false)}
        onCropped={archive?.saveCrop}
        onClose={onClose}
      />
      {place.sheet}
    </>
  );
}
