import { AppState } from 'react-native';
import { subscribePhoneNeeded } from './scan-rests';

/** Two videos of one post are cut one after the other. No use in going on between them. */
export const REST_AFTER_MS = 1000;

/**
 * Goes on after a moment with the phone free and the app in front: a check only starts there. Calling what it returns
 * takes that back.
 */
export function whenPhoneIsFree(mustRest: () => boolean, goOn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = (isFront = AppState.currentState === 'active') => {
    clearTimeout(timer);
    if (isFront && !mustRest()) {
      timer = setTimeout(() => {
        stop();
        goOn();
      }, REST_AFTER_MS);
    }
  };
  const stopHearingWork = subscribePhoneNeeded(() => look());
  const app = AppState.addEventListener('change', (appState) => look(appState === 'active'));
  const stop = () => {
    clearTimeout(timer);
    stopHearingWork();
    app.remove();
  };
  look();
  return stop;
}
