import { useEffect, useRef } from 'react';
import { useNavigation } from 'expo-router';

type ShownNavigation = {
  addListener: (event: 'transitionEnd', listener: (event: { data?: { closing?: boolean } }) => void) => () => void;
};

/** Some transitions never say that they are over: with less motion, or when the page was there already. */
const LONGEST_TRANSITION_MS = 800;

/**
 * Runs once, when the page this is on has come all the way in. A sheet that opens during the transition
 * is dropped on iOS.
 */
export function useOnceShown(isWanted: boolean, run: () => void): void {
  const navigation = useNavigation() as unknown as ShownNavigation;
  const latest = useRef(run);
  latest.current = run;
  const isDone = useRef(!isWanted);
  useEffect(() => {
    if (isDone.current) {
      return;
    }
    const finish = () => {
      if (!isDone.current) {
        isDone.current = true;
        latest.current();
      }
    };
    const stop = navigation.addListener('transitionEnd', ({ data }) => {
      if (!data?.closing) {
        finish();
      }
    });
    const timer = setTimeout(finish, LONGEST_TRANSITION_MS);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [navigation]);
}
