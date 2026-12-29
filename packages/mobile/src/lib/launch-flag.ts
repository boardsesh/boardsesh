import type { createMMKV } from 'react-native-mmkv';

// A feature flag as this launch goes by it, for a choice that can't change half way, such as who sends a video.
// PostHog answers a moment after the start, and by then work may already run one way. So an answer is kept for the
// NEXT launch, and this one goes by what the last one kept. Nothing kept is off.

type FlagStorage = Pick<ReturnType<typeof createMMKV>, 'getBoolean' | 'set' | 'remove'>;

/** What PostHog last said. */
const ANSWER_KEY = 'answer';
/** The tester's own switch, while there is one. It wins. */
const OVERRIDE_KEY = 'override';

export function createLaunchFlag(open: () => FlagStorage) {
  let opened: FlagStorage | null = null;
  let isOnThisLaunch: boolean | null = null;
  const storage = () => (opened ??= open());

  const readKept = (): boolean => {
    try {
      return (storage().getBoolean(OVERRIDE_KEY) ?? storage().getBoolean(ANSWER_KEY)) === true;
    } catch {
      return false;
    }
  };
  /** Read once, at the first question. */
  const isOn = (): boolean => (isOnThisLaunch ??= readKept());

  const keep = (key: string, enabled: boolean | null) => {
    // Settled before anything new is kept, so this launch can't pick that up.
    isOn();
    try {
      if (enabled === null) {
        storage().remove(key);
      } else if (storage().getBoolean(key) !== enabled) {
        storage().set(key, enabled);
      }
    } catch {
      // Not kept: the next launch goes by what was there before.
    }
  };

  return {
    isOn,
    keepAnswer: (enabled: boolean) => keep(ANSWER_KEY, enabled),
    /** Null when the tester has no switch set. */
    keepOverride: (enabled: boolean | null) => keep(OVERRIDE_KEY, enabled),
  };
}

export type LaunchFlag = ReturnType<typeof createLaunchFlag>;
