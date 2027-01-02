import { useEffect, useState } from 'react';
import { getStoredBoardAngles } from '../../../lib/boards/board-angle-store';
import { reportError } from '../../../lib/error-reporting';

const NO_ANGLES: Readonly<Record<string, number>> = {};

/** What each board was last set to on this phone, which is what a switch sets it to. */
export function useRememberedAngles(): Readonly<Record<string, number>> {
  const [angles, setAngles] = useState(NO_ANGLES);
  useEffect(() => {
    let isMounted = true;
    getStoredBoardAngles().then((stored) => {
      if (isMounted) {
        setAngles(stored);
      }
    }, reportError);
    return () => {
      isMounted = false;
    };
  }, []);
  return angles;
}
