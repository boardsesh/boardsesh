# Long tasks

Pure TypeScript model of the app's long-running work: posting videos, board downloads, imports, exports. It knows
which state a task is in, how far it is, what the shared system card says and when a finished task deserves a
notification. It has no React, no storage and no platform calls: the clock and the timer are passed in.

## The rules

- **States.** `canTransition` holds the table (`src/transitions.ts`). `applyTransition` stamps the times. A change
  that isn't allowed gives the same record back with a reason and never throws. A task that ended leaves only through
  `queued`, so a late tick can't bring it back.
- **Restarts.** Some engines restart a task straight from failed or stopped, such as cutting a video again. The guard
  refuses `failed → running`, and the row would stay failed. On a restart either go to `queued` and then `running`, or
  upsert the new record without `applyTransition`.
- **Progress.** `progressFraction` is null when a task can't say how far it is. Show a moving segment then, never an
  empty track.
- **One number.** `progressNumber` is a count for videos, climbs, rows and files, and a percent for everything else.
  Percents round down and stop at 99 until the task is done.
- **The card.** `aggregateCard` names the task started last that hasn't ended, counts the others and gives a fraction that never goes
  back when tasks join or leave. A task with no tick for a minute leaves the mean but stays on the card. The last one
  is never left out. Automatic work never joins.
- **In the background.** `movesByItself` says which states are worth keeping the app running for, `cardActionOf` which
  button the card gets (Pause, or Stop where it loses nothing), and `haltedState` what a task is once the app is no
  longer kept running. A task on the card gives a sign of life every `CARD_HEARTBEAT_MS`.
- **Notifications.** `shouldNotify` says yes only when the climber was away and gave permission. Success also needs 30
  seconds of work. A failure doesn't, and neither does a task that needs the climber's answer to go on (`needs-look`).
  `notifyOnDone: 'failure-only'` is for work whose success another notice already tells, such as a push. `'never'` and
  automatic work say nothing either way.
- **Sections.** `taskSection` puts a task the system or heat paused, or one that waits for the climber's answer, under
  "needs a look". One the climber paused is only waiting, and so is
  one that broke off with the app away and goes on by itself on return (`waiting` for `app-open`).
- **Words are keys.** Records carry i18n keys and params, never rendered strings.

## How an adapter uses it

The engine stays the source of truth. An adapter turns its state into records and wires the actions to the engine's
own functions.

```ts
import { createTaskRegistry } from '@boardsesh/long-tasks';

const registry = createTaskRegistry({
  now: Date.now,
  schedule: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
});

engine.subscribe((post) => {
  registry.upsert(recordOfPost(post), { stop: () => engine.stop(post.id), retry: () => engine.retry(post.id) });
});
```

Upsert as often as the engine ticks, with `updatedAt` set to the tick's time. An upsert that changes nothing a climber
can see tells nobody, but `tickedAt` keeps its time: pass that to `aggregateCard` so a slow download isn't taken for a
stalled one. The registry doesn't check transitions, because the engine already decided. Call `reset()` when the
climber signs out: the summary is empty at once.

`get` with `subscribeTask`, `ids` with `subscribeIds` and `summary` with `subscribeSummary` each work with React's
`useSyncExternalStore`. A tick tells only that task's listeners. The list tells only when a task is added, removed or
moves. The summary tells at most 4 times a second.
