# R2 retirement audit — December 9, 2026

## Current storage

| Consumer | Current provider | Evidence |
| --- | --- | --- |
| Public user media | R2, `boardsesh-user-media` | Production backend `MEDIA_*` endpoint classification and first-use storage logs |
| Private user files | R2, `boardsesh-user-private` | Production backend `PRIVATE_*` endpoint classification and first-use storage logs |
| Static application assets | R2, `boardsesh-static-assets` | Cloudflare desired binding; live `assets.boardsesh.com/robots.txt` returns 200 |
| Board snapshots | R2, `boardsesh-board-snapshots` | All 46 URLs in the live gzip manifest use `snapshots.boardsesh.com`; a sample artifact HEAD returns 200 |
| OTA assets | R2, `boardsesh-ota-v3` | Live Railway OTA `AWS_BASE_ENDPOINT` classified as an R2 account endpoint |

The October object-copy and reader acceptance evidence remains in
[r2-migration-2026-10.md](r2-migration-2026-10.md). This audit did not repeat the
52 GB OTA object comparison or perform a production database census.

## Remaining dependencies addressed

The backend storage module could silently reuse bare `AWS_*` variables for a
missing named bucket. Both the production backend and web service still carry
legacy settings whose endpoint classifies as Tigris. Named handles now ignore
those settings. Any partially supplied named configuration throws rather than
borrowing another bucket or silently using local storage. Other explicit
S3-compatible named configurations, including local test stores, still work.

Surviving beta-thumbnail rows could return absolute Tigris URLs. Beta queries and
session beta highlights now translate recognized historical Instagram/TikTok cache
keys into `/static/beta-link-thumbnails/...` responses. The current media handler
serves them from R2. This changes response URLs without mutating rows, refetching
Instagram/TikTok metadata or reading Tigris. The historical hostname allowlist is
required for that compatibility and remains in source.

The completed snapshot migration's GitHub Actions rehearsal still required a
Tigris producer and downloaded its baseline manifest from Tigris. Its workflow and
obsolete tests have been removed. The homelab worker remains the sole publisher.
The old static-assets DNS target is now a historical test fixture rather than an
export in desired infrastructure configuration. Current-provider comments and
storage documentation have been corrected.

The companion `blackheathdc-ansible` change updates dormant DR snapshot defaults
and templates to the R2 public base and named `SNAPSHOTS_*` fields, and updates
batch-worker environment validation to stop requiring legacy credentials. Both
DR snapshot enable flags remain false; this audit does not start a second producer.

## Retained compatibility and operational cleanup

Migration copy tools, encrypted rollback credential tooling, old-host recognition,
and dated acceptance records remain useful for old rows and recovery. They are not
production publishers. Historical native bundles can also retain old reader URLs;
source and build configuration cannot prove that every installed device has updated.

Railway still provisions `boardsesh-s3-bucket`
(`18155904-bc7d-40b4-9b04-b52e4ff4b7b5`), and the October record retains the
historical static, snapshot and OTA buckets. This change deletes no production
objects, buckets or credentials. Expiration of the November 4 minimum snapshot
retention date is not authorization to delete them.

After both changes deploy, verify the worker's effective `SNAPSHOTS_*` settings,
normal nightly/live publication, and backend media/private logs. Remove the obsolete
bare `AWS_*` settings from backend and web after confirming their rollback archive.
OTA's bare AWS names belong to its separate S3-compatible server contract and must
remain: its endpoint already targets R2. Removing legacy bucket data or revoking
credentials requires a separate explicit deletion approval and a fresh inventory;
the evidence here is insufficient to authorize account teardown.
