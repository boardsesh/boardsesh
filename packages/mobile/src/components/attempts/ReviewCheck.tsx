import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { canBeInCloud, type CloudVideo } from '../../lib/attempts/cloud-video';
import type { Archive } from '../../lib/attempts/use-archive';
import type { EndingScan } from '../../lib/attempts/use-ending-scan';
import { CheckPanel, EndingsRoom, ReviewEndings, type CheckWords } from './ReviewEndings';
import { useBatchTurnWords } from './use-batch-turn-words';
import type { BatchTurns } from './use-batch-turns';
import { useCloudLine, useLineWords, useSameIds, type CloudLineState } from './use-cloud-line';

type Props = {
  archive: Archive;
  videos: readonly CloudVideo[];
  endings?: EndingScan;
  batchTurns?: BatchTurns;
  onWatchEnding?: (id: string) => void;
  isReading: boolean;
  /** A video still has no label. */
  hasOpen: boolean;
  /** They said **Not now** already. */
  isCloudPutAway?: boolean;
};

const nothing = { kind: 'idle', count: 0 } as const;

/** The videos in iCloud in the words of the block. **Not now** puts them away for as long as this list is open. */
function useCloudWords({ stage, onGet, onCancel }: CloudLineState, wasPutAway: boolean): CheckWords | null {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const [isPutAway, setPutAway] = useState(wasPutAway);
  const { words, get, canCancel } = useLineWords(stage ?? nothing);
  if (!stage || (isPutAway && !canCancel)) {
    return null;
  }
  const leave = canCancel
    ? { label: common('actions.cancel'), onPress: onCancel }
    : { label: t('cloud.notNow'), onPress: () => setPutAway(true) };
  return {
    actions: [
      ...(get ? [{ label: get, disabled: false, onPress: onGet, testID: 'review-cloud-get' }] : []),
      { ...leave, disabled: false, testID: 'review-cloud-leave' },
    ],
    note: words,
  };
}

/**
 * The block between the line about the review and the first pile, at one height. A list with videos that can be in
 * iCloud always has it, because the phone only says later which of them are.
 */
export function ReviewCheck({
  archive,
  videos,
  endings,
  batchTurns,
  onWatchEnding,
  isReading,
  hasOpen,
  isCloudPutAway = false,
}: Props) {
  const ids = useSameIds(videos.filter(canBeInCloud).map(({ id }) => id));
  const cloud = useCloudWords(useCloudLine(archive, 'review', ids, ids), isCloudPutAway);
  const turns = useBatchTurnWords(batchTurns);
  if (batchTurns?.progress && turns) {
    return <CheckPanel {...turns} keepsRoom />;
  }
  const keepsRoom = ids.length > 0;
  const canCheck = !!endings && !!onWatchEnding;
  if (!canCheck && !keepsRoom && !turns) {
    return null;
  }
  if (isReading) {
    return <EndingsRoom />;
  }
  if (!canCheck) {
    const check = cloud ?? turns;
    return <CheckPanel actions={check?.actions ?? []} note={check?.note ?? null} keepsRoom />;
  }
  return (
    <ReviewEndings
      scan={endings}
      open={onWatchEnding}
      single={videos.length === 1}
      hasOpen={hasOpen}
      cloud={cloud}
      turns={turns}
      // Always: a finished check has no button left, and the first pile must not move up for that.
      keepsRoom
    />
  );
}
