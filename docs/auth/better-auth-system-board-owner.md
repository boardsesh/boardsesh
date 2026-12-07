# BA-03 shared-board system identity

Implementation slice for [BA-03 #6977](https://github.com/boardsesh/boardsesh/issues/6977)
in [epic #6975](https://github.com/boardsesh/boardsesh/issues/6975). The epic and
BA-03 remain incomplete. The code reached main through
[#7323](https://github.com/boardsesh/boardsesh/pull/7323), with the
[web OAuth identity delegation](better-auth-web-oauth-identity.md); the earlier
drafts [#7301](https://github.com/boardsesh/boardsesh/pull/7301) and
[#7300](https://github.com/boardsesh/boardsesh/pull/7300) were closed. This slice
adds no schema change or migration.

## Mounted writer and selector

The existing `resolveBoardForConfig` GraphQL resolver creates a hidden shared
feed for a recognized board configuration. Its owner is the existing fixed
`00000000-0000-0000-0000-000000000000` user at `system@boardsesh.com`.
Previously its helper inserted that user directly with conflict-ignore behavior.

`CURRENT_STORE_SYSTEM_BOARD_OWNER_MODE` independently selects `legacy` (the
default, including an unset or empty variable) or `reserved-staging`. The latter
calls `ensureReservedSystemBoardOwner(database, authority)`. It takes no caller
UID, email, provider assertion, password or session. Its fixed constants live in
the pure database constants entry; existing board-owner and serial-dedupe ID
exports retain exactly their old values.

Staging requires the existing projection ID, writer epoch and supported email
normalizer. Invalid mode/configuration, unsafe SQL logging, missing/stale
authority and SQL failure return the fixed GraphQL `SERVICE_UNAVAILABLE` error.
There is one fixed diagnostic category, without raw errors or identity material.
Enabled failures never invoke the old insert.

Existing-feed lookup still runs first, including anonymous reads. Anonymous
create-on-miss denial and catalog validation precede any identity command.
Board insertion, field defaults, slug race handling and membership publication
keep their existing order and contracts. Only the fixed owner is adopted here.

## Ownership state table

The command captures trusted authority before its first asynchronous boundary.
One READ COMMITTED transaction applies the existing five-second statement and
four-second lock timeouts, then locks the enforced manifest, fixed subject
cutoff, reservations and existing user. Authentication-artifact and membership
queries are read-only. It uses the primary database and Drizzle.

| Observed state | Result |
| --- | --- |
| Fixed UID and target reservation both absent; no cutoff or historical ownership/membership | Create user, reservation and sole membership together |
| Existing fixed UID; accepted normalized email; current owned reservation and sole matching member | Reuse without changing any stored field |
| User without reservation, or reservation without user | Reject; no repair or resurrection |
| Foreign, blocked, stale-basis or malformed reservation/membership | Reject; preserve evidence |
| Deleted subject cutoff | Reject even if a user row exists |
| Any retained cutoff while the user is absent | Reject historical identity recreation |
| Fixed UID owns or historically belongs to another normalized key | Reject; no address reassignment |
| Any password, provider account, session or mobile refresh row for the fixed UID | Reject; retain unexpected authentication history |

New creation writes only the user, reservation and membership. It does not add a
profile, verified address, password, provider link, session, refresh token,
cutoff or security event. Existing names, raw email representation, images,
verification/creation/update timestamps, profiles and a nondeleted cutoff stay
unchanged. Trim/case-equivalent existing email spelling is accepted only with
the complete matching ownership pair.

The new user insert is plain, with no conflict-ignore or compensation. A late
competing UID insert or SQL denial aborts the transaction and reservation.
After a completed commit whose caller loses its acknowledgement, another ensure
validates the same complete identity without rewriting it. Later board or
membership-publication failure retains the already committed identity, as the
previous separate owner transaction did.

## Decisions and limits

These are agent implementation decisions for conservative staging, not new
permanent account policy: incomplete pairs and any retained authentication or
other-address history require explicit review instead of automatic repair.
Expired/revoked session rows also count as unexpected history. Profiles and
content alone are allowed and preserved. No data merge, deletion, reassignment,
production preparation, activation, migration or grant change is performed.

This is a backend authority role, not the restricted database-job writer. The
Drizzle insert uses the ordinary users-table INSERT permissions; it does not
promise a three-column INSERT grant. Row locks require UPDATE privileges on the
locked tables. Credential, provider, session, refresh and membership evidence
queries do not require UPDATE privileges.

The software selector and enforced manifest are **not a deployed database role
fence**. The exact raw-email sanity check can detect an exact row omitted from
the projection; it cannot exclude an unfenced case-variant writer after
projection. Current projection/collision provenance, all-writer fencing,
nonhuman authentication denial and real deployed grants remain activation
gates. Email ownership alone does not establish that nobody can sign in as a
system UID. This helper issues no credential or authentication proof.

Recommendation/classifier jobs remain separate work. Their existing attempt
fence locks the job ledger during data transactions; adding a remote ensure
inside that transaction could bypass or deadlock the attempt contract. Their
eventual fixed machine protocol needs its own authorization and attempt fence.

The user's password decision remains unchanged: authenticated set/change retains
the requesting device and its original proven authentication age while revoking
others; forgotten-password reset revokes every session. This slice does not
adopt that policy or prove validator enforcement.

## BA-04 selected writer adoption

The mounted staged command now captures the manifest writer and epoch for each command, then creates a missing fixed principal through that transaction-bound authority. Explicit legacy entry points reject an enforced Better Auth writer even with mirroring off. Existing user fields and complete reservation ownership remain unchanged, and canonical accounts or sessions count as forbidden authentication history. Reverse mirroring belongs to the same transaction; it is required for a Better Auth writer independently of the forward-mirror selector.

This remains staged code work. Production activation and full rehearsal gates remain open; [#7430](https://github.com/boardsesh/boardsesh/issues/7430) remains the only owner checklist.
