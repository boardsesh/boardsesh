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
| Schedule | every minute (`* * * * *`, UTC), registered by each backend replica at startup |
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

While `rebuild_cursor` is set, runs keep the facts and the cursor current,
clear the outbox and close deleted accounts, but write no ledger rows. Rows
planned from partial facts would later be taken back, and those rows show in
history.

Until the rebuild job ships (#8409 PR 5), `'requested'` stays set and the
ledger stays empty. That is expected during the shadow period: the worker logs
"Cursor restarted at the feed horizon; a full rebuild is requested" once, when
it sets the value. The rebuild job replaces `'requested'` with its own position
and clears the column once the facts are backfilled and every group replanned.

## Outbox keys

Other writers drop a group key in `contribution_dirty` in their own
transaction. The worker deletes a key only where its `seq` is still the value
it read, so a write that lands during a replan keeps its key for the next run.

- A key no planner in this version reads stays in the outbox with a warning
  ("Left outbox keys no planner here reads"). During a rolling deploy an older
  replica may run the job; the newer one replans those keys.
- `referral:<user>` keys wait unread for the referral planner (#8934).
- `account:<user>` is written by `deleteAccount` (below).

## Account deletion

`deleteAccount` deletes the account's `logbook_changes` rows in its own
transaction, so the worker never sees the cascaded tick deletes. Instead,
`withdrawDeletedAccountContent` writes an `account:<user>` key. For each such
key whose account is gone, the worker:

1. deletes every fact of that account and replans the climbs, senders,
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
