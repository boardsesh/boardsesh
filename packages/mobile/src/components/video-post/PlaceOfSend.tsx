import { memo, useEffect, useLayoutEffect, useMemo } from 'react';
import { filmedMsOf } from '../../lib/attempts/types';
import type { BatchChoice } from '../../lib/video-post/batch-choice';
import { approvedPlace, isSamePlace } from './approved-place';
import { sendTarget } from './send-draft';
import { usePlaceToPost, type PlaceToPost } from './use-place-to-post';

type PlaceOfSendProps = {
  send: BatchChoice;
  /** Nothing they approved can change while the question is up. */
  isAsking: boolean;
  /** Has to be the same function every time: this answers whenever it is drawn. */
  onPlace: (id: string, place: PlaceToPost) => void;
  approve: (send: BatchChoice) => boolean;
  takeBack: (id: string) => void;
};

/**
 * The log and the board of one approved send, for the page that shows all of them. It has nothing to see. What they
 * choose there is part of their yes from then on, with the same edit. A send that ends up on another log needs its
 * own page again.
 */
export const PlaceOfSend = memo(function PlaceOfSend({ send, isAsking, onPlace, approve, takeBack }: PlaceOfSendProps) {
  const { attempt } = send;
  const place = usePlaceToPost(
    useMemo(
      () => ({ target: sendTarget(attempt), filmedMs: filmedMsOf(attempt), undated: attempt.undated }),
      [attempt],
    ),
    { approved: send },
  );
  useLayoutEffect(() => onPlace(attempt.id, place));

  const { isBoardOpen, isBoardLeftOpen, isAsApproved, isSettled } = place;
  const { chosenUuid } = place.log.choices;
  const isSameLog = chosenUuid === send.log.uuid || (send.log.uuid === null && chosenUuid === send.log.newUuid);
  const isSameBoard =
    isSamePlace(send, place) &&
    (send.isBoardOpen ?? false) === isBoardOpen &&
    (send.isBoardLeftOpen ?? false) === isBoardLeftOpen;
  const isOther = isSettled && !(isAsApproved && isSameBoard);
  useEffect(() => {
    if (!isOther || isAsking) {
      return;
    }
    const now = isSameLog ? approvedPlace(place) : null;
    if (now) {
      approve({ ...send, isBoardOpen: undefined, isBoardLeftOpen: undefined, ...now });
    } else {
      takeBack(attempt.id);
    }
  }, [isOther, isSameLog, isAsking, place, send, approve, takeBack, attempt.id]);
  return null;
});
