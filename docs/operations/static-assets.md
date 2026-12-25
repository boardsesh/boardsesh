# Static image CDN

Boardsesh publishes repo-owned runtime images to the dedicated Cloudflare R2 bucket
`boardsesh-static-assets` and serves them through
`https://assets.boardsesh.com`. The immutable catalog lives in `@boardsesh/static-assets` and is shared by the
Next.js and Expo web builds.

## Catalog scope

`vp run generate:static-assets` catalogs:

- every WebP under `packages/web/public/images` (including full, thumbnail, and dark board layers);
- the Boardsesh brand mark and public PWA icons;
- the Next.js favicon and app icon;
- help recordings under `packages/web/public/videos` (`.mp4` and `.webm`).

The original board PNG files remain local build inputs for server-side board and Open Graph rendering. They are
deliberately excluded from the CDN catalog. Dynamic/user images, generated Open Graph cards, gym media, avatars,
and third-party thumbnails keep their existing storage paths.

The checked-in runtime catalog is a compact mapping from each leading-slash logical path to an object key at
`static/v1/<full-sha256>.<extension>`. It deliberately contains no byte sizes, MIME types, hashes, source paths, or
native-bundle flags: the publisher derives that rich metadata directly from the source files, while web clients ship
only what URL resolution needs. Board art is exactly the `/images/**/*.webp` portion of the map, so native packaging
can derive its inputs without a separate flag. A tiny generated shell catalog duplicates only the seven logo and app
icon keys so global chrome does not pull the complete board-image map into every browser route.
A separate generated marketing catalog contains app captures, homepage images/videos and the
spray-wall photograph. Marketing client islands import it through
`@boardsesh/static-assets/marketing`; board artwork stays out of their initial JavaScript.
Both subsets derive object keys from the same source manifest and participate in the existing
generation/freshness check.

The homepage film poster also has 360, 540, 640 and 720-pixel responsive WebP copies.
`generate:static-assets` derives them from `images/home/showcase-hero-9x16.webp` at
quality 75 before generating the catalog. `check:static-assets` verifies both the
derivative bytes and their catalog entries. The hero emits direct immutable URLs
in its `srcset`, so its first frame needs no runtime Next.js image-optimizer request.
Local development uses the corresponding public-file paths. Publish these images
before releasing HTML that references their hashes, as for all cataloged assets.

Changing bytes in place creates a new URL; old objects remain valid for old deployments. Objects use their real image content type and
`Cache-Control: public, max-age=31536000, immutable`.

After adding or changing an image, run:

```sh
vp run generate:static-assets
vp run check:static-assets
```

Commit all generated catalog files. CI regenerates the full map, shell keys and marketing keys, and fails
when an input or any generated artifact is stale.
Checked-in Expo public files retain their existing URLs for local and PR exports. The Expo export patcher switches
its shell and PWA manifest icons to cataloged CDN URLs only when `EXPO_PUBLIC_STATIC_ASSET_BASE_URL` is set, as it
is in the production workflow.

## R2 cutover — accepted October 4, 2026

The live domain and all five Production publisher secrets now target R2. The frozen
verification covered all 426 historical objects, and public catalog verification
covered all 421 current objects, including SHA-256, MIME type, caching, and CORS.
`assets-r2.boardsesh.com` remains available for staging. Legacy Tigris objects and
credentials are retained for rollback; no objects were deleted. See the
[migration acceptance record](r2-migration-2026-10.md#static-assets-accepted).

The following measurements and ordered procedure document the migration and remain
useful for rollback planning. The historical bootstrap source refuses live R2
publisher credentials; do not rerun it using today's live secrets as a Tigris source.

`assets.boardsesh.com` serves the immutable application assets. The Tigris delivery baseline measured from a
Cloudflare `SYD` PoP on 2026-09-15 was:

| Host | Store | Protocol | conn | TTFB | 119 KB webp |
| --- | --- | --- | --- | --- | --- |
| `media.boardsesh.com` | R2 | HTTP/2 | 22 ms | — | — |
| `assets.boardsesh.com` | Tigris | **HTTP/1.1** | 183 ms | **614 ms** | **1.08 s** |

The former Tigris binding returned `X-Tigris-Served-From: sjc1` on every response:
one region, no edge cache. It was grey-clouded because Tigris cannot sit behind a
TLS-terminating proxy. HTTP/1.1 capped browsers at approximately six connections to
the host. Twenty-four catalogued images at six-way parallel measured **4.62 s**.

### The CORS difference, which is the dangerous part

Tigris and R2 do not answer CORS the same way, and Cloudflare's cache turns the difference into a silent bug.
Measured the same day:

```
assets.boardsesh.com (Tigris)  access-control-allow-origin: *      # on EVERY response
media.boardsesh.com  (R2)      (no ACAO header at all)             # R2 answers CORS only when the request has Origin
```

The catalogue is read both ways. A plain `<img src>` sends no `Origin`; the Expo browser worker in
`packages/mobile/public/wasm/board-render.worker.js` fetches board backgrounds. Those
share one cache key, and Cloudflare does not key its cache on `Vary` below Enterprise — so the `<img>` response, with
no ACAO, can be the copy served to the `fetch()`. That fails CORS, the failure is swallowed
(`console.warn('Failed to preload background image')`), and the board renders with no background for as long as the
colo holds the object: a year, given `immutable`, with no purge tooling and no `Zone.Cache Purge` scope on the token.

Two things fix it, and both ship before the hostname moves:

- the bucket's own CORS policy (`PUBLIC_READ_CORS`, `GET`/`HEAD` from `*`), converged by `vp run cf:apply`;
- a response-header transform rule setting `access-control-allow-origin: *` **unconditionally** at the edge, so no
  cached copy can lack it whichever request shape populated it.

`allowedOrigins` is `['*']` on purpose. An origin list would make R2's answer vary by request, and with `Vary`
ignored, whichever copy won the race would be served to every origin.

### Cutover

The keys are `static/v1/<sha256>` — content-addressed, immutable, written only when missing, never deleted. Tigris
and R2 can therefore hold the identical catalogue simultaneously, which is what makes every step reversible and the
flip itself a non-event.

The preparation change creates the R2 bucket and attaches `assets-r2.boardsesh.com` on a later `cf:apply` pass.
Require that staging domain to be active and retain it through the cutover. The cache and unconditional CORS
header rules cover both hostnames. The cutover config declares the live hostname as `customDomain`; applying
that config attaches `assets.boardsesh.com`, so staging attachment belongs to the earlier preparation revision.

Use an R2 object-write credential scoped to `boardsesh-static-assets` for the three `Production` staging secrets
`STATIC_ASSETS_R2_AWS_ENDPOINT_URL`, `STATIC_ASSETS_R2_AWS_ACCESS_KEY_ID`, and
`STATIC_ASSETS_R2_AWS_SECRET_ACCESS_KEY`. Retain the Tigris credentials and require the Cloudflare permissions
listed in [the infrastructure runbook](cloudflare.md#token-scopes).

1. **Validate through staging.** Dispatch **Bootstrap R2 Static Assets** from `main`.
   The workflow fixes the bucket, region, and public base URL so credentials cannot accidentally target the live
   Tigris bucket. Start with `mode=inventory`, then use `mode=bootstrap` to copy and verify every historical immutable
   key before uploading the current catalog. Publication validates every current object's signed S3 `HEAD` metadata
   and SHA-256 (using the bounded signed-`GET` fallback below when `HEAD` omits its checksum), plus public `GET`
   checks for SHA-256, MIME, immutable caching, CORS with an `Origin`, and the sampled CORS probe **without** one.
   It is also what proves the two R2 behaviours this repo cannot assert from source: object integrity can be verified
   through `HeadObject`'s `ChecksumSHA256` or, when that is absent, a complete signed `GetObject`; the publisher hashes
   that bounded fallback body. `PutObject` must honour `If-None-Match: *` (`putImmutableObjectIfMissing` maps the
   412 to "already present"). The historical copy repeats one same-bytes conditional upload and requires 412,
   proving the precondition on the live R2 endpoint. Readers keep the existing hostname throughout staging.
2. **Freeze and verify.** Disable and drain Production Deploy, then run `mode=verify` for separate read-only
   historical verification immediately before attachment. Keep the workflow frozen through attachment,
   credential rotation and the cutover merge; an old-main `cf:apply` would restore the Tigris CNAME.
3. **Attach the live hostname.** Capture the existing DNS record for rollback, then use the R2 dashboard or
   custom-domain API to attach `assets.boardsesh.com` to the verified bucket while retaining `assets-r2.boardsesh.com`.
   Require a read-only domain GET proving the correct zone, `enabled: true`, and active ownership and SSL,
   then verify TLS, bytes, metadata, cache and both CORS request shapes through the live hostname.
4. **Rotate the publisher credentials.** Switch all five `Production` secrets together:
   `STATIC_ASSETS_S3_BUCKET_NAME`, `STATIC_ASSETS_AWS_ENDPOINT_URL`, `STATIC_ASSETS_AWS_REGION`,
   `STATIC_ASSETS_AWS_ACCESS_KEY_ID`, and `STATIC_ASSETS_AWS_SECRET_ACCESS_KEY`. Use the fixed R2 bucket and
   region `auto`; preserve the legacy Tigris credentials for rollback.
5. **Merge and validate.** Merge the cutover config, which sets `customDomain` to `assets.boardsesh.com` and
   removes the legacy CNAME from `dnsRecords`. Once that commit is on `main`, run an isolated full-catalog
   `sync-static-assets` with the five named R2 publisher variables above to validate the live hostname.
   Keep Production Deploy disabled while the OTA migration is in progress: it is also an OTA writer.
   Resume and manually dispatch it only after both the static and OTA storage gates pass. Manual dispatch
   forces full publication even though the cutover changes no catalog path and the change detector would
   otherwise skip it.

Retain both buckets and the active staging hostname after acceptance. No step deletes historical objects.

### Preserving historical asset URLs

The current catalog is not the whole migration. Open browser tabs and older deployments can still reference
content hashes that no longer appear in the repo. `vp run storage:migrate-static-assets` inventories every
`static/v1/` source key, excluding only the mutable `manifest.json`. Unknown keys abort before copying. Copy mode
preserves HTTP and user metadata, checks the SHA-256 against the hash in each filename, uploads missing objects
with `If-None-Match: *`, and verifies the destination's bytes and metadata. A corrupt existing object fails instead
of being overwritten. Nothing deletes an object or modifies Tigris.

```sh
vp run storage:migrate-static-assets -- --dry-run
vp run storage:migrate-static-assets -- --apply
vp run storage:migrate-static-assets -- --verify-only
```

Local operation takes the source credentials through `STATIC_ASSETS_LEGACY_S3_BUCKET_NAME`,
`STATIC_ASSETS_LEGACY_AWS_ENDPOINT_URL`, `STATIC_ASSETS_LEGACY_AWS_REGION`,
`STATIC_ASSETS_LEGACY_AWS_ACCESS_KEY_ID`, and `STATIC_ASSETS_LEGACY_AWS_SECRET_ACCESS_KEY`. The destination takes
the three `STATIC_ASSETS_R2_*` secrets above; its bucket is pinned to `boardsesh-static-assets` and region to `auto`.

The main-only bootstrap workflow defaults to read-only inventory and allows 30 minutes for historical copying plus
current-catalog publication. Inventory and verify modes never run the publisher. It is a **pre-cutover workflow**:
its source comes from the existing Tigris `STATIC_ASSETS_*` Production secrets. Once those secrets move to R2, it
refuses to treat them as the legacy source. Retain the Tigris credentials securely for local verification and rollback.

Read-only does not mean metadata-only: `--verify-only` downloads every historical source object from Tigris and its
matching destination object from R2 to recompute both SHA-256 hashes. Each run transfers approximately twice the
total historical source bytes and can incur Tigris egress charges. Use inventory mode for listing without object
downloads; reserve full verification for the pre-cutover gate and integrity checks. Historical objects include
hashes outside the current catalog, so the current catalog size is not a verification cost estimate.

Current-catalog public GET verification accepts CDN responses without `Content-Length`, including chunked or
HTTP/2 delivery. It still bounds the streamed body to the catalog's byte count and requires that exact count and
SHA-256. For compressed CDN responses, `Content-Length` describes wire bytes; validation checks the exact
decoded body size and SHA-256 that `fetch()` returns. Identity responses reject an incorrect length header when
one is present. Each download keeps its 30-second deadline; content type, immutable caching, CORS and declared
Cloudflare delivery checks remain required.

The JSON summary reports `sourceObjects` (historical source inventory), `missingObjects` (destination gaps at the
start of the run), and `copiedObjects` (successful uploads performed by this run). A concurrent writer returning
412 is verified but not counted as copied. `copiedObjects` is not the total number of objects present in R2;
rerunning a completed migration reports zero copies even though every historical object has been verified.

User media and private exports already use R2. The remaining storage cutovers are tracked separately:
[OTA #5848](https://github.com/boardsesh/boardsesh/issues/5848) and
[board snapshots #5912](https://github.com/boardsesh/boardsesh/issues/5912).

`expectsCloudflareOrigin` requires `cf-ray` for each custom domain in `desiredR2Buckets` and the explicitly retained
`ASSETS_STAGING_HOSTNAME`. Repointing `customDomain` therefore enforces Cloudflare delivery on the live hostname,
while staging remains covered by the same assertion. This replaces the proxy check on the legacy DNS record.

**Rollback decays.** Before the flip, every step is "do nothing" or "detach in the dashboard". After it, reverting the
DNS is good for roughly 60 days: Tigris renews the custom domain's certificate off the live CNAME, which will be
pointing at Cloudflare, and renewal breaks within a couple of months.

Preserve the five Tigris publisher credentials before rotating the Production secrets. If their only copy is in
GitHub, dispatch **Bootstrap R2 Static Assets** on `main` with `mode=backup-credentials` and an operator RSA public
PEM key of at least 3072 bits in `backup_public_key`. This separate job seals only the five static-assets credentials
with RSA-OAEP-SHA256 and AES-256-GCM; it performs no storage writes and uploads only an encrypted artifact retained
for seven days. Download it, authenticate and decrypt it locally with the private key, and save the original fields
in 1Password before rotating anything. Never print or upload the private key or decrypted credentials. The backup
refuses R2 credentials, so it must run while the existing Production publisher still points at Tigris.

After R2 publishing resumes, a DNS-only rollback is incomplete: new deployments can reference hashes written only
to R2. Pause and drain Production Deploy again, then run `vp run storage:migrate-static-assets -- --reverse --apply`
followed by `vp run storage:migrate-static-assets -- --reverse --verify-only`. The same isolated legacy and R2
credential prefixes select their fixed providers; only the copy direction changes. Every R2 hash must be verified
on Tigris before restoring its DNS record and publisher settings. Extra archived Tigris hashes remain untouched,
and an immutable content or metadata conflict fails rather than overwriting it. Keep both providers frozen through
verification and routing restoration, then force full catalog validation before resuming deployments.

## Current R2 configuration

The desired bucket, live custom domain, CORS, cache rules, and unconditional CORS
response header live in `infra/cloudflare/config.ts`. Converge them with
`vp run cf:apply -- --apply`. The R2 endpoint uses the Cloudflare account's
`https://<account>.r2.cloudflarestorage.com` URL, bucket
`boardsesh-static-assets`, and region `auto`. Keep `r2.dev` disabled and use a
single-bucket object-write credential for the five `STATIC_ASSETS_*` Production
secrets listed below. Public builds continue to use `assets.boardsesh.com`.

## Historical Tigris setup — rollback reference

This describes the former provider. Its DNS record is absent from the current
desired configuration, which manages the R2 custom domain instead. Restore Tigris
only after the reverse-copy and verification gates above pass.

Create a dedicated public Tigris bucket for `assets.boardsesh.com`. Do not reuse the snapshot, OTA, or user-upload
buckets. Configure it with:

- public object reads, but no public bucket listing;
- CORS methods `GET` and `HEAD`, allowed origin `*`, and no credentials (board workers fetch these public images
  cross-origin);
- a CI key allowed to list the bucket and put/head objects under `static/v1/`, without delete permission;
- deletion protection or an equivalent operator guard. The publisher never deletes an object.

Register `assets.boardsesh.com` as the bucket's custom domain in Tigris, then let the repo-managed Cloudflare apply
create its verification/delivery record:

```text
assets.boardsesh.com CNAME boardsesh-static-assets.t3.tigrisbucket.io
TTL: automatic
Proxy status: DNS only
CNAME flattening: disabled
```

The former configuration managed this record as DNS-only, with per-record CNAME
flattening disabled: Tigris owns TLS and requires its direct delivery CNAME.
Cloudflare's zone-wide **Flatten all CNAMEs** setting must not override that record.
Wait for Tigris to report the custom-domain certificate active and verify public
reads before restoring publication. Tigris's S3 endpoint is for signed publishing;
browsers use `assets.boardsesh.com`.

Set these secrets on GitHub's protected `Production` environment:

- `STATIC_ASSETS_S3_BUCKET_NAME`
- `STATIC_ASSETS_AWS_ACCESS_KEY_ID`
- `STATIC_ASSETS_AWS_SECRET_ACCESS_KEY`
- `STATIC_ASSETS_AWS_ENDPOINT_URL`
- `STATIC_ASSETS_AWS_REGION` (`auto` for Tigris)

Use Tigris's standard `https://t3.storage.dev` S3 endpoint. The publisher follows Tigris's virtual-hosted request
style, so the bucket name becomes part of the signed request host. The production workflow keeps both public build
origins pinned to the same catalog origin:

- `NEXT_PUBLIC_STATIC_ASSET_BASE_URL=https://assets.boardsesh.com` for Next.js;
- `EXPO_PUBLIC_STATIC_ASSET_BASE_URL=https://assets.boardsesh.com` for Expo web.

Those values are public build inputs, not credentials. A CI contract test keeps them aligned with
`STATIC_ASSET_ORIGIN` in `@boardsesh/static-assets`.

## Main deployment

### Retained Next.js build assets

Production Next builds explicitly leave `NEXT_PUBLIC_NEXT_ASSET_BASE_URL` empty.
Current JavaScript, CSS and bundled media use the document's `/_next/static/`
origin and connection. Local and preview builds also serve their own build
assets. Catalogued images continue using the existing CDN `/static/v1/` URLs;
they are independent of Next's asset prefix.

The `publish-next-assets` job copies only `.next/static` from the exact web image
digest into `/_next/static/` in the existing static-assets bucket. It excludes
source maps and refuses symlinks or unsafe paths. Objects use a one-year
immutable policy, conditional creation and SHA-256 verification; a conflicting
existing object fails publication rather than being overwritten. The publisher
also verifies public decoded bytes, content type, cache headers and CORS both
with and without an Origin header. No old objects are deleted.

Railway promotion requires successful publication, including when other jobs
succeed. A held web build still publishes its assets so its image remains usable
for a later redeploy. The publisher moves the `production` and `latest` image tags
only after asset verification and a live rollback-compatibility proof, and checks
that both resolve to the built digest.
Build SHA/ref tags exist earlier for diagnosis; a failed build's SHA is not a
ready rollback target. Publication failures participate directly in both deploy
notification gates.

Retained publication protects older HTML across subsequent deploys and rollbacks.
Production builds opt into retained-file routing with
`NEXT_PUBLIC_RETAINED_NEXT_ASSETS=1`, independently of the asset prefix. Preview
and local builds leave it unset, including optimized production-mode previews.

Next checks its filesystem first. A missing `/_next/static/` file then takes an
`afterFiles` rewrite to the internal retained-asset handler. Only GET and HEAD
receive a temporary redirect to the fixed public asset origin. The handler
validates decoded path segments, rejects source maps, drops the original query,
and sends `no-store` plus `no-referrer`. It makes no upstream request and forwards
no request headers or bodies. Existing local files retain their ordinary static
response and immutable policy. The internal endpoint is a utility surface and
returns `X-Robots-Tag: noindex, follow`.

Cloudflare removes Cookie, Authorization and Referer only on these public asset
paths on www and the retained/staging hosts. Asset errors from HTTP 400 through
599 are not stored at the edge, preventing a missing object from becoming a
cached failure. The production deployment waits for the Cloudflare prerequisite.

Previously cached HTML naming `www/_next/static` can therefore recover files
that are retained in the bucket but absent from the current image. Files never
published to that bucket still cannot be recovered. Extending HTML cache duration
requires invalidation when public content or visibility changes; its TTL remains
controlled by the page-cache policy rather than the asset policy.

Before moving mutable image aliases, `web-origin-compatibility.ts` verifies the
exact quiet, sole active Railway deployment, its configured and running image,
rollback capability, no-cache health ID/release, and a retained-only historical
file's redirect and immutable bytes. It repeats the platform read after the HTTP
proof. A newer terminal failed deployment may coexist with the active release;
an in-flight or ambiguous serving state fails the proof.

A request of the HTTP proof that gets no answer (no connection, a timeout, or a
502, 503 or 504 from a gateway) is sent again, up to six times in all. An answer
that is wrong fails the proof at once.

The job records the verified ID and release. Immediately before redeploy, the
shared action requires its captured rollback target to match that ID and repeats
the proof. Held builds also move aliases, so their guard reads the actual
Production `RAILWAY_WEB_SERVICE_ID` and `RAILWAY_WEB_ORIGIN` variables, rather than
the resolver's deliberately empty hold outputs. Missing variables or unsupported
live compatibility stop alias promotion; immutable asset/SHA publication can
already have succeeded. Deploy the compatibility release first, then retry;
do not disable this guard to complete the cutover.

Post-deploy checks verify both Home and Kilter HTML advertise same-origin Next
assets and that current files return direct 200 responses. The ordinary and
retained-file smokes remain required. Automatic rollback verifies the **new**
rollback deployment ID and the previously verified release. Recovery is only
announced after its smoke succeeds.

Manual deploys/rollbacks must not select a pre-compatibility image after same-origin
HTML has been served; those images cannot recover its missing chunks. This is a
permanent rollback floor, including if the CDN prefix is restored later. An
operator who bypasses the workflow must preserve retained publication and respect
that floor.

### Catalogued public assets

The serialized `production-deploy.yml` change detector selects `sync-static-assets` only when a catalog input or
publisher changes. The job lists existing immutable keys, uploads only missing hashes at no more than five request
starts per second, and validates every unique catalog object through both signed S3 `HEAD` and a public CDN `GET` (including
SHA-256, MIME type, immutable caching, and CORS). Each public CDN attempt has a 30-second deadline. CDN propagation
failures (404, 429, 5xx, network errors, timeouts, or stale headers/body) retry up to six times with bounded
exponential jitter; permanent 4xx responses fail immediately. The complete `sync-static-assets` job has a 10-minute
timeout so a stalled storage or CDN connection cannot hold the serialized production deployment indefinitely.
If an existing object's S3 `HEAD` omits `ChecksumSHA256`, the publisher performs a signed S3 `GET` and verifies
the complete byte length and SHA-256 against the source catalog instead. The download is capped at the cataloged
size and its request has a 30-second deadline. Missing checksums never authorize an overwrite or bypass the
public CDN validation. Present but incorrect S3 checksums, incorrect metadata, and corrupt downloaded bytes still
fail publication. The audit manifest continues to require its S3 checksum after upload.
When Cloudflare desired state changes in the same deployment, `sync-static-assets` waits for `deploy-cloudflare`,
preventing public validation from racing DNS convergence. A successful or legitimately skipped Cloudflare job allows
publication; a failed or cancelled prerequisite explicitly fails `sync-static-assets` so downstream builds cannot
mistake a dependency skip for permission to deploy unvalidated catalog URLs.

After every object passes, it writes `static/v1/manifest.json` as a short-cached audit record. Seeing a new audit
manifest therefore means all assets it names passed publication QA. A failed upload blocks web/Expo-web artifacts
that might reference it. Partial immutable uploads are harmless and the next main run converges without overwriting
them.

Credential-free local inspection is available with:

```sh
vp run upload:static-assets -- --dry-run
```

Main is the only publisher. PR and branch previews stay on same-origin/local assets and never receive production
bucket credentials.

### First deployment

Provision the R2 bucket, CORS, repo-managed R2 custom domain, and scoped
Production publisher secrets before merging the first catalog change. Confirm the
R2 domain is active and its public response passes CORS verification before rerunning the deployment. The first main deployment uploads and validates the complete catalog before either
web build starts.
Until that job succeeds, previews continue using their committed same-origin files and production remains on the
previous deployment. Later runs upload only new content hashes but still validate the complete published catalog.

## Recovery and retention

Never remove or overwrite a content-addressed object during routine cleanup. Older Vercel and Expo web rollbacks can
retain an older catalog indefinitely. If publication fails, fix credentials, CORS, DNS, or the object metadata and
rerun the production workflow; already uploaded hashes are reused.

If an object under a hash key has the wrong size or metadata, the publisher fails closed instead of replacing it.
Investigate the bucket, then restore the exact cataloged bytes under that key. A source correction should normally be
committed as new bytes, producing a new immutable key.
