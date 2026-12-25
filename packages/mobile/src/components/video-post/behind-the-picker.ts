import { AppState, Platform } from 'react-native';

// The phone says when its picker has an answer, and not when the picker is there or gone. These times stand
// in for that. None of them has to be exact: the screen that waits for them is one that nobody sees yet.

/** A screen that never said it is up. */
const SCREEN_IS_UP_MS = 800;
/** An iPhone's picker has slid up over the whole screen by then. */
const PICKER_IS_UP_MS = 1_000;
/** Android's picker is a screen of its own, and this app is told when it is back. */
const ANDROID_NEVER_LEFT_MS = 3_000;
/** After Android's picker closed. An answer that nothing was picked comes before this. */
const NO_ANSWER_MS = 300;
/** An iPhone answers as its picker starts to go, and a screen can't be closed under one. */
const PICKER_IS_GONE_MS = Platform.select({ ios: 700, default: 100 });

/** After this the climber hears what the picker waits for. */
export const SAY_IT_WAITS_MS = 1_000;

type ScreenEvent = { data?: { closing?: boolean } };
export type ScreenEvents = {
  addListener: (event: 'transitionEnd' | 'blur', listener: (event: ScreenEvent) => void) => () => void;
};

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export const pickerIsGone = (): Promise<void> => wait(PICKER_IS_GONE_MS);

/** An iPhone opens its picker on top of a screen that is there, and not on one that is on its way. */
export function screenIsUp(navigation: ScreenEvents): Promise<void> {
  let stop = () => {};
  const isUp = new Promise<void>((resolve) => {
    stop = navigation.addListener('transitionEnd', ({ data }) => {
      if (data?.closing !== true) {
        resolve();
      }
    });
  });
  return Promise.race([isUp, wait(SCREEN_IS_UP_MS)]).finally(() => stop());
}

/**
 * Calls back when the screen under the picker can be drawn, so that the picker closes on it. An iPhone's
 * picker covers all of it by then. Android's can leave half in sight, so there it waits until the picker is
 * gone and nothing says that the climber went back.
 */
export function onceBehindThePicker(draw: () => void): () => void {
  if (Platform.OS !== 'android') {
    const timer = setTimeout(draw, PICKER_IS_UP_MS);
    return () => clearTimeout(timer);
  }
  let hasLeft = false;
  let timer = setTimeout(draw, ANDROID_NEVER_LEFT_MS);
  const listening = AppState.addEventListener('change', (state) => {
    if (state !== 'active') {
      hasLeft = true;
      clearTimeout(timer);
    } else if (hasLeft) {
      clearTimeout(timer);
      timer = setTimeout(draw, NO_ANSWER_MS);
    }
  });
  return () => {
    clearTimeout(timer);
    listening.remove();
  };
}
