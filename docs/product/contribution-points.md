# Contribution points

Contribution points (#8409) reward what other climbers do with your work:
sends of your climbs, your beta and your ratings. This page covers the worker
that writes the ledger. The rules, the rebuild and the API are added by later
PRs in the #8409 stack.

## The worker

One backend job writes every `contribution_*` table. Nothing else writes them.

| | |
| --- | --- |
| Queue | `contribution-points`, `exclusive` policy: one job queued or running across every replica |
| Schedule | every minute (`* * * * *`, UTC), registered by each backend replica at startup, plus a nudge 2 s after a writer drops an outbox key (below) |
| Budget | a run stops starting pages after 25 minutes, under the queue's 30-minute expiry; one retry after 60 s |
| Page | one transaction: up to 1,000 `logbook_changes` rows below the feed horizon, up to 500 `contribution_dirty` keys, and apart from those the oldest two `canon:` and two `climb_state:` keys |
| Code | `packages/backend/src/services/contribution-points/` (`worker.ts`, `tail.ts`) |

Each page:

1. reads the tick changes after the cursor and refreshes `contribution_tick_facts`
   (native flashes and sends only);
2. reads the oldest outbox keys in `contribution_dirty`;
3. replans every group those changes and keys touch, and writes the difference
   to `contribution_points` and `contribution_totals`;
4. closes deleted accounts (below);
5. moves the cursor in `contribution_state` and deletes the keys it handled.

A `climb_state:` key (a hidden, drafted or unlisted climb) reads 10,000 facts
per page and writes the weeks they name back to the outbox. A `canon:` key (an
alias change) re-syncs 1,000 ticks per page. Each stores where it got to in its
own `reason` (`cursor:<tick uuid>`) and goes to the back of the outbox. If a
writer dirties the same climb while a page works it, the writer's write wins
and the walk starts again from the first fact.

A failed page rolls back whole. The next run reads the same page again, and a
replayed page writes nothing.

## Turning writes off and on

Set `CONTRIBUTION_POINTS_WRITES=off` on the backend service and redeploy. Every
run then stops before its first page and the cursor stays where it is. Remove
the variable, or set any other value, to resume. The worker picks up from the
first change it has not applied, so nothing is lost while the pause is shorter
than the change feed's 90-day retention. A longer pause asks for a full rebuild
(next section).

The switch stops writes only. Reads are gated separately by the
`contribution-points` server flag.

## The cursor and `rebuild_cursor`

`contribution_state` holds one row: the feed generation, the `(txid, seq)`
position in `logbook_changes`, and `rebuild_cursor`.

The cursor never skips a change it has not read. On the first run, after the
change feed's generation changes, or when the cursor falls behind the feed's
90-day prune, the worker cannot tell which ticks changed. It then:

- moves the cursor to the feed horizon;
- sets `rebuild_cursor = 'requested'`, replacing any rebuild position already
  there, because the missed changes may sit behind it.

While `rebuild_cursor` is set, runs keep the facts and the cursor current
and close deleted accounts, but write no ledger rows. Rows planned from
partial facts would later be taken back, and those rows show in history. Runs
read and clear only `account:` keys in this mode. Every other outbox key waits
for the first run after the rebuild, so a privacy, hide, draft or beta change
to a group the rebuild has already passed is still replanned. Tick changes
are not kept that way: the rebuild must end with a diff taken after its last
read of the facts.

Until the rebuild job ships (#8409 PR 5), `'requested'` stays set and the
ledger stays empty. That is expected during the shadow period: the worker logs
"Cursor restarted at the feed horizon; a full rebuild is requested" once, when
it sets the value. The rebuild job replaces `'requested'` with its own position
and clears the column once the facts are backfilled and every group replanned.

## Outbox keys

Writers other than tick saves drop a key in `contribution_dirty` in their own
transaction, so the key commits or rolls back with the change. The worker
deletes a key only where its `seq` is still the value it read, so a write that
lands during a replan keeps its key for the next run. It locks the keys in key
order and skips any a writer holds, so a page never waits on a writer and
can't deadlock with one that writes several keys.

After writing a key, the writer asks pg-boss for a run 2 s later
(`nudgeContributionPoints` in `enqueue.ts`), so points land in seconds rather
than at the next minute. The queue's `exclusive` policy turns extra nudges
into no-ops. Without a running job queue (tests, scripts) the cron covers it.

There are two kinds of key. Group keys name what a planner reads directly.
Source keys name what a writer changed, and the worker expands them into
groups against the facts as they stand when the page reads them
(`source-keys.ts`):

| Key | Written by | The worker replans |
| --- | --- | --- |
| `tick:<uuid>` | `setContentPrivacy` on a tick that already existed (`updateTick`, `setContentAudience`). A tick created in the same transaction writes none: the tail replans it | the tick's fact as a tick change with the same before and after (facts carry no audience), so every bucket it earns or blocks in; and the beta rows on the climb of any beta attached to it, attempts included |
| `climb-state:<board>:<climb>` | an approved or reverted hide proposal (`social/proposals/effects.ts`); `updateClimb` when a climb goes back to drafts or is republished | nothing directly: it becomes the `climb_state:` key of the canonical climb, which later pages walk |
| `beta:<board>:<climb>` | a climber's beta insert (`insertUserBetaLink`, from `saveTick` and `attachBetaLink`); `setContentPrivacy` on a beta row; `deleteTick` detaching beta; the climb cleanup deleting beta rows; an admin taking a video off (`resolveBetaLinkReports` with `TAKE_OFF`, under the video's report lock) for every climb it writes a `beta_link_removals` row for and, unless the reason is `NOT_THE_CLIMB`, every climb holding the video identity, which also covers the logs it lets go of; thumbnail and username enrichment when it changes whether an Instagram video is verified (`persistEnrichedBetaLink`); account deletion, for beta the account posted or holds on its sends; the Aurora shared sync for every climb a batch inserts or changes, listing toggles included; the direct-Aurora board re-import (`clearAuroraBoardData`) for every climb whose unattributed rows it clears; `db:dedupe-beta-links --apply` for every climb it touches | the beta rows of every poster on any member of the canonical climb (`poster_climb`) |
| `grade:<board>:<climb>:<angle>` | the grade trigger on `board_climb_grades` and MoonBoard `board_climb_stats.benchmark_difficulty` (below) | the week of every first send at that climb-angle |
| `canon:<board>:<climb>` | the alias trigger on `board_climb_aliases` (below) | re-syncs the facts and blockers stored on the climb and every tick on its members, in pages; the first page also replans the beta on the climb's members (`poster_climb`), which no tick change names |
| `account:<user>` | `deleteAccount` (below) | closes the account |

A source key names the climb the writer touched, which may be an alias; the
worker resolves it to its canonical climb before it names any group.

The Aurora shared sync runs as the restricted `routine-provider` login, which
holds column grants on `contribution_dirty` for exactly that upsert
(`packages/db/src/provider-sync-grants.ts`). It writes a key for every changed
climb, even one holding Aurora rows only: a climber's video may sit on another
alias of the climb, which that login cannot see. No other worker role can
touch the ledger, and the web login is fenced off it.

- A key no planner in this version reads stays in the outbox with a warning
  ("Left outbox keys for a later page or version"). During a rolling deploy
  an older replica may run the job. A replica from before source keys leaves
  `tick:`, `climb-state:` and `beta:` keys in place with that warning; the
  newer one replans them.
- `referral:<user>` keys wait unread for the referral planner (#8934).

### Catalogue triggers

The migration `*_contribution_points_triggers.sql` adds them.

Two writes the planners read never reach `logbook_changes`, so deferred
`SECURITY DEFINER` triggers write their keys at commit, with the grant model of
0298 (pinned `search_path`, schema-qualified tables, bodies pinned by sha256 in
`packages/db/src/auth-web-reviewed-triggers.ts`):

- **Grades.** `log_contribution_grade_change` runs on `board_climb_grades`
  (`local_grade`, `confidence`) and on MoonBoard `board_climb_stats`
  (`benchmark_difficulty`). It computes the strength bonus and its source
  before and after, the way `strengthGradeFor` does (a NaN benchmark is no
  grade, a tie rounds half to even), and writes `grade:` only when either
  moved. It does not ask whether the climb-angle has a send: a worker page
  writes a first send's fact and reads its grade in one transaction, and a
  grade committing in between could not see that fact, so the bonus would
  stay priced at the old grade. A key with no send behind it replans nothing.
  The stats triggers filter in their `WHEN` clause, so the stats recompute
  every tick save runs queues nothing.
- **Aliases.** `log_contribution_alias_change` runs on `board_climb_aliases`
  rows that are not self-aliases. For the old and the new row it writes
  `canon:` for the alias climb and for the climb its `canonical_uuid` resolves
  to at commit (the same walk as `canonical-climb.ts`). 0298 re-logs only the
  ticks on the alias row's own climb; the `canon:` keys reach the ticks further
  up the chain.

### Writers without a hook

- The direct-Aurora board re-import (`clearAuroraBoardData`) deletes and
  re-inserts the board's `board_difficulty_grades`, which map a difficulty to
  the V grade behind every strength bonus. No trigger covers that table. The
  dump carries the same names each time; a re-import that renames one needs a
  rebuild before the ledger matches it.
- The board merge tool moves `board_beta_links.board_id` to the surviving
  board. No planner reads that column (a beta row's board comes from its
  tick), so it needs no key.
- A viewer's own report (`beta_link_reports`) hides the link only from that
  viewer and needs no key. An admin's answer that takes the link off does
  write one (the `beta:` row above).
- A `beta_link_removals` row added by hand, outside the admin tool, writes no
  key. The beta reader applies `linkNotTakenOff`, so a taken-off link neither
  earns nor counts ahead of a later video for first, but only once its climb
  is replanned. Run a full rebuild after one, or call `enqueueBetaReplan` in
  the same transaction: for `NOT_THE_CLIMB` that one climb, for any other
  reason every climb holding the video identity.

## Admin vetoes

`revokeContribution` (`revoke.ts`) writes a `contribution_overrides` row keyed
by the earner, the kind and the row's `source_id`, and drops the keys that
replan the vetoed row in the same transaction. The planners treat an override
as "never earns", so the worker revokes the row as `corrected` and a rebuild
keeps it revoked. The keys are the package's `vetoReplanKeys`: only the
earner's buckets that held the vetoed candidate, since a veto frees a cap slot
and nothing else.

## Account deletion

`deleteAccount` deletes the account's `logbook_changes` rows in its own
transaction, so the worker never sees the cascaded tick deletes. Instead,
`withdrawDeletedAccountContent` writes an `account:<user>` key. For each such
key whose account is gone, the worker:

1. deletes every fact of that account and replans the climber weeks, setters,
   climb-angles, raters and posters those facts fed;
2. revokes any row the account still causes as actor (`send_removed`);
3. anonymises every row the account caused, live or revoked:
   `actor_id = NULL`, `tick_uuid = NULL`, `source_id = 'closed:' || id`.

The earner keeps a "Send removed" row that names nobody. The deleted
account's own rows and totals cascade with `user_id`. A key naming an account
that still exists is dropped without touching anything.

Other deletion paths that leave the change rows in place reach the same three
steps: when a page removes facts whose account is gone, the worker closes that
account too.
