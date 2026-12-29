// The climber paused posting with the button on the system's notification (Android, `long-tasks` flag). The upload
// queue then treats the phone as away (`phone-state.ts`): it stops where it is, keeps what the server has, and goes on
// from there. In memory only, so it never outlives the app. A copy that is being made is finished, and waits.
//
// Coming back to the app, or doing something with a post, lifts it (`long-tasks/background/video-post-kind.ts`).

const listeners = new Set<() => void>();
let isPaused = false;

const change = (next: boolean) => {
  if (next !== isPaused) {
    isPaused = next;
    listeners.forEach((listener) => listener());
  }
};

export const postingPause = {
  isOn: () => isPaused,
  start: () => change(true),
  lift: () => change(false),
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
