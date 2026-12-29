import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { CheckVideo } from '../../lib/attempts/check-questions/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { ClimbOfRecordings } from '../attempts/ClimbOfRecordings';
import { ReviewTurns } from '../attempts/ReviewTurns';
import type { Check, CheckDetour as Detour } from './use-check';

type Props = {
  archive: Archive;
  check: Check;
  detour: Detour;
  videos: ReadonlyMap<string, CheckVideo>;
  focused: boolean;
};

/** The climb picker, or the video on its way into parts. Both are the ones of the rest of the app. */
export function CheckDetour({ archive, check, detour, videos, focused }: Props) {
  const { t } = useTranslation('video');
  const { context, leaveDetour } = check;
  const found = useMemo(() => detour.videoIds.flatMap((id) => videos.get(id) ?? []), [detour.videoIds, videos]);
  const hasParts = useRef(false);
  const isGone = !found.length;
  useEffect(() => {
    // Deleted meanwhile, or the run knows its climb by now.
    if (isGone) {
      leaveDetour();
    }
  }, [isGone, leaveDetour]);
  if (isGone) {
    return null;
  }
  const [{ id, reading, previousClimb, turns }] = found;
  if (detour.is === 'climbs') {
    return (
      <ClimbOfRecordings
        title={t('check.whichClimb.question', { count: found.length })}
        archive={archive}
        chosen={found.map((video) => video.reading)}
        match={context.matches.get(id)}
        logs={context.logs}
        recent={context.recent}
        previous={previousClimb}
        isMatching={false}
        isFocused={focused}
        isBusy={false}
        notice={null}
        onLeave={leaveDetour}
        onChoose={check.pickClimb}
      />
    );
  }
  const leave = () => (hasParts.current ? check.splitDone() : leaveDetour());
  return (
    <ReviewTurns
      archive={archive}
      clip={reading.clip}
      suggestions={turns}
      focused={focused}
      back={leave}
      onAdded={(part) => {
        hasParts.current = true;
        check.partAdded(part.id);
      }}
      onReview={leave}
    />
  );
}
