# Backend credential connection

This source slice supports BA-03/BA-04 in [epic #6975](https://github.com/boardsesh/boardsesh/issues/6975).
Operator decisions, private credentials and rollout actions remain in [#7430](https://github.com/boardsesh/boardsesh/issues/7430).

## Private web commands

The default database for the three private web command handlers is now a separately
authenticated `boardsesh_identity_writer` connection. Password/registration/recovery/
verification commands, provider commands and signout keep their existing public
adapters, private service authentication, validation, rate limits and reply shapes.
The handler obtains its database only after those checks pass. Each core operation
continues to own its existing complete transaction; this change does not split a
credential write from its reservation, profile, cutoff or revocation work.

Default legacy modes still refuse the historical staged private transports before
opening the credential connection. The separate registration-family paths below
are explicitly available before enforcement. Missing, invalid or unqualified credential configuration
returns the existing sanitized unavailable reply. It never falls back to the
generic content connection. Existing explicit database injection remains an
in-process integration-test seam, not an HTTP parameter.

`AUTH_IDENTITY_DATABASE_URL` must name the same logical host, port and database as
`DATABASE_URL`, with a distinct login and password. The writer login is fixed to
`boardsesh_identity_writer`. Both URLs reject query parameters that could override
their targets; only `sslmode` is accepted. Non-loopback writer connections require
`sslmode=verify-full`, using the process's existing trusted CA configuration.
The catalog qualifier checks the actual authenticated/session principal and
database in addition to the URL. A transient read-only probe compares the
content and writer connections' primary server, database OID, postmaster start
and version before the pool is published. This qualifies the observed startup
targets; future routing changes require requalification. It does not use
`SET ROLE` or a caller-set GUC.

The pool is lazy, shared by these handlers within one backend process, and capped
at two connections. Connection setup has a two-second deadline; statement and
idle-transaction defaults are ten seconds. Existing command-specific tighter
transaction limits still apply. SQL logging is disabled on this Drizzle handle,
including when content-pool diagnostics are enabled. Failed qualification closes
the owned pool and permits a later retry. Changing its target while a cached
initialization/connection exists refuses rather than reusing a different target.
Process shutdown drains requests before closing the pool; one owner's close
failure does not skip the other owners, and admission closes last.

## Registration before authority enforcement

The new `/api/internal/auth/current-store/registration/v1/` family requires the
explicit `private-registration-v1` profile. It retains the private-web grants,
adds no direct partner revoker capability and qualifies the current trigger
closure and a pinned current users shape. Historical profiles remain
unchanged. It is not an alias that permits any later schema shape, and it does
not grant native refresh insertion. The native facade keeps its existing backend
transaction and shares the credential insertion seam.

These private commands require the RPC secret and qualified credential pool,
but need no enforced projection to admit an absent/prepared writer context.
Enforced/canonical contexts return unavailable through these paths; the existing
explicitly staged commands retain their stronger qualification. Backend,
consumer and issuance deployment prerequisites are recorded in
[registration-family adoption](better-auth-registration-family.md).

## Remaining capability work

The static `private-web-v1` catalog contract is deliberately limited to these three
handlers. It is not evidence that old runtime/worker identities have lost writes.
Native issuance/refresh/cleanup, account deletion, machine batches/location sync,
partner authority and maintenance commands need their own reviewed complete
transaction adoption. Their required content and revocation closure must be
included explicitly before stripping generic-role grants.

Migration and queue grant reconciliation must preserve the final role fence.
Prepared/queued old statements, memberships, column/default grants and indirect
write paths still need the assembled cutover proof. The extra two connections per
backend process, plus one transient content connection during qualification,
belong in the rollout connection budget. No role is created or
granted by this connection factory, no production URL is provisioned, and no
existing activation gate is removed. Retiring old processes holding accepted
signing keys remains a separate issuer gate.

## Private browser commands

#7596 deleted the private browser-binding service: the backend handler under
`/api/internal/auth/browser-binding/v1/`, its route, the www command client that
called it and the owned HTTP proof that drove it. That path now gets the
backend's ordinary 404. Nothing called the service in production: its only
caller was the www binding client, which no live www code imported. See
[better-auth-browser-session.md](better-auth-browser-session.md).

B5 rebuilt provider sign-in, provider security and first password on the new
browser session, and B5d deleted what was left: the backend binding core
(`auth/authority/browser-binding.ts`), the
`@boardsesh/auth-protocol/browser-binding-v1` contract,
`CURRENT_STORE_BROWSER_BINDING_MODE` and `browser-credential-writer.proof.ts`.
No code reads the binding tables any more. The tables, their grants and the
`private-browser-v1` database profile below stay (no migration).

`AUTH_IDENTITY_DATABASE_CONTRACT` defaults to the unchanged `private-web-v1`
profile. `private-browser-v1` adds the reviewed browser-binding/intent table
closure; since B5d no code reads those tables, but the grants stay with the
tables until a migration drops both. A pool qualified for that profile can also
serve the existing web commands. Unknown profiles, a mismatched qualification
receipt or contract changes while the pool is cached refuse without a
content-pool fallback. The connection budget remains two retained writer
connections and one transient content-target probe per backend process.

The explicit `private-native-handoff-v1` profile extends the reviewed
first-password profile with native refresh-token insertion. Earlier profiles
continue to reject that extra permission. The browser-to-native handoff that
used it was removed by #7596; no backend command requests the profile now. It
stays selectable, and first-password scrubbing still accepts it. B5 rebuilt
the provider flows; retiring this retained profile requires a separate reviewed
capability change.

The explicit `private-browser-renewal-v1` profile extends the native-handoff
profile with `SELECT` and `INSERT` on `auth_browser_renewals` and column
updates on its four completion fields (`candidate_hash`, `result_version`,
`completed_at`, `acknowledge_until`). It has no relation-wide update or delete
grant on that table. No backend command has needed these extra grants since
#7596 deleted browser renewal custody. Operators can still select the profile,
and CI still runs the compatible HTTP handler proofs serially under that LOGIN
(`test:browser-renewal-credential-writer`). B5 removed the service, not this
retained capability profile; retiring it requires a separate reviewed change.

Shared transport defaults remain 16 KiB request / 64 KiB reply. Trusted facade
budgets retain the already merged 1 MiB ceiling, including location sync's
512 KiB request / 1 MiB reply. HTTP fields cannot choose these budgets.

## Verification

### Provider profile and versioned fixtures

`private-provider-v1` is an explicit reviewed superset of the web and browser
profiles on the same authenticated LOGIN. It adds SELECT/INSERT/UPDATE on the two
0313 provider intent/reauthentication tables, without maintenance DELETE. Direct
partner revocation permits only the pinned strict SECURITY INVOKER
`public.partner_revoke_user(text)`, with no PUBLIC or grantable EXECUTE. Its
column grants read only predicate/join/revocation fields, update the four existing
connection revocation fields, and delete the eight existing credential/code
relations. They do not permit token reads, issuance, extension, ownership changes
or connection deletion. Every other application routine remains unavailable.

The 0313 security-event CHECK contains nine explicit kinds. The unchanged web and
browser catalog receipts reject that shape even after excess provider grants
are removed. Applying 0313, provisioning the reviewed provider grants and choosing
the explicit backend profile therefore require a coordinated rollout. A profile
name is not an attestation, and no production role, URL or activation flag is
changed by the qualifier or fixture tools.

The required credential CI job keeps two databases and serial tasks. Historical
web/browser proofs use exactly the published 313-entry journal through 0312;
both the normalized journal and every SQL byte are pinned by fixed SHA256
provenance. Only the fixed `--historical-private-browser-v1` bootstrap option can
materialize that prefix. It is never called current-canonical. Provider proofs
use the full current canonical journal, including 0313, and rerun the actual
private web HTTP commands through `private-provider-v1` alongside the
provider command proofs. Both JUnit artifacts are required. There is no generic
migration cutoff, schema CHECK rewrite or permissive old-profile fallback.

### users after 0369

`0369_account_email_uniqueness` changes `users`, a relation every profile pins: it
adds the unique index `users_email_lower_key` on `lower(email)` and the validated
CHECK `users_email_normalized` (the stored email equals its trimmed, lowercased
form). The current profiles (`private-registration-v1`, `private-provider-v1` and its supersets)
run against the full current journal, so they now take the `users` shape from its
own reviewed receipt, `packages/db/src/credential-writer-users-0369.ts`. That is
the same move 0313 made for the security-event CHECK. The historical web and
browser profiles keep the original `users` shape, because their database stops at
0312. No profile accepts both shapes. The proofs refuse the 0312 shape on the
canonical database, the 0369 shape on the historical one, and three near misses:
a non-unique index under the same name, another CHECK expression under the same
name, and the exact CHECK left `NOT VALID`. A database that kept the check
`NOT VALID` because of legacy rows (an old dev volume) cannot qualify a canonical
profile until `VALIDATE CONSTRAINT` succeeds.

The ordinary staged first-password path remains closed pending its separate
account-bound existing-email confirmation and publication proof. Email
confirmation itself must not create fresh provider reauthentication evidence.

Owned-fixture tests cover explicit pool target selection and existing TLS behavior,
configuration refusal without connection-string leakage, actual SQL logging
suppression with a working logging positive control, and shutdown failure isolation.
The credential role's catalog and mounted command evidence are recorded separately
in the capability document. Mounted HTTP proofs use the production default
factory and an actual restricted LOGIN for both selected stores: registration,
resend and verification, password sign-in and recovery/reset, provider intent
and resolution, the first-password boundary and signout. Their generic shared database
handle throws on access, and an actual content-login write is refused. Source
readiness does not qualify production rollout.
