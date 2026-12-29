# Long-running tasks on the phone

Posting videos, downloading a board, importing a logbook, exporting a clip: each takes a while and each has its own
engine. This is the one place that knows about all of them, so one screen can list them and one policy can keep them
going. The model is `@boardsesh/long-tasks` ([README](../../packages/shared/long-tasks/README.md)): states, progress,
the system card, when to notify. The app's half is `packages/mobile/src/lib/long-tasks/`.

No engine is connected and no screen reads it yet. Both come behind the `long-tasks` flag.

## What a task record is

A `TaskRecord` is one task as every surface shows it: its kind, whose it is, a title, how far it is, its state,
whether it goes on with the app closed, and the screen a tap opens. Words are i18n keys with params, never a rendered
string, because a record outlives a change of language. The params end up on the phone's storage, so put in what the
row shows and nothing else: no tokens, no email, no URL.

`owner` is the account the task belongs to. Null means it belongs to nobody, such as writing software to an LED
controller. Anyone holding the phone may see such a row, and it outlives a sign-out. So only the kinds in
`OWNERLESS_KINDS` (`ownerless-kinds.ts`) may have it: `wled-install`. The registry refuses a null owner on any other
kind, with a warning in a dev build. Don't use null for "I don't know who yet". A board download is not on the list,
because the sync only starts for a signed-in account.

## The engines are the source of truth

The registry decides nothing. An adapter reads its engine and tells the registry what it says, at every start and
every tick. An action calls the engine's own function, and the row changes when the engine says so.

Keep the registry out of the engine. An engine works the same with nobody listening.

## What is saved, and why so little

Only tasks that **failed** or were **stopped** are saved, so "Needs a look" is still there after a restart. No engine
holds on to those. Anything running, waiting or paused is in an engine's own storage already, and a second copy would
sooner or later say something else.

- `task-storage.ts` keeps one list per owner in the MMKV instance `boardsesh-long-tasks-v1`: `account:<user id>`, and
  `device` for nobody's.
- It is written when a task becomes failed or stopped, when what such a row says changes (another reason, another
  title), and when it leaves that state or is removed. Never on a tick.
- Nothing is written in a launch with the flag off. Reading, and forgetting an account, always work.
- At most 50 rows per owner, the newest ones, for 7 days.
- A list of another version, a kind this version doesn't know and a row it can't read are dropped. The other rows stay.
- A row that comes back has one action, `clear`. An adapter that can do more says so with `adopt`.
- **Offer "Try again" when `useTaskActions(id).retry` is there, never from the record.** A failed row that comes back
  still says `isRetryable: true`, because the failure was that kind, but until its adapter adopts it nothing would
  happen on a press.

## Whose rows may show

A signed-in climber never sees another account's row. Three things hold that up:

1. `LongTasksRuntime` calls `setOwner` with the signed-in account, read from the token (`readTaskOwner`) and read again
   when the credentials change. Never from `useStoredUserId`: its cached answer can still be the account before
   (#6824), and that would bring back their rows and delete this climber's. `setOwner` drops every other
   account's rows, from memory and from the phone, and brings this one's back.
2. `upsert` refuses a record of any other account. An engine can be a step behind a sign-out.
3. `clearAccountScopedCaches` calls `forgetAccounts`. It runs at every account boundary: a manual or forced sign-out
   (`runSignedOutCleanup` in `auth-provider.tsx`), an expired session, a change of account and a start with nobody
   signed in. It works with the flag off too, so an earlier launch leaves nothing behind.

Nobody's rows stay through all of this. The rules every local read follows are in
[offline reads](../data/offline-reads.md#the-auth-scoping-contract).

## The flag

`isLongTasksOn()` is the only way to ask. It reads the kept value at the first question and gives that answer until
the app starts again, because a run must not change sides half way. `LongTasksRuntime` keeps PostHog's answer for the
next launch.

As a kill switch it is slow. Turned off in PostHog, a phone hears it in its next launch and goes by it in the one after
that, so off takes two launches, and a phone that is offline goes on with what it has. The kept answer is per phone, not
per account: after a sign-out the next climber starts with the last one's answer until a launch of their own has heard
PostHog. See [feature flags](../operations/feature-flags.md#mobile-flags).

## Reading it in a component

| Hook                 | Draws again when                                             |
| -------------------- | ------------------------------------------------------------ |
| `useTaskIds()`       | a task is added, removed or moves                            |
| `useTask(id)`        | that task changes in a way a climber can see                 |
| `useTaskSummary()`   | the summary changes, at most 4 times a second                |
| `useTaskActions(id)` | that task gets an action it didn't have, or loses one        |

A list reads the ids, and each memoized row reads its own task. Don't read tasks in the list: every tick would draw all
of it. The functions from `useTaskActions` stay the same and call the engine's newest ones when pressed.

## Writing an adapter

Say there is an engine that packs a file. It has one job per id, tells its listeners when something changes, and keeps
running jobs in its own storage. It forgets the ones that failed.

```ts
import type { TaskRecord } from '@boardsesh/long-tasks';
import { isLongTasksOn } from './long-tasks-flag';
import { longTasks } from './registry';
import { packing, type PackJob } from '../packing/engine';

const taskId = (job: PackJob) => `data-export:${job.id}`;

function recordOf(job: PackJob): TaskRecord {
  const isFailed = job.error !== null;
  return {
    id: taskId(job),
    kind: 'data-export',
    owner: job.owner,
    title: { namespace: 'common', key: 'longTasks.packing', params: { name: job.name } },
    progress: { type: 'units', done: job.rowsDone, total: job.rows, unit: 'rows' },
    state: isFailed
      ? { is: 'failed', reason: { namespace: 'common', key: 'longTasks.packingFailed' }, isRetryable: true }
      : { is: 'running' },
    tier: { is: 'needs-app-open' },
    origin: 'user',
    canStop: !isFailed,
    canPause: false,
    confirmStop: false,
    home: { path: '/settings/export' },
    notifyOnDone: 'when-away',
    createdAt: job.createdAt,
    startedAt: job.createdAt,
    updatedAt: job.tickedAt,
    ...(isFailed ? { endedAt: job.tickedAt } : {}),
  };
}

const tell = (job: PackJob) => {
  const id = taskId(job);
  const retry = () => packing.start(job.id);
  const actions = job.error
    ? { retry, clear: () => longTasks.remove(id) }
    : { stop: () => packing.stop(job.id) };
  longTasks.upsert(recordOf(job), actions);
};

export function connectPacking(): () => void {
  if (!isLongTasksOn()) {
    return () => {};
  }
  const tellAll = () => {
    packing.jobs().forEach(tell);
    // Failed in an earlier run: the engine forgot the job, but it can start it again from its id.
    longTasks
      .ids()
      .filter((id) => id.startsWith('data-export:') && longTasks.get(id)?.state.is === 'failed')
      .forEach((id) => longTasks.adopt(id, { retry: () => packing.start(id.slice('data-export:'.length)) }));
  };
  tellAll();
  const leaveJobs = packing.subscribe(tell);
  const leaveOwner = longTasks.subscribeOwner(tellAll);
  return () => {
    leaveJobs();
    leaveOwner();
  };
}
```

What to get right:

- **The id is the same after a restart**, and starts with the kind. That is how a job finds the row it left behind.
- **Tell everything again when the owner changes** (`subscribeOwner`). What came before the account was known was
  refused.
- **Drop the ghosts when the engine keeps its own tasks**, failed ones included. A row can come back that the engine has
  since finished or deleted. Once the engine has loaded, and again in `subscribeOwner`, tell the registry which ids the
  engine still has: `longTasks.dropUnclaimed('video-post', engine.posts().map(({ id }) => taskId(id)))`. That drops the
  rows of that kind from an earlier run that are not on the list and were not upserted or adopted since. Not before the
  engine has loaded: an empty list drops them all. An engine that forgets its failed tasks, like the one above, doesn't
  call it.
- **Every upsert brings the actions that fit the state.** Without any, the old ones stay. They replace what was there,
  so a failed task needs its own `clear`; `adopt` adds to what is there.
- **Set `updatedAt` to the time of the tick.** The system card tells a slow task from a stuck one by it.
- **Check a change with `applyTransition` when the engine can't be sure of its order.** The registry doesn't check.
- **Remove a done task** when its engine forgets it. Done rows aren't saved.
