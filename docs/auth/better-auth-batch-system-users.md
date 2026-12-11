# BA-03 batch-job system identities

Implementation slice for [BA-03 #6977](https://github.com/boardsesh/boardsesh/issues/6977)
in [epic #6975](https://github.com/boardsesh/boardsesh/issues/6975). The code reached
main through [#7323](https://github.com/boardsesh/boardsesh/pull/7323); the earlier
drafts [#7302](https://github.com/boardsesh/boardsesh/pull/7302) and
[#7301](https://github.com/boardsesh/boardsesh/pull/7301) were closed. Both issues
remain open. This adopts two existing account writers; it does not activate the
production authority migration.

## Mounted callers and configuration

The recommendations job creates `system-recommendations` at
`recommendations@boardsesh.com`. The hold-features job creates
`system-hold-classifier` at `hold-classifier@boardsesh.com` only when
`!dryRun && shadow`. Both previously inserted their three user columns through
an initial, separate worker transaction. Later data batches already had the
durable job-attempt fence described in [background-workers.md](../backend/background-workers.md).

`CURRENT_STORE_BATCH_SYSTEM_USERS_MODE` independently selects `legacy` (unset,
empty or explicit legacy) or `backend-staging`. Legacy keeps the exact
three-column INSERT and initial separate transaction. Staging passes a captured
`systemUserAuthority` capability from actual `executeBackgroundJob` dispatch
through the family into the job body. It calls the backend before any data
transaction. Invalid configuration, protocol, network or authority response
never permits a direct INSERT fallback. HTTP performs no automatic retries.

The worker uses `CURRENT_STORE_BATCH_SYSTEM_USERS_ORIGIN` and a dedicated
`CURRENT_STORE_BATCH_SYSTEM_USERS_RPC_SECRET`. The trimmed secret must contain
at least 32 UTF-8 bytes and differ from the human auth RPC, NextAuth and cron
secrets. Remote destinations require HTTPS; HTTP is allowed only for explicitly
local development/test origins. No path, credentials, query or fragment is
accepted in the configured origin. Workers receive no backend database login or
auth-foundation grants.

The two direct scripts reject staging before creating their script database
client and instruct the caller to use the existing queue operator. This is an
**agent staging decision**, not a permanent removal of direct operator tools.
An unqueued script cannot manufacture a current queue attempt. Legacy CLI
behavior remains available under the legacy selector. Direct manual authority
would require its own explicit capability scope; it is not implicitly granted
by the worker's machine secret. The CLI staging guard also applies to script
dry-run invocations; queued classifier dry-run/no-shadow execution needs no
identity command.

## Private wire contract and authority

The independently versioned v1 path is:

```text
POST /api/internal/auth/current-store/batch-system-users/v1/ensure
```

The strict request contains version, operation, canonical correlation UUID,
issuance time and the actual run/attempt UUIDs. It accepts no user ID, email,
identity kind, family, worker role, projection or credential. Its issuance
window is 30 seconds with five seconds of future clock tolerance. The caller
and server use an eight-second command budget; SQL statements and lock waits
are bounded to five and four seconds respectively.

The backend authenticates the dedicated secret before reading the bounded
body or entering SQL. Origin-bearing browser requests are denied and cookies
confer no authority. Only exact JSON POST requests reach the command. Replies
contain correlation and an ensured/rejected result, never an identity or
credential. Known rejections have fixed codes; unexpected failures use one
fixed diagnostic category without raw causes, URLs, SQL, headers or bodies.
Responses carry private no-store, no-referrer and noindex headers.

The shared fetch-injected private transport preserves the existing 16 KiB
request and 64 KiB response limits, fatal UTF-8 decoder, redirect refusal,
deadline and fixed sanitized error. The existing web server-only adapter keeps
its original public API, configuration keys and defaults. It now delegates to
that shared implementation instead of maintaining a second copy. Human v2
DTOs and selectors are unchanged.

Inside one READ COMMITTED transaction, the backend applies SQL limits **before
the first ledger lock**, then acquires:

```text
run → active pg-boss attempt → enforced auth manifest → cutoff → reservation → user
```

The extracted transaction-level job helper is the same existing predicate,
callback and final deadline/lease recheck. Existing database-owning callers
delegate to it; the identity command does not open a nested pool transaction.
Under the run lock, the backend requires the batch role and queue and derives
the fixed identity from the persisted allowed family. It reuses the same pure
family payload validators as actual worker dispatch, including the classifier
write condition.

The command claims a hashed one-use nonce in the existing verification-record
table under `ba03-batch-system-user:v1:` and ensures the identity in that same
transaction. The entire machine namespace is reserved from legacy verification
orphan cleanup, including future versions. Exact replay is rejected. An
unsuccessful transaction consumes neither nonce nor identity. Request freshness
is rechecked after asynchronous waits, and the job deadline/lease is checked
again before commit.

## Identity and failure decisions

The pure catalog centralizes the existing IDs, email addresses and names with
their old exports preserved. One transaction-level identity core also serves
the earlier board-owner wrapper without changing that public signature.

Fresh creation requires an absent UID and reservation, no cutoff and no
other-address ownership/membership history. Reuse requires an existing fixed
UID, accepted normalized email, current owned reservation and sole matching
member. Mismatched or incomplete pairs, blocked/deleted history and any
password/provider/session/refresh artifact fail without repair or deletion.
Existing user/profile/cutoff fields stay unchanged. No profile, verification,
credential, session or security generation is created.

These conservative staging rules are agent decisions that preserve evidence
for explicit review. They do not decide permanent address-release or account
recovery policy. The user's password decision remains separate: authenticated
set/change retains the requesting device and original proven authentication
age while revoking others; forgotten reset revokes all sessions. This slice
neither changes nor proves that password policy.

The identity's initial transaction still commits separately from later job
data batches. If a later real batch is denied, the complete committed owner is
retained. If a successful reply body is lost, the caller cannot acknowledge it
or write locally; the committed identity and consumed nonce remain. A later
valid attempt with a fresh command validates the existing pair. Queue retry
and settlement remain governed by the existing run/pg-boss machinery.

Worker shutdown or client cancellation is **not evidence of remote rollback**.
The worker checks its local signal before and after the call, but a backend
transaction that still owns a valid durable lease may commit. No network call
runs while a worker data transaction holds the ledger lock.

## Deliberate limits and remaining writers

The worker currently has whole-table ledger INSERT/UPDATE and pg-boss DML.
Persisted family/token checks fence stale cooperating handlers; they are not
tamper-proof assignment provenance against a compromised worker. The narrow
machine secret and fixed catalog do not grant arbitrary human identity writes,
but stronger ledger/queue provenance and deployed IAM remain activation gates.
Software selectors and the enforced manifest do not replace a real old-writer
database fence. No production grants are changed by this implementation.

Location sync is a separate writer of the fixed zero-UID board owner, including
Aurora public locations/gym crawling, Kilter catalog locations and MoonBoard
locations, plus CLI/daemon callers. It currently ensures the user **inside each
25-gym data transaction**. Moving it before the batch would retain the owner
after a failed first batch; that rollback decision and all its callers require
separate adoption. Account-deletion board transfers only look up the existing
system owner; they do not create it. Demo/seed/operator permissions remain
writer-fencing work too. These are not hidden behind a claim that all
nonhuman writers are already centralized.

## BA-04 selected writer adoption

The mounted backend batch command selects the current identity authority inside its existing job-attempt fence. Caller-provided family, identity or writer selection is not accepted. Its existing nonce, lease, deadline, fixed-key and ownership checks remain in the caller transaction. Explicit legacy entry points retain their epoch checks and refuse an enforced Better Auth writer with mirroring off. Canonical creation and reverse mirroring commit with reservation and nonce state.

This remains staged code work. Production activation and full rehearsal gates remain open; [#7430](https://github.com/boardsesh/boardsesh/issues/7430) remains the only owner checklist.
