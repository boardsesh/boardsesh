# Giving the production primary a real TLS certificate

The reviewed rollout and rollback path for replacing the certificate the
production PostgreSQL primary serves. Written before the change, because
[`spray-recognition-rollout.md`](../product/spray-recognition-rollout.md) requires it:
*"Certificate changes on the primary require a separate reviewed operator rollout
and rollback path; passing code tests alone does not resolve server trust."*

## Status

**Done** (#5650, #5651, and the digest pin in #5757, merged 2026-09-22 to
2026-09-24). The primary serves a leaf that `Boardsesh DR Primary CA` issued on
2026-09-21: SHA-256
`27:53:DA:7B:23:8A:66:42:9A:82:D4:AF:C5:CA:74:5E:20:8A:17:B2:4E:03:0B:28:97:50:15:D4:C8:24:F3:BB`,
SANs `pgdr.boardsesh.com` and `postgis---pg18.railway.internal`, expiring
2029-09-20 (probed 2026-12-07). The DR standby replicates with `verify-full`
against that CA (`postgres-dr-architecture.md`). The steps below are the record
of the rollout and the order to repeat on a new primary. Connection logging
(step 2) is declared in the DR settings inventory as `log_connections =
authorization`. The replication HBA line (step 3) is not recorded here; read the
live `pg_hba.conf` before relying on `hostssl`.

## Why

Before this rollout the primary served the Debian snakeoil certificate from its
base image. Measured 2026-09-21: the live certificate's SHA-256 was
`D9:F6:91:05:8E:A7:95:D3:23:FC:33:5F:E4:22:94:DC:73:44:6A:D4:0A:2F:2B:2D:7D:85:34:C4:53:4A:BF:50`,
byte-identical to `/etc/ssl/certs/ssl-cert-snakeoil.pem` inside the pinned base
`postgres:18.6-bookworm@sha256:1c59e2…`. **Its private key is published in that
public image layer.** Every application pool connects with `ssl: 'require'`
(`packages/db/src/client/postgres.ts`), which encrypts without verifying, so
anyone on the network path to the public proxy could terminate TLS with a key they
can `docker pull`. The manifest still rejects that fingerprint, so a deploy that
reverts the TLS material fails the nightly probe.

It also blocked the homelab DR standby, which verifies chain and hostname, and the
hold-detector release gate.

## What is already in place

| Piece | Where |
|---|---|
| The image can install TLS material from `PG_TLS_SERVER_CERT` / `PG_TLS_SERVER_KEY` | `packages/db/docker/postgres-entrypoint.sh` |
| Both variables are declared, assert-only | `infra/railway/config.ts` |
| A hostname we control, DNS-only to the proxy | `pgdr.boardsesh.com` |
| A nightly probe of what the primary actually serves | `scripts/check-primary-tls.ts`, `railway-drift.yml` |

`docs/operations/pg-primary-tls.json` pins the private-CA leaf in `expected`, so the
probe fails on any other fingerprint, a missing SAN, or fewer than
`minDaysRemaining` days left. While the rollout was pending, the manifest carried
a `pendingRollout` entry that warned instead of failing until a `warnUntil` date.

## The PKI

A private CA, not a public one. A public certificate would mean a renewal every
90 days, each one a file delivery into a Railway container; with the DR standby as
the only verifying client, an expiry costs a full re-bootstrap (see the clock
below). A private CA with a multi-year leaf has no recurring failure mode.

`sslrootcert=system` would trust every public root — roughly 150 issuers — for a
link with a handful of known clients. Pinning one CA we control is strictly
narrower, and the ansible role verifies the anchor's SHA-256 against a literal in
git on every converge.

**CA** — 10 years. Rollover here is a PR plus a standby recreate, so a longer life
buys nothing, and a 2046 RSA root would sit past NIST IR 8547's 2035 date.

```
P-384 (or RSA-4096)
basicConstraints     = critical, CA:TRUE, pathlen:0
keyUsage             = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
```

**No `extendedKeyUsage` on the CA.** That is deliberate: an EKU there would stop
it issuing the `clientAuth` leaf that mutual TLS for the replication role needs
later.

**Leaf** — 3 years or less. RSA-2048 is 112-bit, which NIST deprecates after 2030,
so a longer-lived leaf needs a bigger key.

```
P-256 (or RSA-3072)
keyUsage               = critical, digitalSignature, keyEncipherment
extendedKeyUsage       = serverAuth
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid,issuer
subjectAltName         = DNS:pgdr.boardsesh.com, DNS:postgis---pg18.railway.internal
```

Those two names and no others. `postgis---pg18.railway.internal` is the primary's
Railway private endpoint — note the triple dash, and note that
`postgis.railway.internal` is the **frozen PG16 service**. A SAN for
`*.proxy.rlwy.net` is deliberately absent: it is a name Railway administers and
can reassign, which is what `pgdr.boardsesh.com` exists to avoid.

### Key ceremony

Keys are written to files and never echoed. 1Password items are created from
those files (`op item create … --field 'private_key[file]=…'`), scratch is
shredded, and the only values that reach a terminal are fingerprints.

Custody is 1Password item `Boardsesh DR primary TLS` in vault `Homelab`, **plus
one independent encrypted copy** of the CA key — age or gpg under a passphrase
held outside 1Password, on the Unraid `protected` mount or offline. One vault item
under one account is a single custodial point of failure, and the WAL-G key has
the same gap today; both deserve the second copy. Prove each copy by
round-tripping from it alone into an empty directory, then
`openssl verify -CAfile ca.crt server.crt`.

There is no CRL or OCSP, at this scale deliberately. **Revocation is
re-anchoring**: mint a new CA, PR its PEM and fingerprint, recreate the standby.

## Rollout

### 1. Audit and record first

Nobody has inventoried what is on this server. Capture, as evidence:

```sql
SELECT name, setting, source, sourcefile FROM pg_settings WHERE name ~ '^ssl';
SELECT name, setting FROM pg_settings WHERE sourcefile LIKE '%auto.conf';
```

plus the live `pg_hba.conf`. Two things are known to be undeclared: `ssl = on` was
applied by hand during the cutover, and a remote `replication` HBA line must
exist, because `IDENTIFY_SYSTEM` succeeds as `boardsesh_standby` and `host all
all` does **not** match replication connections — yet it appears in no Dockerfile
and no doc.

### 2. Turn connection logging on

`ALTER SYSTEM SET log_connections = on` and reload. There is no authentication log
on this cluster today, so non-use of a credential can never be proven. This window
handles a private key. Decide to keep it on and declare it, rather than leaving a
fourth undeclared setting.

### 3. Enforce TLS for the replication role

Convert the replication line to:

```
hostssl replication boardsesh_standby all scram-sha-256
```

`verify-full` already refuses plaintext on the client side; `hostssl` is what
stops a leaked `boardsesh_standby` password being used with `sslmode=disable`.
Leave the application's `host all all` line alone.

### 4. Publish, set variables, deploy once

Publish the image (reviewer-gated dispatch, `postgres-image-publisher.yml`), set
`PG_TLS_SERVER_CERT` and `PG_TLS_SERVER_KEY` with `skipDeploys`, then deploy the
new digest **once** so the image and the variables land together.

Budget **6 minutes**, not 2, and keep `redeploy` ready. **Probe the database
itself — never trust Railway's `state: live`.** During S5 a restart wedged with
`stacker-hooks precreate: exit status 2`: Postgres shut down cleanly, the
container never returned, and the control plane still reported `live` with a
SUCCESS deployment.

### 5. Verify

```bash
openssl s_client -starttls postgres -connect pgdr.boardsesh.com:17963 \
  -CAfile ca.crt -verify_hostname pgdr.boardsesh.com -verify_return_error </dev/null
```

`-verify_return_error` is not optional: without it `s_client` prints the failure
and still exits 0 — measured against this endpoint, an untrusted chain reports
`Verify return code: 18` and exits 0, as does a hostname mismatch.

Then `vp exec tsx scripts/check-primary-tls.ts`, `/health/db` returning 200, and
the server log clean of `SSL configuration was not reloaded` — a permission
mistake is silent at reload and fatal at the next restart.

### 6. Hygiene, in the same window

- **Re-point** the cutover-era `ssl_cert_file` / `ssl_key_file` at the new paths —
  `ALTER SYSTEM SET` them to `/var/lib/postgresql/tls/server.crt` and `…/server.key`.
  **Do not `RESET` them.** The entrypoint passes the same values on the command
  line, which outranks `postgresql.auto.conf`, so they look redundant — but the
  rollback for this change is *redeploying the previous digest*, and that image has
  no entrypoint and therefore no command-line paths. It would fall back to
  `postgresql.auto.conf`, and a `RESET` leaves nothing there but the PGDATA-relative
  default `server.crt`, which does not exist: **FATAL at startup, on the image you
  rolled back to in order to recover.** Pointing them at the new paths instead keeps
  the rollback working, because the material is on the volume and outlives the
  image. `RESET` only becomes safe once the pre-entrypoint digest is no longer a
  rollback target.
- Move the digest pin in `docs/operations/postgres-image-digests.json`,
  `.github/workflows/ci.yml` and `Boardsesh DR artifacts.postgres_image_digest`.
- Clear `pendingRollout` in `docs/operations/pg-primary-tls.json` and fill `expected` with
  the new fingerprint, SAN set and a `minDaysRemaining` floor.

## Every client that verifies needs the CA, and one already does

A private CA makes trust distribution our job. That is the real cost of this choice,
and it is easy to miss because the clients that would break are the ones doing the
right thing.

`packages/db/src/client/postgres.ts` maps `sslmode=verify-full` to
`{ rejectUnauthorized: true }` with **no `ca`**, so it verifies against Node's
bundled roots — which will never contain our CA. And
`packages/hold-detector/src/config.ts` *requires* `verify-full` for any remote host.
So the moment the leaf is installed, a hold detector pointed at the primary fails
with `UNABLE_TO_VERIFY_LEAF_SIGNATURE`. Nothing else notices, because every other
pool connects with `ssl: 'require'` and does not verify at all.

`docs/operations/db-connectivity.md` already prescribes the mechanism: **`NODE_EXTRA_CA_CERTS`
at process startup**, not `sslrootcert`, because the data and queue drivers read
that option differently. So for each verifying client:

1. Mount or write the CA certificate — `ca_certificate` from the vault item, the
   same bytes committed at `roles/boardsesh_dr/files/primary-ca.crt` in
   `blackheathdc-ansible`. Public material; never the private key.
2. Set `NODE_EXTRA_CA_CERTS` to that path **before Node starts**. It is read once at
   startup, so setting it later in the process does nothing.
3. Verify both drivers reach authentication against the primary, and still reject an
   untrusted certificate and a wrong hostname. `packages/db/src/client/__tests__/postgres-tls.test.ts`
   is the existing matrix for that.

Do this **before** installing the leaf if any verifying client is already running,
and treat it as part of the rollout rather than follow-up: the hold-detector release
gate in `docs/product/spray-recognition-rollout.md` is one of the things this work is meant
to unblock, and shipping the certificate without the trust step would block it
differently instead of unblocking it.

## Rollback

**Redeploy the previous image digest.** Not `ALTER SYSTEM RESET ssl_cert_file`.

This works only because step 6 leaves `ssl_cert_file` / `ssl_key_file` in
`postgresql.auto.conf` pointing at `/var/lib/postgresql/tls/`. The previous image
has no entrypoint, so those settings are the only thing telling it where the
certificate is, and the files are on the volume rather than in the image. If anyone
has since `RESET` them, roll back the *settings* first — or the rollback image will
not start at all.

That distinction is load-bearing. `ssl = on` is live while the certificate sits
under `/etc/ssl`, so the path must already be set explicitly in
`postgresql.auto.conf` — otherwise Postgres could not have started. `RESET`
therefore reverts to the PGDATA-relative default `server.crt`, which does not
exist: a silent no-op at reload and **FATAL at the next restart**, with
`railway ssh` unable to help because it needs a running container.

Nothing in the application path can break either way: every pool uses
`ssl: 'require'`, which does not verify, so a changed chain is invisible to it.

## Expiry has a two-day fuse

WAL accrues at ~7.3 GiB/day against a 16 GiB slot cap. An expired certificate
stops replication, and the slot is invalidated in roughly **2.2 days**. The
standby has no `restore_command` — it replays by streaming only — so recovery is a
full base backup over the WAN, not archive catch-up.

The application pools will not notice, because they do not verify. **The standby
is the only canary.** That is why the nightly probe fails on a certificate with
fewer than `minDaysRemaining` left, rather than waiting for the alert that fires
after replication has already stopped.

## Rotation

**Leaf** (routine, every ≤3 years): mint from the same CA, update the two Railway
variables, redeploy, verify, update `expected` in the manifest. The standby needs
no change — it trusts the CA, not the leaf. Rehearse this once during the DR
drills while the certificate is fresh, not in three years.

**CA** (rare — rotation or compromise). **The anchor is replaced last, not first.**
`sslrootcert` accepts a file holding more than one certificate, so:

1. Mint the new CA. PR a **bundle** of the old and new certificates into the
   ansible role with the digest updated to the bundle's, and converge with
   `RECREATE_VERIFIED_STANDBY_FOR_PINNED_CONFIG_DRIFT`. The standby now trusts
   either.
2. Issue the new leaf and install it on the primary.
3. Confirm replication is streaming on the new leaf.
4. PR the new CA alone, update the digest again, converge.

Replacing the anchor first is the tempting order and it is an outage: the standby
would trust only the new CA while the primary still served a leaf signed by the old
one, so every replication connection fails until the primary-side step lands — and
with WAL accruing against a 16 GiB slot, a delay there costs the slot and a full
re-bootstrap.

Impact of a leaked CA key, stated honestly: it lets an attacker impersonate the
primary to the standby. SCRAM does not hand over the password, so the exposure is
DR data poisoning or denial — not access to the primary.

## The fresh-volume trap

The failback runbook provisions a fresh Railway volume. Because the material comes
from variables rather than from the volume, the entrypoint writes it at boot and a
fresh volume works — **provided both variables are set on that service**. Add
installing them to any procedure that creates a new primary service or volume.

## What must never be done

- **Never move a private key through SQL.** No `COPY … TO PROGRAM`: statement text
  reaches `pg_stat_statements`, `log_min_duration_statement` and Railway's log
  retention.
- **Never put the key under PGDATA.** `pg_basebackup` copies the whole data
  directory and excludes only a fixed list of runtime files, so a key there is
  copied onto the standby's disk and into every WAL-G backup — breaking the DR
  rule that the backup host holds only the encryption *public* key.
- **Never bundle a cipher-list change with a certificate rollout.** Tightening
  `ssl_ciphers` or raising `ssl_min_protocol_version` to TLSv1.3 is a separate,
  separately reviewed change, so a connectivity regression has one cause.
