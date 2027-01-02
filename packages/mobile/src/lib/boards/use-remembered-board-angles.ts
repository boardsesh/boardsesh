import { useEffect, useState } from 'react';
import { reportError } from '../error-reporting';
import { getStoredBoardAngles } from './board-angle-store';

/** What each board was last set to on this phone, by uuid, as it was when the screen opened. Null until it is read. */
export function useRememberedBoardAngles(isWanted: boolean): Readonly<Record<string, number>> | null {
  const [angles, setAngles] = useState<Readonly<Record<string, number>> | null>(null);
  useEffect(() => {
    if (!isWanted) {
      return undefined;
    }
    let isCurrent = true;
    void getStoredBoardAngles()
      .catch((error: unknown) => {
        reportError(error);
        // A pick that can't read them either falls back to the record.
        return {};
      })
      .then((stored) => {
        if (isCurrent) {
          setAngles(stored);
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [isWanted]);
  return angles;
}
