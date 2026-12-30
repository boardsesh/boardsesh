import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { CheckContext } from '../../lib/attempts/check-questions/types';
import { leftoverTurns } from '../../lib/attempts/import-wizard/leftover-turns';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';

const NOTHING: NonNullable<CheckContext['turns']> = new Map();
const nobody = () => () => {};

/** Where the tries are in the long videos that no import looks at. `clips`: null while they are being read. */
export function useLeftoverTurns(archive: Archive, clips: readonly ReviewClip[] | null, isAsking: boolean) {
  useEffect(() => (isAsking ? leftoverTurns?.show() : undefined), [isAsking]);
  useEffect(() => {
    if (clips && isAsking) {
      leftoverTurns?.bring(archive, clips);
    }
  }, [archive, clips, isAsking]);
  return useSyncExternalStore(
    leftoverTurns?.subscribe ?? nobody,
    useCallback(() => leftoverTurns?.found(archive) ?? NOTHING, [archive]),
  );
}
