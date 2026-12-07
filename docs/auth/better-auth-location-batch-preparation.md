# BA-03 location batch preparation

Preparation for [BA-03 #6977](https://github.com/boardsesh/boardsesh/issues/6977)
in [epic #6975](https://github.com/boardsesh/boardsesh/issues/6975), following
[batch system identities](better-auth-batch-system-users.md). The code reached
main through [#7323](https://github.com/boardsesh/boardsesh/pull/7323); the earlier
draft [#7303](https://github.com/boardsesh/boardsesh/pull/7303) was closed.
No location writer is delegated to a new authority by this slice. Both issues
remain open; production authority, grants and schema remain unchanged.

## Preserved boundaries

Public location sync currently ensures the fixed zero-UID owner before applying
gym, alias and board changes. Worker callers supply a transaction for each
batch of 25 complete gyms. Direct CLI and daemon callers can supply a plain
pool; their existing sequence can commit partially. Adding an outer transaction
to those direct calls would change behavior, so this preparation does not do it.

The pure batch planner preserves first-seen gym order, order within each gym,
duplicates and invalid-coordinate groups. It does not deduplicate or split a
gym. The legacy upsert still ensures its owner at the same point and shares one
internal data-write implementation with the new transaction-taking entry point.
That new entry point requires an existing owner and a caller-owned transaction;
it neither creates a user nor decides the outer commit.

A nonempty all-invalid batch still ensures the owner and reports the existing
skips. Empty batched input runs no transaction and creates no owner. A direct
legacy upsert with empty input still reaches its existing owner ensure. Existing
signal handling remains between batches.

## Cooperative SQL checkpoints

An optional synchronous assertion runs around SQL operations, including nested
gym resolution and its transaction/savepoint. Callers can use it to stop issuing
later statements after a deadline or cancellation. Existing callers do not
supply it, so their SQL and commit boundaries remain unchanged. The callback
must not perform network or other I/O.

These checks do not cancel a running statement, impose a database timeout or
make a plain-pool call atomic. The owner of an outer transaction must combine
appropriate SQL limits with its final validation before commit. Batched callers
check inside the supplied callback before it returns; a new assertion after an
outer committed batch would falsely suggest that commit had rolled back.
Cancellation or a lost HTTP acknowledgement never proves remote rollback.

## Why compound location authority remains separate

An early owner-only RPC would commit the owner even if the first 25-gym batch
fails. Preserving current rollback requires a compound owner/reservation/data
transaction. Independent source review found that the obvious composition can
introduce a lock-order cycle: the identity core holds the fixed owner's user
row FOR UPDATE before writing locations, while existing account deletion locks
content first and later transfers ownership through a foreign key that needs
KEY SHARE on that user. This is a source-level concurrency finding; it is not
presented as a completed real-database race proof.

Weakening the identity lock would weaken exclusion of concurrent authentication
artifacts. Taking KEY SHARE early in two helpers would also be insufficient:
account deletion already holds other content locks before its board helper;
admin gym reassignment can target the zero UID after locking a gym; shared-feed
creation releases its separate ensure transaction before the board INSERT; and
plain-pool CLI/daemon calls would release an early lock before later writes.
Generic merge paths that copy historical zero-UID foreign keys add a data-history
gate. All affected writers and caller lock boundaries need an adversarial proof
before a compound command is mounted. Compensating deletion, network calls
inside worker transactions and automatic retry are not substitutes.

## Future admission and timing decisions

The current MoonBoard catalog emits 14 configurations per marker, so 25 distinct
markers normally produce 350 board records. The existing worker comment that
mentions 225 is historical and cannot establish a bound. Duplicate markers with
the same gym key remain in the same group, so there is no source-guaranteed
records-per-batch ceiling. Text fields are not bounded by the current database
schema. A future wire format must project explicit fields: the builder also
spreads a layoutName property beyond its narrower declared record type.

Any finite staging byte or record cap must reject a complete oversized batch
before writes, without truncation, deduplication or splitting a gym. Nonfinite
coordinates need an explicit wire representation while retaining the original
source keys and record-level skip behavior. Configuration tuples should use one
shared catalog. No body limit, transport budget or new selector is introduced
here; the earlier 16 KiB request limit and eight-second auth budget have not
been shown adequate for a compound location batch.

A future timing proof must measure actual PostGIS work, every SQL await, global
auth-manifest hold time and concurrent authentication success/rejection. A final
deadline check alone does not bound hundreds of statements. Provider requests
must remain outside transactions. Missing-credential no-ops, CLI queued-path
guards, actual run/queue fencing, first/second-batch rollback, aliases and owner
curation, frozen rows, committed reply loss and all writer lock orders remain
separate adoption requirements.

## Selected-authority continuation

The backend-owned compound writer is implemented separately in
[the selected-authority location adoption](better-auth-location-writer-adoption.md).
Its new mounted PostGIS/job-fence evidence does not close the mixed-fleet,
production-grant or activation gates recorded here.
