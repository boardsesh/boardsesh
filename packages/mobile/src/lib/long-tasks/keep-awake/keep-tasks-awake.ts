import type { AwakeSource } from './awake-sources';

export type KeepAwakeIO = {
  sources: readonly AwakeSource[];
  app: {
    /** In another app or locked. Under the phone's own sheet is not away. */
    isAway: () => boolean;
    subscribe: (listener: () => void) => () => void;
  };
  hold: (tag: string) => void;
  release: (tag: string) => void;
};

/**
 * Holds the screen on for each source that needs it, with the app in front, and lets go as soon as either ends. It
 * touches no tag but the sources' own. The returned function lets go of all of them.
 */
export function keepTasksAwake({ sources, app, hold, release }: KeepAwakeIO): () => void {
  const held = new Set<string>();
  const look = ({ tag, isNeeded }: AwakeSource) => {
    const isWanted = !app.isAway() && isNeeded();
    if (isWanted === held.has(tag)) {
      return;
    }
    if (isWanted) {
      held.add(tag);
      hold(tag);
    } else {
      held.delete(tag);
      release(tag);
    }
  };
  const lookAtAll = () => sources.forEach(look);
  // A reload of the JavaScript can leave the native side holding what the last run asked for.
  sources.forEach(({ tag }) => release(tag));
  const leaves = [...sources.map((source) => source.subscribe(() => look(source))), app.subscribe(lookAtAll)];
  lookAtAll();
  return () => {
    leaves.forEach((leave) => leave());
    held.forEach(release);
    held.clear();
  };
}
