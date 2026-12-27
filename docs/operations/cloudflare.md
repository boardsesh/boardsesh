# Cloudflare (zone config, edge caching, deploy tooling)

Everything Cloudflare for the `boardsesh.com` zone: the config-as-code tooling,
token setup, CI auto-apply, and the Pages deploys of `app.boardsesh.com` and
`docs.boardsesh.com`. The docs project, root language redirect, deploy hold and
rollback are described in [the docs-site runbook](docs-site.md). Its proxied
CNAME is managed in `infra/cloudflare/config.ts`; attach the custom domain to
the `boardsesh-docs` Pages project before applying that DNS entry.


## R2 buckets

`infra/cloudflare/config.ts` declares the R2 buckets alongside the zone, and `vp run cf:apply` converges them: it creates a declared bucket that is missing and attaches its custom domain.

- `boardsesh-user-media` serves public user media at `media.boardsesh.com`.
- `boardsesh-user-private` holds exports and OCR submissions without a domain.
- [Beta videos posted to Boardsesh](hosted-beta.md) use `boardsesh-beta-sources` and `boardsesh-beta-playback`.
  Both buckets stay private. Wrangler manages the Worker domain, Queues bindings, Durable Object and encoder separately.
- [Marketing videos](../marketing/video-workflow.md) keep sources and review records private in
  `boardsesh-video-assets` and `boardsesh-video-state`. Public cuts use `boardsesh-video-previews`
  at `video-previews.boardsesh.com` for 30 days and `boardsesh-videos` at `videos.boardsesh.com` permanently.
- `boardsesh-static-assets` declares the unchanged public hostname `assets.boardsesh.com`;
  the staging domain `assets-r2.boardsesh.com` remains available for verification.
- `boardsesh-board-snapshots` stages mobile bootstrap data at `snapshots.boardsesh.com`.
- `boardsesh-ota-v3` holds XPRem's OTA updates and serves them at `ota-assets.boardsesh.com`.
  Objects are public by URL, named by content hash, edge cached and compressed; see
  [OTA assets host](#ota-assets-host) below.
- `boardsesh-ota-sourcemaps` holds the Hermes source maps xprem stores with each OTA update, without
  a domain; see [OTA source maps](#ota-source-maps) below.

See `docs/operations/user-media-storage.md`, `docs/operations/static-assets.md`, `docs/data/board-snapshots.md`, and
`docs/operations/mobile-ota-updates.md` for the storage-specific contracts and cutover runbooks.

### Snapshot robots policy

The public board snapshots are intended for bulk downloads so people can use
climb data without crawling www. Cloudflare [prepends managed directives](https://developers.cloudflare.com/bots/additional-configurations/managed-robots-txt/)
even to an existing robots file. Keep that zone setting for the other hosts.
A Single Redirect sends GET and HEAD for just `snapshots.boardsesh.com/robots.txt`
to `/snapshot-policy.txt` on the same bucket. The file leaves training unspecified.
It does not change WAF rules.

Production publishes the file before applying the redirect and checks the
result afterward. The initial upload requires Account Workers R2 Storage Edit
and the account ID. Run `bash infra/cloudflare/snapshot-robots.sh verify` to
repeat the public check. If the edge still prepends managed content, inspect
the redirect response before changing any zone settings. To roll back, disable
the snapshot redirect in desired state and remove the workflow’s publish and
verify commands in the same change. Leave the target in place
for cached redirects. Use a new versioned object key for future edits to avoid
serving cached copies of the previous policy.

### Next script and stylesheet compression

`boardsesh:next-static-compression` prefers Brotli for GET/HEAD JavaScript and CSS
under `/_next/static/` on www, assets and assets-r2. The remaining preference is
Zstandard, then gzip, so clients without Brotli can still receive compressed
files. Clients supporting none of these receive identity responses.
[Cloudflare's compression settings](https://developers.cloudflare.com/rules/compression-rules/settings/)
document the ordered algorithm list and negotiation behavior.

The release-88 comparison on November 26, 2026 fetched 34 startup JS/CSS URLs in
both encodings, with all 68 responses returning immutable cache HITs and matching
decoded hashes. Brotli transferred 449,002 bytes versus 462,002 for Zstandard:
13,000 bytes (2.81%) less. This measures response-body bytes, not an LCP reduction.
Images, fonts, source maps, API responses and the OTA host are outside this rule.

After the normal production apply, probe a current script and stylesheet with
`Accept-Encoding: br, zstd, gzip` and require `Content-Encoding: br`. Repeat with
Zstandard-only, gzip-only and identity requests; compare decoded SHA-256 and MIME
types, and confirm repeat cache HITs. Recheck both public landing pages. The
2.5-second LCP target still requires the production mobile measurement protocol.

### Public marketing contacts

When applied, `boardsesh:critical-marketing-email` disables Email Obfuscation for GET/HEAD
requests to `www.boardsesh.com/` and `/apps/kilter`. These pages already expose
their public contact addresses in Next's Flight data. Serving their original
contact markup avoids injecting Cloudflare's parser-blocking decoder and keeps
the contact details usable without JavaScript.

The rule uses the `http_config_settings` phase, with `set_config` and
`email_obfuscation: false`. It is a page override, rather than a zone setting.
The production apply on November 26, 2026 returned HTTP 403 on this phase's read,
before any writes. It requires **Zone → Config Rules → Edit**, also listed as
Config Settings Write in the [API permission table](https://developers.cloudflare.com/fundamentals/api/reference/permissions/).
Existing Transform Rules and Zone WAF scopes did not authorize it. Keep every
existing token permission when adding the new one.

During permission bootstrap, this phase is optional so other resources can
still deploy. The apply reports it as unreadable/unapplied, never fully
converged. The email decoder remains until a successful live apply is verified.
After the new scope has been confirmed, make the phase mandatory like the
other seven phases so a later permission loss fails loudly.

After production apply, allow existing HTML cache entries to expire. Check both
pages with JavaScript disabled: Home must retain its original `mailto:` contact
link, and Kilter must show its original plain-text contact address. The returned
documents must contain no email-decoder script or encoded email link. Confirm
repeat anonymous cache HITs, then rerun
the mobile LCP protocol. Removing a request does not by itself prove the
2.5-second target.

### OTA assets host

`ota-assets.boardsesh.com` is the custom domain on `boardsesh-ota-v3`. Two rules make it worth having, and both exist
because the Cloudflare defaults do not apply to these objects:

- **Cache rule** (`boardsesh:ota-assets-edge-cache`): the whole host is cache-eligible. Keys look like
  `{appId}/cas/<sha256>` with no file extension, so the default extension list skips them. The rule honours the
  origin header, and xprem uploads with `Cache-Control: max-age=31556926`.
- **Compression rule** (`boardsesh:ota-assets-compression`, phase `http_response_compression`): Brotli, then gzip.
  R2 stores every object as `application/octet-stream`, which Cloudflare does not compress on its own. Measured
  2026-10-05, the iOS Hermes bundle is 20.9 MB raw, 8.1 MB at gzip 6 and 7.2 MB at Brotli 5. The edge compresses
  on the fly at a level Cloudflare does not publish, so expect 7 to 8 MB. Whether a host-only rule compresses an
  `application/octet-stream` body at all is not stated in Cloudflare's docs; the gate in
  `docs/operations/mobile-ota-updates.md` → **Asset delivery from the edge** is what proves it.

The scope the compression phase needs is `Zone.Response Compression Edit`. The first apply on 2026-10-05 skipped
the phase because the production token lacked it; the scope was granted and the rule written the same day.
Measured from Sydney afterwards, the iOS bundle transferred at 7.94 MB for a Brotli request and 8.07 MB for gzip,
against 20.87 MB uncompressed, and both decoded to the stored SHA-256. The phase is no longer `optional`: a token
that loses the scope now fails `cf:apply`. A new phase can still be marked `optional` in
`infra/cloudflare/plan.ts` while its scope is rolled out, which turns an unreadable phase or a refused write into
a warning.

Anyone holding an object's URL can download it, production and `pr-*` preview bundles alike. That is accepted: the
bundle is the compiled form of this public repository. Never store anything in this bucket that is not an OTA asset.

### OTA source maps

`boardsesh-ota-sourcemaps` is private: no custom domain, no `r2.dev` URL. xprem writes one Hermes source map per
published update and platform under `sourcemaps/{appId}/<hash>.map`, plus an index beside it, and reads them back to
symbolicate Observe errors.

- **Why its own bucket.** xprem refuses to boot with source maps in a bucket that `CDN_BASE_URL` fronts, and
  `boardsesh-ota-v3` is exactly that. A map also carries the source with its comments, which the bundle does not.
- **Retention.** Lifecycle rule `boardsesh-ota-sourcemaps-35d` deletes objects under `sourcemaps/` after 35 days.
  Every publish stores a map, previews included, and the iOS map was 44 MB on 2026-10-10, so the bucket only grows
  without the rule. Keys carry no branch, so the rule cannot spare production maps.
- **What the 35 days cost.** The clock runs from the upload, not from the error. An update still running 35 days
  after it was published, typically the last OTA of an old binary, gets raw stack traces for any error xprem has
  not already symbolicated. Errors grouped before then keep their trace, which lives in ClickHouse. Measure the
  bucket after a week of uploads before changing the window: nothing expires for the first 35 days.
- **One credential, two buckets.** xprem takes a single S3 credential for both buckets. The OTA server's R2 token
  needs Object Read & Write on `boardsesh-ota-v3` and on `boardsesh-ota-sourcemaps`. Editing a token replaces all of
  its policies, so name both buckets in the same edit.
- **A new bucket takes two converges.** The first creates it, the second installs the lifecycle rule.

### Store creative media

`boardsesh-store-creatives` is public through `store-creatives.boardsesh.com`,
with `r2.dev` disabled. It holds only App Store review media and approved
physical-iPhone footage. The bucket is the privacy boundary; no user media or
credentials belong here. Lifecycle rule `boardsesh-store-creatives-candidates-30d`
expires `candidates/` after 30 days. `approved/` and `sources/live-activity/` are
kept. A new bucket needs two converges: creation/domain attachment, then lifecycle.

Marco creates an R2 Object Read & Write token restricted to this bucket. Store
its S3 credentials in the Production environment; do not reuse the infrastructure
token. Run these commands locally and paste each requested value at its prompt:

```sh
gh secret set STORE_CREATIVES_R2_AWS_ENDPOINT_URL --env Production
gh secret set STORE_CREATIVES_R2_AWS_ACCESS_KEY_ID --env Production
gh secret set STORE_CREATIVES_R2_AWS_SECRET_ACCESS_KEY --env Production
```

The endpoint is `https://<32-hex-account-id>.r2.cloudflarestorage.com`;
region is always `auto`, and the bucket comes from `creative-assets.json`.
`vp run cf:apply` previews the bucket/domain change; `vp run cf:apply -- --apply`
converges it. Run each twice for a new bucket, then verify there is no remaining
diff. See [the media contract](../marketing/app-store-creative-assets.md) for upload, promotion
and verified downloads. No GitHub release is used for creative media.

**R2 has two independent public access paths.** A custom domain and the managed `r2.dev` development URL can each
publish every object in a bucket. The config disables `r2.dev` for every declared bucket; production public buckets
use only their custom domain. `boardsesh-user-private` also declares `customDomain: null`.
The apply disables a drifted `r2.dev` URL automatically, but reports an unexpected custom domain as `BLOCKED`
instead of detaching a hostname during a routine converge. Buckets are created when absent and never deleted.

The private user bucket owns lifecycle rule `boardsesh-user-data-exports-14d`:
objects under `user-data-exports/` expire after 14 days. The tool preserves every
other lifecycle rule and refuses unreadable policies or conflicting ownership.
A successful lifecycle read with no `rules` field means an empty policy; denied
reads, explicit `null`, and malformed rules remain blocked and are logged. An
older bucket-wide rule with no prefix is normalized to an empty prefix before
merging, preserving its transitions.
A newly created bucket needs a second converge to install retention. See
[user-data-exports.md](../product/user-data-exports.md) for rollout and access expiry.

### Token scopes

R2 is **account**-scoped, unlike everything else here, so managing it needs two things the zone work does not:

- `CLOUDFLARE_ACCOUNT_ID` in the environment. Without it, R2 is skipped with a notice.
- `Zone.Transform Rules Edit` on `CLOUDFLARE_API_TOKEN`, for the Observe country
  request-header rule (`http_request_late_transform`) and assets CORS
  response-header rule (`http_response_headers_transform`). Without it the
  earlier phases still apply and this one 403s — the same partial-convergence
  shape as the WAF and rate-limit phases. **Editing a token replaces all of its
  policies, so re-add every existing scope in the same edit.**
- `Zone.Response Compression Edit` on `CLOUDFLARE_API_TOKEN`, for the OTA assets compression rule
  (`http_response_compression`). Without it `cf:apply` fails on this phase.
- `Account.Workers R2 Storage:Edit` on `CLOUDFLARE_API_TOKEN`. Without it, the R2 read fails authorization and is skipped with a warning — the zone config still applies.

R2 degrades to "skip and say so" when the account id or storage scope is absent.
The transform scope is required because Observe country attribution depends on
the request-header rule. Attaching a custom domain needs **both** the R2 scope
and zone access, because the call takes a `zoneId`: an R2-only token can create
the bucket but cannot resolve the zone.

> **Editing the token replaces ALL of its policies.** Re-add every existing scope in the same edit — the `Zone.*` list above and `Account.Cloudflare Pages Edit`. A rotation that granted only the zone scopes is what took `app.boardsesh.com` off the deploy train on 2026-08-25, and it presents as `Authentication error [code: 10000]` while `wrangler whoami` still succeeds.

### Reusable agent credential

The infrastructure credential is in the `Private` 1Password vault as
`Boardsesh agent infrastructure` (item ID `ulc6h2h3tgl6d7czo7l2zqkwmm`), in
its concealed `password` field. Use the secret reference
`op://Private/ulc6h2h3tgl6d7czo7l2zqkwmm/password` and capture the resolved
field directly for the authorized process; never print it or scan unrelated vault secrets.
Use the Boardsesh account scope and the `boardsesh.com` zone scope.

The infrastructure token needs the zone scopes above, `Workers R2 Storage Edit`
and `Cloudflare Pages Edit`. Add **Account > API Tokens > Edit** (the API
permission is `Account API Tokens Edit`) to provision account-owned bucket
credentials through `/accounts/<accountId>/tokens`.
User-level API Tokens Edit is unnecessary for this account-owned flow.
Cloudflare documents the distinction in
[Create tokens via API](https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/).

Give each runtime or CI publisher its own object read/write credential scoped
to its bucket. Keep the management token separate from those S3 credentials.
The agent token's creation does not rotate the existing Production token;
verify every required permission before an explicit CI rotation.

Cloudflare's [API MCP server](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/)
at `https://mcp.cloudflare.com/mcp` offers OAuth and selectable permissions for
interactive agents. CI and S3 publication still use their stored credentials.

## Observe country header

### Functional feature-flag country

The backend PostHog proxy reads only the `CF-IPCountry` country header supplied
by [Cloudflare IP Geolocation](https://developers.cloudflare.com/network/ip-geolocation/).
Keep the zone's IP Geolocation setting on; absent country fails closed as `XX`.
Flag requests forward no visitor IP, city, coordinates, or HTTP User-Agent to
PostHog. Only consented capture forwards the visitor IP, for GeoIP, and only
the `CF-Connecting-IP` authenticated by the [analytics origin proof](#analytics-origin-proof); see
[analytics consent](../analytics/analytics-consent.md#website-and-browser-app).

The backend accepts that header only when the socket peer is in Cloudflare's
published IPv4/IPv6 ranges, or a private reverse-proxy socket has a Cloudflare
address as the **last** `X-Forwarded-For` hop. Our hosted ingress appends the
peer address it observes; earlier entries are caller-controlled. Private peers
are trusted as ingress under that append contract. Other deployments must
preserve it or use direct Cloudflare peers; do not expose an appending-proxy-free
backend to untrusted private-network callers. A public direct-origin request,
including a forged country or earlier Cloudflare hop, resolves as `XX`.

Only `/flags/` and legacy `/decide/` JSON bodies are rewritten, with bounded gzip
decoding. Incoming GeoIP overrides are removed, `$geoip_country_code` is replaced,
and `geoip_disable: true` prevents PostHog from substituting the backend region.
Capture and replay bytes are unchanged. The static edge ranges in
`packages/backend/src/utils/flag-country.ts` come from
[Cloudflare IPv4](https://www.cloudflare.com/ips-v4/) and
[Cloudflare IPv6](https://www.cloudflare.com/ips-v6/); new ranges fail closed
until this list is updated. This preserves coarse region targeting, rather than
making IP geolocation an exact location guarantee.

### Web server country (`/support`)

The www `/support` page picks its default currency (USD in the US, AUD
elsewhere) from the same header. A Next.js server component cannot see its
socket peer, so it trusts `CF-IPCountry` only when the last `X-Forwarded-For`
hop, the one our ingress appends, is a Cloudflare address. The ranges and the
check live in `@boardsesh/consent/edge-country`, which the backend's
`flag-country.ts` imports too, so one list serves both. A direct-origin request
reads as no country. The contract is in
[production deploy](production-deploy.md#the-support-link-contract).

### Origin proof header (owner-managed)

A Cloudflare last hop proves only that a request crossed some Cloudflare edge.
A Worker on any account can fetch the web's Railway domain from inside
Cloudflare's ranges and set its own `CF-Connecting-IP`. The web's auth limiters
therefore trust `CF-Connecting-IP` only with `X-Boardsesh-Origin-Proof`, which a
request-header transform on this zone sets on `www` requests whose path contains
`/api/auth/`, locale-prefixed ones included (#7766).
Railway can append a proxy after Cloudflare. The www auth handlers verify the
dedicated proof independently of the forwarding chain before accepting a
visitor. Never use an earlier hop to identify the visitor. See
[Cloudflare request headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip)
for how Workers affect the reported address.
The value is a secret, so the rule is not in `infra/cloudflare/config.ts`; it is
created by hand, and `vp run cf:apply` leaves rules it does not declare alone.
The rule, the matching Railway variable `CLOUDFLARE_ORIGIN_PROOF_SECRET` and the
order to set them, and the `_NEXT` variable for rotation, are in
[password delegation](../auth/better-auth-web-password-delegation.md#turning-on-the-origin-proof).

### Analytics origin proof

Analytics capture has a separate trust boundary from feature-flag country,
GraphQL consent geography, and auth rate limiting. Production observations on
2026-11-20 showed a `::ffff:100.64.0.x` socket and an XFF chain of
`<Cloudflare edge>, <public Railway edge>`. Neither adding CGNAT to private
ranges nor trusting an earlier Cloudflare-looking hop safely authenticates the
visitor. The PostHog proxy instead verifies an own-zone proof, scoped to
`ws.boardsesh.com/api/posthog/`, before accepting `CF-Connecting-IP`.

Use a **separate backend secret**, not the web authentication proof. The backend
accepts `POSTHOG_ORIGIN_PROOF_SECRET` and `POSTHOG_ORIGIN_PROOF_SECRET_NEXT`, each
at least 32 UTF-8 bytes after trimming. Verification is constant-time over
SHA-256 digests and compares both configured secrets. Missing, short or invalid
proofs fail closed. The generic edge/auth helpers retain their existing policy.

Rollout order (the backend service is inventory-only in `infra/railway/config.ts`):

1. Deploy the backend proxy fix and Sentry proof-header redaction first. All
   unverified events then have unknown location, instead of the server's US
   location. **Do not enable the transform on the old backend:** Sentry's
   `sendDefaultPii: false` alone does not redact this custom secret header.
2. Generate a distinct cryptographically random secret of at least 32 bytes.
   Set `POSTHOG_ORIGIN_PROOF_SECRET` on `boardsesh-backend` and deploy it. Do not
   commit or log the value. This variable is required for visitor GeoIP, not for
   accepting events.
3. Add an owner-managed request-header transform with expression
   `(http.host eq "ws.boardsesh.com" and starts_with(http.request.uri.path, "/api/posthog/"))`.
   **Set/overwrite** `X-Boardsesh-Origin-Proof` to that secret; never append it.
   Keep this secret-bearing rule out of `infra/cloudflare/config.ts`, as with
   the web proof rule. `cf:apply` preserves undeclared rules.
4. Verify consented capture logs `visitorIpForwarded: true`, while anonymous
   capture, missing/wrong proofs, flags and config log `false`. Inspect a new
   consented event's country against the test device's network; anonymous
   events must have no inferred country/city. VPNs can legitimately change IP
   geolocation. Existing person and historical event locations are not repaired.
5. Rotate by setting `_NEXT` and deploying before changing the transform. Then
   promote that secret to the primary and unset `_NEXT`. To disable visitor
   GeoIP, unset both backend secrets and redeploy; events still ingest with
   unknown location. Keep Sentry redaction in place while the rule exists.

The proxy never forwards the proof upstream. It sends the unspecified
`X-Forwarded-For: 0.0.0.0` whenever there is no consented, verified public visitor
IP. Omitting XFF reintroduces server GeoIP; the `ip=0` query parameter did not
prevent it in the live ingestion probe. JSON and gzip capture/replay bodies
remain byte-for-byte intact. Only flag bodies retain the existing bounded
rewrite and `geoip_disable: true` behavior.

### Consent province header

Quebec consent prompting uses a trusted coarse province code. The declared
`boardsesh:consent-region-header` request transform matches only Canadian
`/graphql` requests on `ws.boardsesh.com` and sets
`X-Boardsesh-Region-Code` from Cloudflare's
[`ip.src.region_code`](https://developers.cloudflare.com/ruleset-engine/rules-language/fields/reference/ip.src.region_code/).
An empty/undefined expression removes the header, clearing caller input too.

Cloudflare [forbids setting `cf-*` headers in request transforms](https://developers.cloudflare.com/rules/transform/request-header-modification/#important-remarks),
so the narrow custom header avoids enabling the broader city/coordinate managed
transform. The backend ignores optional `CF-Region-Code` entirely because its
[visitor-location managed transform](https://developers.cloudflare.com/rules/transform/managed-transforms/reference/)
is not part of this contract; a trusted CF hop alone does not prove optional
headers were overwritten. It ignores the custom header unless the trusted CF hop, exact GraphQL route/host,
and `BOARDSESH_TRUST_EDGE_REGION_HEADER=true` are all present.

Deploy order: apply and verify the edge overwrite/remove rule first, then enable
`BOARDSESH_TRUST_EDGE_REGION_HEADER=true` on the backend. Leave it unset/false
until the rule is live; changing the backend first would trust caller input.
Before that, missing or unknown Canadian province prompts, so Quebec stays
covered. The decision reads no city or coordinates and stores neither code.

### Observe telemetry

The `http_request_late_transform` phase carries one host-scoped rule for
`updates.boardsesh.com`. It overwrites `X-Geo-Country` with Cloudflare's
`ip.src.country` value before the request reaches xprem. Transform Rules and
the country field are available on the zone's Free plan, so this needs no
GeoIP provider account or database download.

Railway pins xprem to this one header with `TRUST_GEOIP_HEADERS=true` and
`GEOIP_HEADER_COUNTRY=X-Geo-Country`. Apply Cloudflare first, then Railway; the
reverse order creates a window where clients can supply the trusted field.
The generated Railway origin remains public, so a direct caller can still forge
country telemetry. Treat it only as aggregate Observe metadata, never as an
authorization or compliance input.

## assets.boardsesh.com R2 cutover

The desired state attaches `assets.boardsesh.com` to `boardsesh-static-assets`
and leaves its DNS record to R2. The legacy Tigris CNAME is absent from
`dnsRecords`, so later converges cannot restore it. Public URLs stay unchanged.
The cache and unconditional CORS response-header rules cover both the live
and staging domains.

**Live cutover accepted October 4, 2026:** the domain is active on R2, all 426
historical objects passed full integrity verification, all 421 current public
catalog objects passed verification, and all five `STATIC_ASSETS_*` Production
credentials target R2. The cutover configuration is merged; its dry run reports
no drift. Follow [the complete runbook](static-assets.md#cutover) and
[the acceptance record](r2-migration-2026-10.md#static-assets-accepted).
Production Deploy must remain frozen until the separate OTA/native acceptance gates
pass; it is also an OTA publisher.

Retain the Tigris bucket, credentials and staging domain. If R2 has accepted new
writes, reverse-copy and verify those hashes before routing back to Tigris.
Reintroduce the DNS-only record below only in an explicit rollback change;
never proxy a Tigris custom domain.

### Retained Next.js build assets

The earlier compatibility release generated URLs on `assets.boardsesh.com`.
Current www HTML uses same-origin Next asset URLs. A request to
`www.boardsesh.com/_next/static/` for a file from another build can redirect to
its retained CDN copy. These files are public. The request-header rule
removes `Cookie`, `Authorization` and `Referer` before forwarding requests under
`/_next/static/` to the www, assets and assets-r2 origins. A redirect can
trigger a second browser request carrying domain cookies or a private referring
page, so the rule covers the destination as well.

On these three hosts, a cache rule applies to GET and HEAD under `/_next/static/`
(it also covers the [web app manifest](#site-icon-and-web-app-manifest) of www).
It respects origin headers for immutable files and the no-store redirect for a
file missing from the current image. It runs after the general assets rule and
sets the edge TTL to `-1` for HTTP 400–599 so a failed fetch can be retried
immediately. Requests under `/static/v1/` use the general catalogue policy.

### Historical Tigris routing and rollback

Before the cutover, `vp run cf:apply` managed this complete DNS record. An
explicit rollback change must reintroduce it into `dnsRecords` before the tool
can create or maintain it again:

```text
assets.boardsesh.com CNAME boardsesh-static-assets.t3.tigrisbucket.io
TTL: automatic (Cloudflare API value 1)
Proxy status: DNS only
CNAME flattening: disabled
```

Keep it DNS-only. Tigris terminates TLS and serves the public objects globally;
putting Cloudflare's proxy in front would add a second CDN/TLS layer and obscure
the CNAME Tigris uses to verify the custom domain. The declared Cloudflare cache rule takes effect when R2 owns the hostname.

The apply also disables per-record CNAME flattening. It reads the zone DNS
settings and fails closed if **Flatten all CNAMEs** is enabled, because that
zone-wide option overrides the record and prevents Tigris from seeing the
literal verification target. Turn that option off in Cloudflare DNS settings;
do not bypass this guard.

One-time setup order:

1. In Tigris, create/configure the dedicated `boardsesh-static-assets` bucket,
   public reads, CORS, CI access key, and deletion protection as documented in
   [static-assets.md](static-assets.md).
2. Register `assets.boardsesh.com` as that bucket's custom domain in Tigris.
3. Apply an explicit rollback state that declares the DNS-only CNAME.
   That state creates the record if absent and corrects its target, type,
   TTL, or proxy status if they drift.
4. Wait for Tigris to report the custom domain and certificate active, then run
   the verification commands below before publishing the first catalog.

## pgdr.boardsesh.com, the DR standby's route to the primary

The homelab PostgreSQL DR standby reaches the production primary through this
name. `vp run cf:apply` creates and maintains the complete record:

```text
pgdr.boardsesh.com CNAME iriguchi.proxy.rlwy.net
TTL: automatic (Cloudflare API value 1)
Proxy status: DNS only
CNAME flattening: disabled
```

**Keep it DNS-only.** This carries the PostgreSQL wire protocol on a high port.
Cloudflare's proxy handles neither raw TCP nor a non-HTTP port, so orange-clouding
this record stops replication outright rather than degrading it.

The record exists so the standby can verify a certificate against a name we
control. Railway allocates a random high port for a TCP proxy and can reassign
the proxy hostname; a certificate issued for `*.proxy.rlwy.net` would be an
identity claim over a name someone else administers, and would need reissuing
whenever Railway moved it. With this record in front, that becomes a DNS edit.

Two things this record does **not** do. It does not terminate TLS — the primary
presents its own certificate end-to-end and the standby checks it with
`sslmode=verify-full` against this name, so the record is pure indirection. And
it cannot carry the port: DNS has no field for one, so the port lives in the
standby's `primary_conninfo`. If Railway ever recreates the proxy, the new port
is a reviewed change in the ansible role plus a pgpass remint, not a DNS edit.

The standby side, including the certificate contract, is
`docs/BOARDSESH_POSTGRES_DR.md` in `blackheathdc-ansible`.

Verify:

```bash
dig +short pgdr.boardsesh.com            # expect the Railway proxy address
openssl s_client -starttls postgres -connect pgdr.boardsesh.com:17963 \
  -CAfile <ca.crt> -verify_hostname pgdr.boardsesh.com -verify_return_error </dev/null
```

`-verify_return_error` is not optional if you act on the exit status. Without it
`s_client` prints the verification failure and still exits 0 — measured against
this endpoint: an untrusted chain reports `Verify return code: 18` and exits 0,
and a hostname mismatch exits 0 too. With the flag both exit 1.

## api.boardsesh.com, the partner API host

The partner API host (#6981). `API_HOSTNAME` in `infra/cloudflare/config.ts` names it, and `dnsRecords` holds it as a
fully managed proxied CNAME to `API_RAILWAY_CNAME_TARGET`, the target Railway printed when the owner registered the
custom domain on `boardsesh-backend` on 2026-11-17.

The backend already guards the name. For `Host: api.boardsesh.com` it answers `GET /health` and returns 404 for every
other request, and it refuses WebSocket upgrades (`packages/backend/src/handlers/api-host.ts`). The partner OAuth routes
(`handlers/partner-auth.ts`) and the `/v1` API (`handlers/public-api/router.ts`) are the only additions, served ahead of
that filter, and only when `PARTNER_OAUTH_MODE` is not `off`. See
[Routes and the mode switch](../integrations/integration-platform.md#routes-and-the-mode-switch).

How it was turned on, and how to redo it after re-registering the domain:

1. Add `api.boardsesh.com` as a custom domain on the backend service in Railway. Railway prints the CNAME target.
2. Add Railway's ownership proof to `dnsRecords` as a `management: 'full'`, `type: 'TXT'`, `ttl: 1`,
   `proxied: false` entry named `_railway-verify.api.boardsesh.com`, with the bare `railway-verify=…` value as
   `content`. List it before the CNAME so one apply creates the proof first. Adding the same record by hand in the
   dashboard first is fine and gets Railway verifying sooner: the apply then reports no drift. Until Railway shows
   `verified: true` its edge answers `Application not found` for the host. See "Railway custom-domain verification"
   in `docs/operations/production-deploy.md`.
3. Add a `management: 'full'`, `type: 'CNAME'`, `ttl: 1`, `proxied: true` entry for `API_HOSTNAME` to `dnsRecords`,
   with that target as `content`, and no `settings` block (same as `www` below).
4. Merge. `deploy-cloudflare` creates both records.

To roll back, remove the entry and delete the CNAME in the dashboard: the tool never deletes DNS records. Keep the TXT
record.

Verify:

```bash
curl -si https://api.boardsesh.com/health | head -1      # expect 200
curl -si https://api.boardsesh.com/graphql | head -1     # expect 404
```

### Partner climb image cache rule

The `boardsesh:og-edge-cache` rule (`http_request_cache_settings`) matches share cards on `ws.boardsesh.com`
and `api.boardsesh.com/v1/images/*`. The latter are the climb image URLs `GET /v1/logbook/images` mints
([partner-api.md, "Climb images"](../integrations/partner-api.md#climb-images)). They carry no bearer token, and the
same image for the same app on the same day is the same URL. The rule has `edge_ttl: bypass_by_default` and
`browser_ttl: respect_origin`, so the origin decides:

- an image answers `Cache-Control: public, max-age=N, s-maxage=N`, where N is what the URL has left before it expires,
  and never more than 86,400 seconds (a day). It is never `immutable`;
- every error (404 for a withdrawn climb or a suspended app, 410 for an expired URL, 429, 503) answers `no-store`, so
  the edge keeps none of them.

A withdrawn climb or a suspended app therefore stops being served from the edge within a day. To stop it sooner,
purge `https://api.boardsesh.com/v1/images/` by prefix in the dashboard. Nothing else on the API host is cache
eligible; `scripts/cloudflare-apply.test.ts` checks that no other managed rule names the host.

The two paths share one rule because they use identical cache settings. This keeps the nine managed rules and the
dashboard rule within the Free plan's ten slots. If the standalone partner-image rule was already created,
`cf:apply` replaces it in the same phase write that ensures the shared rule is active. The preflight counts the
resulting rules against the live plan before any writes.

Verify once the `partner-climb-images` flag is on (take a URL from a real mint response):

```bash
curl -sI "$IMAGE_URL" | grep -iE '^(HTTP|cf-cache-status|cache-control)'   # first MISS, then HIT
```

### Partner API flood rule

The backend limits each app, connection and address (`handlers/partner-auth.ts`, `handlers/public-api/router.ts`),
but every request it refuses still costs the `boardsesh-backend` process that also serves `ws.boardsesh.com`. This
rule refuses a flood from one address at Cloudflare, before it reaches Railway. It is not a stage D gate: the
backend's per-address and per-app limits are the launch protection. Partner traffic was about 1,300 requests a week
when this was written, so revisit the rule after the first single-source flood.

**Status: declared, held back.** The zone is on the Free plan. Free allows 1 rate-limit rule, which the climb-view
rule holds, and 5 WAF custom rules, all in use. The flood rule is a second rate-limit rule, so it needs Pro: 2
rate-limit rules and 20 custom rules, USD 20 a month billed yearly or 25 billed monthly (Cloudflare's list price on
2026-12-02). `MINIMUM_PLAN_BY_RULE` in `infra/cloudflare/config.ts` holds it back while `CLOUDFLARE_ZONE_PLAN` is
`'free'`, and every `cf:apply` run lists it as withheld.

| Rule | What it does |
| --- | --- |
| `boardsesh:partner-api-flood` (rate limit) | Counts every request to `api.boardsesh.com` per client address per Cloudflare data centre (`ip.src`, `cf.colo.id`). Past 15,000 in 60 seconds the address gets Cloudflare's `429` on the whole host for 60 seconds, then is counted afresh |
| `boardsesh:partner-api-flood-exempt` (WAF custom rule, first in its phase) | **Not declared today.** It exists only once `PARTNER_API_FLOOD_EXEMPT_ADDRESSES` or `PARTNER_API_FLOOD_EXEMPT_WORKER_ZONES` has an entry, and then needs Pro too. It skips the rate-limit phase, and nothing else, for listed partner servers and listed partner Worker zones on the API host |

**Why 15,000 a minute.** The backend's limits all count per minute:

| Backend limit | Per minute |
| --- | --- |
| One app's `/v1` calls (`API_PER_APP`) | 6,000 |
| Refresh per app per address (`REFRESH_PER_APP_AND_IP`) | 600 |
| Code exchange per app per address (`TOKEN_PER_APP_AND_IP`) | 60 |
| Body reads per address (`BODY_READS_PER_IP`), the largest per-address limit | 1,200 |
| Failed token lookups per address (`INVALID_TOKENS_PER_IP`) | 600 |

One app at its whole budget from one server is 6,660 a minute. The rule refuses only an address carrying more than
two apps' full budgets (13,320), and it is 12.5 times the largest per-address limit. It is not a ceiling the backend
shares: three apps at full budget behind one address (19,980 a minute) are within every backend limit and would be
blocked here. One machine sending 5,000 requests a second (300,000 a minute) crosses 15,000 in 3 seconds and is
then blocked for 60, so roughly 15,000 a minute, roughly 5%, reaches Railway. `scripts/cloudflare-apply.test.ts`
reads those backend constants from source and fails if the threshold drops below two full apps or ten times the
largest per-address limit.

**Who it leaves alone.**

- **Server-to-server partners.** A rate limit looks at nothing but the count. No browser signal, cookie or
  challenge is involved; `block` was chosen because an API client cannot run a challenge.
- **Bulk logbook bootstrap.** It is bounded first by 120 requests per connection per minute and by the `/v1` lanes
  (16 places per address), which answer `503` long before an address reaches 15,000.

**Cloudflare Workers are counted together.** Every Worker on every Cloudflare account reaches us from
`2a06:98c0:3600::103`. Exempting that address would let any Worker anywhere skip the rule, so it is not exempt.
Without an exemption, all Workers in one data centre share one 15,000-a-minute counter, and one junk Worker can get
every Worker-hosted partner there blocked for a minute. The backend still limits each Worker zone separately
(#7403, #7404). When a Worker-hosted partner appears, add its zone to `PARTNER_API_FLOOD_EXEMPT_WORKER_ZONES`. The
rule then matches `ip.src eq 2a06:98c0:3600::103 and cf.worker.upstream_zone in {...}`:

- **Why not the `CF-Worker` header**, which the backend reads: Cloudflare documents that custom rules run before it
  adds that header, so a rule on it never matches, and points to the `cf.worker.upstream_zone` field instead
  ([HTTP headers reference](https://developers.cloudflare.com/fundamentals/reference/http-headers/), read
  2026-12-03). The field carries no plan label in Cloudflare's field reference.
- **What could be verified:** the field is set by Cloudflare, not sent by the client, and the rule also requires the
  Worker address, so a client that is not a Worker cannot match it. **Not verified:** whether someone else's Worker
  can run under a zone name a partner uses, and the field's value on a live cross-zone request.

**Any exemption skips every rate-limit rule on the API host.** A skip of the `http_ratelimit` phase is not scoped to
one rule: an exempt partner also skips any rate-limit rule added to `api.boardsesh.com` later. A test lists the
API-host rate-limit rules, so adding one forces that decision.

**What it does not stop.** Many addresses that each send a little. 18 separate /48s each keeping one request
waiting fill the shared `/v1` lane at a few requests a second each, far below any per-address threshold. Counting
by network (ASN) needs Enterprise Advanced Rate Limiting. A Worker-borne flood is only held to the shared Worker
counter here. Cloudflare does not document whether its IP counter groups an IPv6 client by /64 or counts each
address; if each address, one host with a /64 can spread a flood over many counters. Not verified.

**What a partner sees when it fires.** `429` with Cloudflare's own body, not the API's JSON error, and no
`Boardsesh-Request-Id`; the response does carry `cf-ray`. Whether it carries `Retry-After` is not documented; the
client in [partner-api.md](../integrations/partner-api.md) falls back to exponential backoff without one.

#### Turning it on

1. The owner moves `boardsesh.com` to Pro in the Cloudflare dashboard. The next `deploy-cloudflare` run logs
   `The zone is on the pro plan, which has room for 1 withheld rule(s)` and changes nothing else.
2. A PR changes the one line `CLOUDFLARE_ZONE_PLAN = 'pro'`; the tests derive their expectations from it. Its merge
   writes the flood rule with one PUT to the rate-limit phase. The token's existing **Zone > Zone WAF > Edit**
   covers it.
3. Check: the deploy log shows `Plan: pro` and no withheld rules; Security → WAF lists the rule;
   `curl -sS -o /dev/null -w '%{http_code}\n' https://api.boardsesh.com/health` prints `200`.

`cf:apply` stops before its first write in two cases. The first is `CLOUDFLARE_ZONE_PLAN` naming a dearer plan than
the zone is on. The second is a capped phase (cache, custom, or rate-limit rules) that would exceed the live plan's quota
once dashboard rules are counted with ours. Phases are written one at a time, so failing later would leave the zone
half converged.

Running the rule on Free instead would mean deleting the climb-view rate limit in the dashboard (the tool never
deletes rules) and dropping the period and the mitigation to Free's 10 seconds (2,500 per 10 seconds). A partner
exemption would need a sixth custom rule, which Free does not have.

#### Loosening it, and turning it off

- **For one partner server:** add its egress address or prefix (`203.0.113.7`, `2001:db8:1234::/48`) to
  `PARTNER_API_FLOOD_EXEMPT_ADDRESSES`, with a comment naming the app and the date.
- **For one Worker-hosted partner:** add the zone that owns its Worker to `PARTNER_API_FLOOD_EXEMPT_WORKER_ZONES`,
  same comment. Either list's first entry declares the exemption rule, a custom-rule slot.
- **For everyone:** raise `PARTNER_API_FLOOD_REQUESTS_PER_MINUTE`.
- **Off:** `enabled: false` on the rate-limit rule, then merge. A dashboard toggle is reverted by the next apply.

The backend's per-app limits still apply to an exempt partner.

#### Reading whether it fired

Blocked requests never reach Railway, so the backend logs nothing for them. In the dashboard: Security → Events
(Security Analytics on the newer dashboard), filter host `api.boardsesh.com` and source "Rate limiting rules"; the
rule name is `boardsesh:partner-api-flood`. A partner reporting `429`s that have no `Boardsesh-Request-Id` and no
matching backend log line hit this rule, not the backend's limits.

## www.boardsesh.com DNS, and the origin flip

`www.boardsesh.com` is a proxied CNAME to the Railway `boardsesh-web` service
(#4655, epic #4648), fully managed by the repo:

```ts
{
  management: 'full',
  name: WWW_HOSTNAME,
  type: 'CNAME',
  content: 'nefrfe3c.up.railway.app',
  ttl: 1,
  proxied: true,
}
```

It started life as `management: 'proxied-only'` — same boundary as `ws`, target
left to the dashboard. A proxied record answers with Cloudflare anycast
addresses, so that target was not readable from outside the dashboard (`dig`
included); that was the point — it let this entry land as a reviewable no-op
before the flip PR took ownership of `type`/`content`/`ttl` too and PATCHed the
record from the Vercel CNAME onto the Railway target above.

### Flipping www to a new origin

This is the general playbook for pointing www at a new origin. #4655
(2026-09-01) exercised it once, moving www from Vercel to Railway; follow the
same steps for any future origin change.

Follow the [hosting migration compatibility requirements](production-deploy.md#hosting-migration-compatibility).
Verify the replacement origin directly before changing DNS, and preserve current
authentication, canonical URLs and rollback readiness. The former
`WEB_DEPLOY_TARGETS=vercel,railway` dual-deployer has been retired; it is not a
prerequisite that can be re-enabled for a future move.

1. In Railway, add `www.boardsesh.com` as a custom domain on the `web` service.
   Railway prints the CNAME target to point at — a per-service hostname like
   `<something>.up.railway.app`. That printed value is the only source of truth
   for it; it is not derivable from the service name.
2. Change the one entry in `infra/cloudflare/config.ts` to take ownership of the
   target:

   ```ts
   {
     management: 'full',
     name: WWW_HOSTNAME,
     type: 'CNAME',
     content: '<the target Railway printed in step 1>',
     ttl: 1,
     proxied: true,
   }
   ```

   No `settings` block. Cloudflare always flattens a **proxied** CNAME (the
   public answer is its own anycast address), so `flatten_cname` is not a field
   we own on this record — unlike the historical DNS-only Tigris `assets` CNAME,
   where the literal answer had to stay visible for Tigris to verify it. For the same reason the
   zone-wide "Flatten all CNAMEs" guard does not apply to www; a test pins that.

3. Update the two places in `scripts/cloudflare-apply.test.ts` that pin today's
   state: the shape assertion in `www.boardsesh.com under Cloudflare management`,
   and `liveWwwDnsRecord()`'s `content` (it stands in for the live record, so it
   becomes the Railway target). Nothing else needs touching — the tests fail
   loudly if you miss one.
4. Merge. `deploy-cloudflare` PATCHes the record on the way through. Traffic
   moves as Cloudflare's edge picks up the new origin — there is no public TTL
   to wait out, because the record is proxied and the public answer never
   changes.

**Rollback is `git revert` of that PR.** Reverting restores the Vercel target in
`content` and the next apply PATCHes it straight back. Vercel keeps deploying
every commit through the seven-day dual window, so the rollback origin is warm;
after the scrub step decommissions the Vercel project, this rollback is gone and
the fix is forward-only.

Zone SSL is already `strict`, so nothing about the flip is held back by the
SSL gate — but the Railway `web` service must serve a publicly-trusted cert for
`www.boardsesh.com` before the flip, exactly as `ws` does. Check it with the
`openssl s_client -servername` recipe in [CI auto-apply](#ci-auto-apply).

## boardsesh.com (the apex) → www

The apex is repo-managed and **originless**: it exists only so Cloudflare
terminates the request and answers it with a redirect.

```text
boardsesh.com A 192.0.2.0
TTL: automatic (Cloudflare API value 1)
Proxy status: Proxied  ← load-bearing
```

`192.0.2.0` is one of the two reserved addresses Cloudflare documents for a
proxied record with no origin behind it (the other is `100::`, an AAAA). It is
RFC 5737 TEST-NET-1, reserved for documentation and guaranteed never to be
routed, so a packet that somehow escaped the proxy goes nowhere real — which is
not true of an address picked at random.

**The A form is deliberate, and it is not about IP version.** The apex already
exists as a DNS-only `A` record to Vercel (`76.76.21.21`), so declaring an `A`
makes the apply an in-place update of that record: content and the proxied flag,
nothing else. Declaring the `AAAA` placeholder instead would make the apply
change the record's *type*, which either lands a second record beside the A —
split-brain, where some resolvers reach Vercel unproxied while others reach
Cloudflare — or depends on the API accepting a type change in place. Neither is
something to discover during a production apply.

**Never grey-cloud this record.** DNS-only, the apex resolves to an unroutable
address with nothing in front of it and boardsesh.com goes dark.

If the apex ever ends up holding **both** an A and an AAAA record, the apply
**fails loudly before it mutates anything**: the live-state read refuses to pick
one of two address records at the same name, and it runs before any write. Fix
the duplicate in the dashboard, then re-run.

The redirect itself is one rule in the `http_request_dynamic_redirect` phase
(Cloudflare calls these Single Redirects, or Redirect Rules in the dashboard):

| Field                  | Value                                                     |
| ---------------------- | --------------------------------------------------------- |
| Description marker     | `boardsesh:apex-to-www`                                    |
| Expression             | `http.host eq "boardsesh.com"`                             |
| Action                 | `redirect`, status `301`                                   |
| Target URL (dynamic)   | `concat("https://www.boardsesh.com", http.request.uri.path)` |
| Preserve query string  | on                                                         |

`preserve_query_string` is what carries `?a=1`, so the expression only rebuilds
the path — the simplest shape that keeps both. It is also the only shape
available: Cloudflare's rules language has no ternary operator, so assembling
the query string inside the expression is not possible. `target_url` is either
`{ value }` for a fixed destination or `{ expression }` for a computed one; a
rule carrying both is rejected.

`http.host` is the request's Host header, so the rule matches the apex and
nothing else on the zone — `www`, `ws`, `assets`, `app` and `updates` all keep
serving themselves.

**Once this applies, Vercel is out of the apex path.** The apex used to be a
DNS-only `A` record to `76.76.21.21` and Vercel served the apex → www 308. The
record now points at Cloudflare, so the redirect is answered at the edge, it is
a 301 rather than a 308, and it keeps working after the Vercel project is
decommissioned in the scrub step of the cut-over.

Verify after the merge:

```bash
curl -sI 'https://boardsesh.com/kilter/8/25/15,17/40/view/abc?utm_source=x' |
  grep -iE '^(HTTP|location|cf-ray)'
```

Expect `HTTP/2 301`, a `location:` of
`https://www.boardsesh.com/kilter/8/25/15,17/40/view/abc?utm_source=x`, and a
`cf-ray` header (which is what proves Cloudflare answered rather than an origin).

**If the token lacks `Zone.Single Redirect Edit`,** `deploy-cloudflare` 403s on
this phase and this phase only. The cache, WAF and rate-limit phases apply
normally, so the failure mode is a half-converged zone: the apex record flips to
the originless address while nothing is there to redirect it, and the apex
serves Cloudflare's error page until the scope is added and the job re-run.
**Add the scope before merging.** If it happens anyway, add the scope and re-run
`Actions → Production Deploy → Run workflow`, or roll back by reverting the
commit (which restores the Vercel `A` record on the next apply).

## ws.boardsesh.com edge caching (OG and board images)

`ws.boardsesh.com` is a single-region Railway origin; distant clients (and the
iOS share sheet, which fetches previews from the sender's phone) pay full RTT
per image. Fronting it with Cloudflare edge-caches the immutable og responses
globally.

The zone config is managed from the repo — not dashboard clicks — by
`scripts/cloudflare-apply.ts` (registered as `vp run cf:apply`). The desired
state is declared in `infra/cloudflare/config.ts`; the script diffs it against
the live zone and, with `--apply`, converges only the delta (idempotent, so a
second run is a no-op).

What it manages (and nothing else on the zone):

- **DNS** — records with different ownership boundaries:
  - `ws` and `www`: only the proxied flag → orange cloud. Their target/type/content
    are not managed and the records must already exist.
  - `assets`: R2 owns the live custom-domain record. It is absent from
    `dnsRecords`; the historical Tigris DNS-only record above is restored only
    by a separately verified rollback change.
  - the apex `boardsesh.com`: the full proxied, originless `A 192.0.2.0` shape
    shown above, so the redirect rule can answer it.

  The lookup is by name, and Cloudflare's list endpoint returns every record type
  at that name. For an address record only `A`, `AAAA` and `CNAME` are considered, so the MX, TXT and
  CAA records a hostname (especially the apex) carries alongside its address
  record do not make it look ambiguous. A declared `TXT` record (Railway's `_railway-verify.<host>` proof) is matched
  against TXT records only, and its content is compared without the double quotes Cloudflare stores. Two _address_ records at one name still
  fail closed: that is a real conflict and the tool must not pick one.
- **Cache** — two rules in the `http_request_cache_settings` phase, one for
  `(http.host eq "ws.boardsesh.com" and starts_with(http.request.uri.path, "/og/"))`
  and one for the exact board-render paths `/render/board` and
  `/api/internal/board-render` on `ws.boardsesh.com`. The compatibility path is
  still emitted by released Live Activity binaries.
  Both make successful responses eligible for cache, with edge TTL
  "use cache-control if present, bypass if not"
  so error responses (400/429/503 — sent without Cache-Control) are never
  edge-cached, and browser TTL "respect origin" (successful responses are `immutable`,
  1y). Every other rule already in that phase is preserved verbatim (the tool
  finds its own rule by a stable description marker and touches only that one),
  so `/graphql`, REST, and WebSocket upgrades keep bypassing cache.
- **Redirect** — one rule in the `http_request_dynamic_redirect` phase sending
  the apex to www with a 301, path and query preserved. Foreign rules in that
  phase are preserved verbatim, same as every other phase.
- **SSL** — asserts the zone SSL/TLS mode is `strict` (Full (strict); Flexible
  causes redirect loops with Railway). If the zone-wide mode is weaker the tool
  **reports it but does not change it** — the setting affects every hostname on
  `boardsesh.com`. Pass `--allow-zone-ssl` to opt into setting it.

Code prerequisite (shipped): the og rate limiter prefers `CF-Connecting-IP`, so
per-client buckets survive the proxy hop.

## www.boardsesh.com crawl cost controls (#4650)

Measured against production on 2026-08-25 with the Vercel MCP:

|                                    | per day          |
| ---------------------------------- | ---------------- |
| Vercel function invocations        | ~442,600         |
| — `/api/internal/board-render`     | ~215,600 (48.7%) |
| — climb view `…/view/[climb_uuid]` | ~203,900 (46.1%) |
| — `/setter/[setter_username]`      | ~15,900 (3.6%)   |
| — the other 48 routes combined     | ~7,100 (1.6%)    |
| Homepage `/`                       | ~2,000           |

Two routes are 94% of all compute, against a published sitemap of only ~60k climb
URLs and ~2,000 homepage hits. That shape is a crawl, not an audience.

> **Reading the numbers yourself:** `get_runtime_logs` with `since: 24h` is
> silently truncated — it reports 249,960 where the 6 h window × 4 gives 442,564
> and the 30 min window × 48 gives 535,632. The two short windows agree with each
> other and the 24 h one does not. Derive daily rates from a 6 h or 30 min window
> and scale, or you will under-report by ~2×.

Additional policies are managed the same way (declared in
`infra/cloudflare/config.ts`, converged by `vp run cf:apply`):

- **Legacy www board-render cache rule** — `http_request_cache_settings`, expression
  `(http.host eq "www.boardsesh.com" and starts_with(http.request.uri.path, "/api/internal/board-render"))`.
  This path is retained for released ESP32 firmware, iOS Live Activities, and
  already-crawled URLs. Next.js now externally rewrites it to
  `https://ws.boardsesh.com/render/board`, so it no longer invokes a Vercel
  function. The backend sends `cache-control: public, max-age=31536000, immutable`
  and a matching `CDN-Cache-Control`, but **Cloudflare caches by file extension
  by default** and this path has none, so it measured `cf-cache-status: DYNAMIC`
  while `/_next/static/*.js` on the same zone was a `HIT`. Every image byte was
  transiting Cloudflare to Vercel (~54 GB/day). Keeping the rule protects old
  URLs and makes a Vercel Instant Rollback safe.

  Both hosts are behind Cloudflare, so the rewrite must not pass on the visitor's
  `CF-Connecting-IP`: Cloudflare answers such a request with a 403 (error 1000,
  "DNS points to prohibited IP"). A `next.config.mjs` rewrite cannot drop request
  headers, so `packages/web/middleware.ts` also runs on `/api/internal/board-render`
  and `/api/internal/board-geometry` and removes them
  (`app/lib/cloudflare-request-headers.ts`). Any new rewrite from www to
  `ws.boardsesh.com` needs the same. The backend then counts www callers under the
  web server's address, so they share one limit of 120 uncached renders a minute.
  In the 30 days to 2026-12-26 this path had at most 86 requests a day, mostly
  Bingbot. Released iPhone Live Activities ask `ws.boardsesh.com` directly. ESP32
  firmware still defaults to www.

  Because the rule makes Cloudflare honour that year-long TTL, the URL has to
  identify the bytes it names. Every web-built board-render URL now carries a
  `&v=<12 hex>` renderer version (#4773), derived from the shipped board
  catalogue plus the compiled WASM renderer and the sharp pipeline — see
  `scripts/generate-board-render-version.ts`. A renderer change mints new URLs
  and the old ones age out; Vercel used to cover this by purging its CDN on every
  deploy (12–22×/day), and Cloudflare does not. **There is no purge tooling and
  the CI token has no `Zone.Cache Purge` scope** (see the token list below), so a
  purge is a manual dashboard action (Caching → Configuration → Purge Everything)
  if one is ever needed.

  Requests _without_ `v` — older ESP32 firmware, iOS Live Activity builds, and
  URLs Googlebot-Image crawled before this shipped (`app/robots.ts` allows the
  path) — get `s-maxage=86400, stale-while-revalidate=604800` instead of the
  one-year immutable branch. A day of staleness rather than a year, at 1/288th
  the origin cost a 300 s TTL would have carried on the route that is 48.7% of
  all function invocations.

The web emits new board-image URLs directly on `ws.boardsesh.com/render/board`.
The production workflow may apply the cache rule while the Railway deploy runs;
it promotes the web build only after both the live backend smoke and Cloudflare
apply succeed. Roll back a Railway image that lacks `/render/board` together
with the Vercel web deployment; disabling only the new Cloudflare rule is safe
but sends every image to Railway. Never disable the `ws` proxy to roll this route
back because GraphQL, WebSockets, and `/og` share that hostname.

- **Crawler rules** run first in the Free plan's five custom WAF rules
  (`http_request_firewall_custom`). The two browser rules run last.
  1. `skip` (all remaining custom rules) for search engines and share-card
     unfurlers. Brave runs its **own** index rather than reselling Bing or
     Google, so it is allowlisted explicitly. **Scoped to `GET`.** `skip` with
     `ruleset: current` walks an agent past every later rule in the ruleset,
     which is what a search engine needs for reads and what nothing needs for a
     write. Applebot executes our JavaScript and was measured on 2026-09-10
     sending 190 of its 253 www requests as `POST /monitoring` (the Sentry
     tunnel); the method gate is what keeps the ruleset composable so a rule
     aimed at bot writes can still reach it.
  2. `block` for commercial SEO/backlink crawlers (Ahrefs, Semrush, DataForSEO,
     MJ12, DotBot, BLEXBot, Barkrowler, serpstat, Seznam, Zoominfo, Screaming
     Frog). Each was verified reaching our origin on 2026-08-24. They sell
     backlink data and send Boardsesh no traffic. The same rule also blocks
     AI **training** crawlers (GPTBot, ClaudeBot, Amazonbot, Bytespider, CCBot,
     meta-externalagent) and **Yandex**, using the shared tokens in
     `packages/web/app/lib/crawler-policy.ts`. Google, Bing, DuckDuckGo, Apple,
     Brave, Baidu, Qwant, the share-card unfurlers and the AI search crawlers
     remain allowed. Human-triggered AI fetchers (ChatGPT-User, Claude-User,
     Perplexity-User) are on the allow list, not this one.

  **AI search crawlers moved from the block list to the allow list on
  2026-11-24** (owner decision, with the board app comparison pages, #8098).
  OAI-SearchBot, Claude-SearchBot, PerplexityBot and Amzn-SearchBot fetch a page
  so an AI answer can cite it with a link back, the same trade a search engine
  makes, and the comparison pages are written for "best climbing board app"
  questions that are increasingly asked in those products. Training crawlers
  give nothing back and stay blocked (`AI_TRAINING_CRAWLER_TOKENS`). The search
  crawlers are on `CRAWLER_ALLOW_TOKENS` rather than merely off the block list,
  because each UA carries the `bot` signature and the automation default-deny
  would refuse it otherwise. robots.txt drops them from the disallow group in
  the same change. The owner watches crawl load after the merge; to undo, move
  the four tokens back.

  **Yandex moved from the allow list to the block list on 2026-09-11.** It was
  added to the allow list four days earlier, in the AI-crawler commit, with no
  stated reason. Production HTTP logs made the case against it: in a 5-minute
  sample of `boardsesh-web` (2026-09-10 14:25 UTC, n=501) YandexBot was **36%**
  of all requests against **3.6%** for real browsers, 171 of its 181 requests
  were climb-view pages, and it averaged 510 ms per request against Applebot's
  222 ms — the costliest crawler we carried, per page fetched. Boardsesh is an
  English-language climbing site and Yandex returns no measurable traffic
  against that. The rate limit could not reach it either: the Free plan caps the
  period at 10 s and Yandex ran ~34 requests/min, nowhere near 60-per-10 s.

  `COST_BLOCKED_CRAWLER_TOKENS` spells out `yandexbot` and
  `yandexrenderresourcesbot` rather than a bare `yandex` on purpose. Yandex
  Browser (`YaBrowser/…`) and Yandex's in-app search (`YandexSearch/…`) are real
  people, and a substring match would block every one of them. Tests in
  `scripts/cloudflare-apply.test.ts` and `packages/web/app/__tests__/middleware.test.ts`
  pin both directions.

  Web middleware rejects every blocked agent before page rendering, including on
  the direct Railway hostname. Robots.txt publishes the same opt-out plus
  `Google-Extended` (a robots-only token). Production logs on 2026-09-07 showed
  GPTBot using the Railway hostname and Claude-SearchBot reaching www despite
  synthetic Cloudflare probes returning 403; the managed AI block alone is
  insufficient. UA rules only catch agents that identify themselves.

  **The other two hosts serve a robots.txt of their own now.** Until 2026-09-11
  neither did, and Cloudflare's managed preamble carries no `Disallow`, so both
  read as "crawl everything":
  - `app.boardsesh.com` answered `/robots.txt` with the app shell, because
    `_redirects` ends in an SPA catch-all and no real file existed to match
    first. The file is `deploy/app-subdomain/robots.txt`, copied into the
    published export by `production-deploy.yml`.
  - `ws.boardsesh.com` had no route at all. It is served by
    `packages/backend/src/handlers/robots.ts`, and it is a **deny-list**
    (`/graphql`, `/api/`, `/health`, `/board-credentials/`) rather than
    `Disallow: /` with carve-outs. That host is mostly an image CDN: `/og/climb`
    is every climb page's `og:image`, `/render/board` its LCP image, and
    `/static/*` serves avatars, gym logos, gym photos and beta thumbnails — all
    of which a blanket block would have taken out by omission. Naming what to
    refuse means a new image route is crawlable by default and only a new API
    route needs a line. The render paths are edge-cached here anyway, so crawler
    traffic to them is largely absorbed before it reaches the origin.

  Both matter because the browser app issues GraphQL against `ws`, so a crawler
  rendering the SPA turns one page fetch into a backend query: a 3-minute sample
  of `boardsesh-backend` on 2026-09-10 had Applebot issuing 173 of the 436
  `/graphql` requests on the service.

  3. Block self-identified automation outside the exceptions described below.
  4. Block anonymous Windows Chrome visits to board-specific climb pages.
  5. Keep the managed challenge last for other anonymous climb visits, lists and setters.

  **The challenge exists because the biggest remaining population has no name.**
  A 3.6-minute sample of production on 2026-09-11, taken after the #5385 gates
  deployed, found nine ordinary Chrome, Edge and Safari user agents at roughly
  45 requests each, walking 350 climb pages across all four locales — 84% of
  what was left. No allow or block list reaches a rotating UA, and the rate
  limit cannot either: it runs about 12 requests a minute per agent against a
  Free-plan floor of 60 per 10 s (~360/min), and lowering the threshold that far
  would take out a gym behind one NAT.

  In that September sample those nine
  agents fetched 350 HTML pages and **zero** JS — not one `/_next/static` chunk,
  not one Sentry tunnel POST. The single real visitor in the window did the
  mirror image: 33 chunks, no climb pages. A managed challenge can filter
  clients without JavaScript. Other automated clients can run JavaScript too.

  Two consequences worth knowing. `baiduspider` and `qwantify` had to join the
  allow list in the same change — they send people back (Baidu 7, Qwant 1 over
  30 days) and were relying on passing by default, which ends the moment an
  unlisted agent gets challenged. A `cf_clearance` cookie can cover repeat
  visits for the managed challenge. The Windows Chrome block still applies.

  Note the plan asymmetry: `managed_challenge` is refused in the **rate-limit**
  phase on Free (see below) but accepted on a **custom rule**, which is why the
  mitigation lives here rather than on the rate limit.

  Caching cannot substitute for this. The scraper walks unique URLs, so every
  request is a cache miss by construction — an edge cache only helps repeats.

  **Broadened three hours after it shipped, because the farm moved rather than
  left.** The first rule covered `/view/` only. A sample at 08:34-08:53 UTC the
  same day (n=501) found the same nine rotating strings sending **zero**
  climb-view requests and instead 102 `/setter/` and 67 `/list` — 81% of its
  remaining traffic, with `/list` the expensive half at 395 ms average against
  `/setter/`'s 167 ms. Expect this again: the surface list is the part of this
  rule that needs re-checking after each change, not the mechanism.

  The **homepage is deliberately still open**. The farm hit it 8 times in that
  window, and it is the page a real first-time visitor is most likely to reach
  before any `cf_clearance` cookie exists.

  **Climb pages came back out of the challenge the same day, because it broke
  link previews.** A climb page is the thing people share, and an unfurler reads
  its `og:image` tag. **No unfurler executes JavaScript**, so a managed challenge
  is an unconditional fail for every one of them. Measured on a live climb page
  on 2026-09-11: Slackbot, Discordbot, Twitterbot, facebookexternalhit, WhatsApp
  and Applebot passed only because they sit on `CRAWLER_ALLOW_TOKENS`, while
  Signal, Bluesky, Mastodon, Teams and a plain Safari string all returned
  `403 cf-mitigated: challenge` and never saw the tag. The `/og/climb` endpoint
  itself was fine throughout — the break was that nothing could read the page
  pointing at it.

  **December 18, 2026.** Rotating IPs again requested the same climb after
  503s. The final rule now also challenges anonymous GETs containing `/view/`
  on www across desktop and mobile. Chrome 158 traffic continued after the
  initial version list shipped. Match a `Mozilla/` user agent (case insensitive)
  or an Accept header containing `text/html`. The production smoke sends
  neither. Known preview services still skip first. Verified bots,
  API paths, RSC fetches and browsers carrying a legacy or Better Auth session
  cookie are excluded from this additional branch. Cookie names and browser
  strings are spoofable. They reduce friction and cannot authenticate a visitor.

  Compare origin climb volume and 5xx rates with Cloudflare challenge events.
  Check an anonymous matching browser, a signed-in visit and a shared link
  preview. Unknown previews requesting HTML or using a browser signature
  can be challenged or blocked. For a Windows-specific regression, use the Free rollback below.
  The shared `anonymousClimbChallenge` condition applies to both browser rules.

  The rule's description string still reads `boardsesh:climb-view-challenge`
  even though it now covers three surfaces. That is the never-rename contract:
  renaming the marker orphans the live rule and creates a second one beside it.

  **Order is load-bearing and enforced by the tool.** `upsertCacheRule` rewrites
  our rules as one contiguous group in declared order, because a rule-by-rule
  upsert would append a newly added allow rule _after_ an existing block rule and
  reverse their precedence. A test pins this.

  Two things the tool will not do, both deliberate:
  - It never reorders our group relative to **foreign** rules. Cloudflare's own
    AI-crawler block remains in its existing position. Our explicit policy
    also covers these agents so it does not depend on that unmanaged rule.
    The reverse also holds: if that dashboard setting blocks AI search crawlers,
    our allow rule cannot override it, so check it whenever the AI search
    policy changes (it last did on 2026-11-24).
  - It never uses `cf.client.bot` as the allowlist. Ahrefs and Semrush are
    themselves Cloudflare _verified bots_, so that field is true for precisely
    the crawlers we are blocking.

`lower()` on every user-agent comparison is required, not stylistic:
Cloudflare's `contains` is case-sensitive, so a bare `contains "AhrefsBot"`
installs cleanly and matches nothing. A test pins that too.

**Self-identified automation is default-denied (2026-09-26).** A third WAF rule,
`boardsesh:automation-default-deny`, sits after the allow rule and the block
rule and before both browser rules. It blocks a `GET` to www or ws whose UA carries a
generic automation signature (`bot`, `crawler`, `spider`, `scraper`,
`headless`, `python`, `go-http-client`, `java/`, `libwww`, `wget/`, `curl/`,
`scrapy`, `httpclient`) unless the agent is on the allow list. The "unless" is
rule order: the allow rule's `skip` runs before the default-deny rule. So a crawler now has to be
named to get in, instead of named to be kept out.

Why: `Lightpanda/1.0`, a headless browser for AI agents, was 96% of a www log
sample and 43% of a ws one that day. It was on no list. It is now named in
`COST_BLOCKED_CRAWLER_TOKENS` too, because its bare UA carries no signature.

The limits, on purpose:
- Only agents that say they are automated. Real climbers send `Mozilla/…`, and
  a browser string only matches when it names itself (`compatible;
  Googlebot/2.1`). Browser-shaped scrapers stay the challenge's and the rate
  limit's job.
- `GET` only, so the mobile app's GraphQL POSTs are never caught. The app's own
  UAs (`Boardsesh/… CFNetwork`, `okhttp`, `Dalvik`) and our servers' `node`
  carry no signature, and a test pins that.
- Exempt paths: `/health`, `/health/db`, `/api/health` (CI polls them with bare
  curl), `/robots.txt` (so an unlisted bot can read the Disallow lines; named
  crawlers still get the block rule there), `/.well-known/` (deep-link
  association files and OAuth metadata), the API surfaces `/api/v1/`, `/v1/`
  and `/api/auth/oauth2/`, whose intended clients are scripts and partner
  servers, and `/oauth/`, `/developers` and everything under it, and
  `/auth/login`, each in every locale form (`/es/oauth/` and so on), which a
  partner's coding agent or browser test opens to connect an app.
- Allowed on top of the search engines and unfurlers, because each carries
  `bot` and would otherwise be caught: the Snapchat unfurler, AppleNewsBot,
  DuckDuckGo's favicon fetcher and DuckAssistBot, Kagibot, AdsBot-Google,
  msnbot-media, Sentry's uptime check, the iOS and Android deep-link fetchers,
  our ESP32 board controller (`ESP32HTTPClient`) and the Internet Archive.
  SeznamBot stays blocked by name.
- The web middleware applies the same rule at the origin through
  `isBlockedCrawler`, for requests that reach Railway directly. There the
  automation default-deny runs only in a production build without
  `BOARDSESH_E2E=1` (the CI e2e shards set it): dev and e2e never arrive by
  the Railway hostname, and Playwright's headless Chromium says
  `HeadlessChrome`. Named crawlers are refused in every environment.

#### Windows Chrome board block (December 26, 2026)

On Free, `boardsesh:windows-chrome-board-challenge` uses the fifth available
[custom rule slot](https://developers.cloudflare.com/waf/custom-rules/).
Keep the original description so the planner updates the existing rule in place.
It runs after the crawler rules and before the managed challenge.
It shares the anonymous climb condition, including the session cookie, verified
bot and RSC exclusions. It narrows that condition to www GETs matching
`/b/*/*/view/*` in the root or a supported locale, with Windows NT and Chrome
tokens. Cloudflare wildcards can span slashes. The rule also excludes requests
with authorization or additional Next router headers, mobile clients and
browsers with distinct Edge, Opera, Vivaldi, Yandex, Samsung or Brave tokens.
Those requests retain their previous treatment. User agents can be imitated.
Matching visitors get a [403 block](https://developers.cloudflare.com/ruleset-engine/rules-language/actions/)
even if they have passed a challenge. This includes real signed-out climbers
and browsers such as Brave that can identify exactly as Chrome. Visitors can
still open the homepage and sign in. Board privacy, HTML caching and the
Railway anonymous render limit stay unchanged.

- **Verify** the production Cloudflare job, then compare Railway board view volume,
  429s, 5xx and successful render latency with the prior ten minutes. Check the
  block action in Cloudflare Security Events. Expect an anonymous Windows Chrome
  document GET to return 403 without the [challenge header](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/).
- **Tradeoff** on Free. The planner replaces only the owned Perplexity public-guide
  exception in the same WAF write. Perplexity remains on the search allowlist,
  but Cloudflare's bot phase may reject its guide requests again. No dashboard
  rule is removed. If the phase would exceed the plan quota, the apply stops.
- **Rollback on Free** by changing the `'pro'` key in `MINIMUM_PLAN_BY_RULE`
  from `PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION` to
  `WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION`. Keep the replacement planner
  so the same write restores the guide exception and removes the Windows
  block. Reverting the entire migration would leave the new marker unmanaged.
- **Upgrade** only after the account owner has changed the zone plan. Set
  `CLOUDFLARE_ZONE_PLAN` to `'pro'` in a reviewed change to enable both rules.
  This also enables the [partner API flood rule](#partner-api-flood-rule).
  A billing change alone leaves the declared policy in force.

The SEO-scraper tokens on the block rule are now mostly redundant. Keep them for
one release, then prune them.

**To let an agent in**, add a lowercase substring of its UA to
`CRAWLER_ALLOW_TOKENS` in `packages/web/app/lib/crawler-policy.ts` (web and
Cloudflare both read it), with a comment saying who it is and why we want it.
Add its full UA to the `mustPass` fixture in `scripts/cloudflare-apply.test.ts`.
The merge deploys both the edge rule and the web middleware. To keep one out
that carries no signature (as Lightpanda did), add it to
`COST_BLOCKED_CRAWLER_TOKENS` or `AI_TRAINING_CRAWLER_TOKENS` and to `mustBlock`.

#### App-guide rollout: Perplexity policy conflict (2026-11-24, #8122)

The signed-in dashboard showed **Search: Allow (do not block)**,
**Training: Disallow**, and **Agents: Block on pages with ads**. AI Crawl
Control's individual block switches for OAI-SearchBot, Claude-SearchBot and
PerplexityBot were off. Do not infer access from those switches alone.

A public GET to `/apps/kilter` with `PerplexityBot` still returned 403.
Security Events for Ray `a5fa94b3ae69fe9e` identified **Managed rules**, action
**Block**, ruleset **Cloudflare Bot Management rules for all plans**
(`3e677e63d4e9479382576f3fa66279e7`), rule **Block AI training crawlers for Bot
Preference Sync disallow** (`6f906b86376f49cea265be5acc45b807`). This is an edge
policy classification conflict, not a missing repo allowlist entry. Cloudflare
describes this enforcement for crawlers it considers noncompliant in its
[Bot Preference Sync explanation](https://blog.cloudflare.com/bot-preference-sync/).

The now Pro-gated `boardsesh:perplexity-public-guides` custom rule matches only GET
requests on www identifying as PerplexityBot. The original eleven paths now
expand to the 78 exact marketing cache paths plus `/robots.txt`, the sitemap
index and the guide shard. The exception shares the cache rule's query,
session, authorization, router and language redirect exclusions. A matching
user agent does not establish identity. Keep the scope public and read-only.
It must precede `boardsesh:allow-search-crawlers`, whose skip of the remaining
custom rules would otherwise prevent evaluation. It skips only the bot phase;
it does not exempt API/auth/write traffic or climb-view pages, and does not
skip the managed-WAF or rate-limit phases. The `http_request_sbfm` skip was
verified with before/after requests after the config deployment, not merely
accepted by the dashboard. Keep Training Disallow and the explicit
training-crawler block rule intact.

The initial dashboard deployment was rejected by automatic approval review.
The owner subsequently approved the scoped exception and required config as
code, then merged #8130 (`dc143e81c0`). The unused dashboard form was canceled;
the repo's `deploy-cloudflare` job is the deployment path. The merged commit's
queued run was superseded by the next main push, as designed. The
[surviving production job](https://github.com/boardsesh/boardsesh/actions/runs/45470266040/job/138717052434)
applied exactly one planned change at **19:30:22 UTC** and reported the zone
converged. Its source commit was `e07872ed7c`, which includes #8130.

At 19:31 UTC, synthetic PerplexityBot GETs returned **200 on all eleven allowed
documents**. The out-of-scope `/auth/login` remained **403**. All six explicit
training tokens (GPTBot, ClaudeBot, Amazonbot, Bytespider, CCBot and
meta-externalagent) returned **403** on `/apps/kilter`; OAI-SearchBot returned
200. This verifies the intended exception without a dashboard mutation or a
zone-wide policy change. The exact paths, status codes and Cloudflare Ray IDs
are recorded in `docs/web/seo-app-guides/rollout-2026-11-24.json`. These requests
are operator probes, not proof of crawler identity or actual crawler visits.

For day-zero load, a capped Railway HTTP sample contained 501 www requests
from 18:38:02 through 18:40:08 UTC, with none of the four newly allowed search
UA tokens. It is a two-minute origin sample, not a complete post-release or
edge denominator; it cannot establish a bot's daily request share or p95.
The AI Crawl Control screen's default seven-day totals also include the old
policy period and all zone hostnames. Do not combine those denominators.

Two complete, bounded origin windows were retrieved by recursively splitting
Railway reads until every response was below the 500-entry cap:

| UTC window | www requests | Climb-view requests | Climb-view p95 |
| --- | ---: | ---: | ---: |
| 17:50–17:55 | 934 | 792 | 668 ms |
| 17:55–18:00 | 1,157 | 956 | 706 ms |

The earlier window included one OAI-SearchBot and one Claude-SearchBot request
to `/apps/kilter` (54 ms each, 0.107% each of that origin window); the later
window included none of the four new search tokens. PerplexityBot and
Amzn-SearchBot had no requests in either window. No per-bot p95 can be estimated
meaningfully from zero or one request. The adjacent windows are an initial
observation, not a causal latency comparison or a daily load verdict.

Cloudflare AI Metrics, filtered to `www.boardsesh.com` and
`[17:55,19:00 UTC)`, displayed one OAI-SearchBot and one Claude-SearchBot
request. These may include our synthetic UA probes. That screen's total is
AI-crawler traffic, not all www requests; it cannot supply the requested all-www
share. UA probes demonstrate policy behavior, not bot identity or a real
Perplexity crawl. Preserve these distinctions in later checks.
Capture matching www windows at the edge and origin on the dated checkpoints
in `docs/web/seo-app-guides/README.md`; report sampled/truncated windows and
unavailable quantiles explicitly. AI referral sessions in PostHog measure a
different population from crawler HTTP requests.

If a search crawler exceeds about 10% of www requests or materially raises
climb-view p95, remove its allow token and add it to
`COST_BLOCKED_CRAWLER_TOKENS` (or restrict its paths), update the match fixtures,
and deploy. `AI_CRAWLER_TOKENS` is an obsolete name; search load is not a reason
to label a bot as a training crawler.

#### Claude search crawl scope (#8122, December 2026)

The December 2 check-in found Claude-SearchBot fetching 25–59 requests per
minute in four complete five-minute www origin windows. Of its 835 requests,
798 were climb views. Those windows contained no HTTP 5xx responses across
10,195 www requests. They establish crawl volume, not daily shares or a causal
latency regression. OAI-SearchBot's sampled traffic was mostly directories,
help and marketing pages, so it remains allowed.

The owner approved a path restriction for Claude's search crawler instead of
a blanket block. The shared crawler policy identifies board climb-view/list
routes and setter routes, including locale and short-board forms. Only GET
requests from Claude-SearchBot on those paths are refused. Guides, the homepage,
the boards directory and sitemaps remain readable; human-triggered Claude
fetches and other search crawlers retain their existing access.

The policy is enforced by the existing custom WAF rules and the web origin
fallback. Rule markers and the five-rule quota remain unchanged. Robots adds
a Claude-specific group that also retains the wildcard group's private-path
restrictions and image carve-outs: a crawler selecting a specific group does
not inherit the wildcard group. Training crawlers stay fully blocked.

Deploy through the repo's Cloudflare workflow. A PR's tests establish desired
behavior, not production convergence; confirm the deployment job and probe
both restricted and permitted paths after merge. Revert this scoped policy
to restore the previous access. The later dated indexing/outcome checks remain
in the app-guide README and the existing automation, even though the owner
requested closing the rollout issue. No ranking, citation or install gain is
claimed from the early observations.

#### Perplexity directory crawl scope (December 27, 2026)

PerplexityBot moved after its climb/list/setter restriction shipped. Between
19:30 and 20:20 AEDT it sent 7,069 origin GETs: 4,087 repeated `/gyms`, while
roughly 2,980 distinct URLs were short board pages under `/b/{slug}`. The burst
produced seven consecutive five-minute buckets above 1,000 www requests and
eight above 60 CPU seconds, peaking at 1,218 requests and 109.5 CPU seconds.
Memory stayed below 574 MiB and the window had no 429 or 5xx responses. The
latest complete buckets recovered without intervention, but this was a
recurrent named crawler shifting to an adjacent public surface.

Extend only PerplexityBot's existing cost scope: refuse GET `/gyms` exactly and
the `/b/` tree, including supported locale prefixes. Keep `/gyms/{board}` open,
along with guides, `/boards`, discovery documents, APIs and other hosts and
methods. Claude-SearchBot retains its earlier climb/list/setter-only scope;
Perplexity-User and every other search crawler or preview agent are unchanged.
The same predicates run at Cloudflare and in the origin fallback, and the
Perplexity robots group advertises them separately from Claude's group. This
adds no WAF rule and stays within the Free-plan expression and rule quotas.

After deployment, probe PerplexityBot on `/gyms`, `/b/{slug}` and a localized
board page for 403. Require 200 on `/gyms/kilter`, `/boards`, `/apps/kilter`,
`/api/health`, and the same restricted paths with Perplexity-User, Googlebot
and Claude-SearchBot. Then compare www requests, CPU, errors and board traffic
for complete five-minute buckets. Revert the token-specific path extension if
legitimate access regresses.

**What this does not catch.** UA blocking only stops crawlers that identify
themselves honestly. A UA-rotating farm walked ~2,500 climb-view URLs on
2026-08-22 behind ordinary Chrome/Firefox UAs (PostHog: 2,031 distinct persons,
one pageview each, `$referring_domain` null on every event). That population is
what the rate-limit rule below is for.

### Caching list and climb-view HTML (#4652)

#### Keep translation catalogs out of unrelated HTML

Every server-seeded i18n catalog is serialized into the page's React payload,
including on a cache miss caused by a crawler fetching a new URL. The root
provider seeds only `common`, `consent`, and `auth`, which the shared chrome,
privacy choices, and sign-in dialog need. The two board-route layouts add
`climbs` and `feed`; the homepage adds `marketing`. Other routes seed their own
catalogs, including the `settings` strings used by privacy and follow controls.

Keep catalogs available on the first server render and on later interactions.
A page provider does not seed its sibling header/footer or a different page's
route, and the browser's accumulated catalogs can hide missing seeds during
navigation. The real-catalog SSR tests in `app/lib/i18n/__tests__/route-resources.test.tsx`
cover all five locales and keep the public climb translation payload below half
the former compressed size. That budget measures translation data, not total
HTML size or a guaranteed reduction in the Railway bill.

#### Public catalogue climb HTML

The application defaults to private, uncached climb documents. Only a clean
anonymous GET for a public manufacturer's catalogue climb can receive
`Cloudflare-CDN-Cache-Control: public, s-maxage=2592000, must-revalidate`.
This [Cloudflare-specific directive](https://developers.cloudflare.com/cache/concepts/cdn-cache-control/)
leaves browsers and other CDNs on `no-store`. Cloudflare can evict entries
before 30 days. The cache key remains the full URL.

The production preload records request eligibility before Next removes router
headers. The page and a device-neutral document shell must both opt in. Before
admission the origin checks the climb and all recommendations against the
primary database with a 350 ms ceiling. Each must be listed, visible, published
and manufacturer-owned. The final writer requires a 200 HTML response without
Set-Cookie or redirects. Beta videos, unavailable sections, unknown IDs, board
aliases (`/b/`), spray walls, Quantum, localized paths, request parameters,
credentials, saved language cookies and Flight requests stay uncached.

**Activation**

1. Deploy the Cloudflare rule first. Confirm the web service runs a single
   active Node process, retains old Next assets for at least a month and
   shares a working `REVALIDATE_SECRET` with the backend.
2. Give the web service a dedicated `CLOUDFLARE_CLIMB_PURGE_TOKEN` scoped to
   Cache Purge on boardsesh.com only, and `CLOUDFLARE_CLIMB_ZONE_ID` for that
   zone. Set them together. Keep the CI configuration token separate.
   The same pair clears the profile picture of a deleted account from
   `media.boardsesh.com`, by URL prefix (`/api/internal/purge-avatar`,
   [user-media-storage.md](user-media-storage.md#when-an-account-is-deleted)).
3. On the first candidate the server purges an unused probe tag. Success is
   remembered for one hour and failure for one minute. Verify an eligible
   anonymous GET twice from one Cloudflare location, with no cache-busting
   headers. Expect MISS then HIT. Check the origin for the Cloudflare-only
   TTL and `Cache-Tag`, which the edge consumes. Verify a board alias, signed-in
   request and missing climb do not hit the entry.
4. Use the authenticated backend revalidation path for the chosen UUID and
   verify the next GET misses. A successful API response alone does not
   establish eviction. No live purge is part of a build or test.

**Invalidation and rollback**

Each document carries a [cache tag](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-tags/)
for every included climb, `climb-` plus its lowercase UUID without hyphens.
The internal revalidation route queues Next tag expiration and requests
Cloudflare invalidation. It pauses new cache fills while purging and for 15
seconds afterward, and rejects renders begun before invalidation. This
coordination is process-local. Multiple active replicas need shared coordination.

The backend notification is best effort. A missed notification, failed purge,
concurrent fill at the edge or import outside that path can leave stale data
for up to 30 days. On a 502 or a backend web-revalidate warning, retry the
authenticated revalidation and verify the MISS. If necessary purge the tag in
Cloudflare directly. To roll back, disable climb eligibility at the edge while
preserving list coverage, remove both web variables and invalidate existing
entries before restoring eligibility. Changing origin headers cannot evict a
stored document.

#### List HTML

`packages/web/middleware.ts` has decorated list pages with
`CDN-Cache-Control: s-maxage=86400, stale-while-revalidate=604800` since long
before www moved to Railway (TTLs from `app/lib/list-page-cache.ts`). Those
headers were **inert**: Cloudflare had no cache rule for www HTML, and it caches
by file extension by default, which a page route does not have. Measured against
production on 2026-09-02, a logged-out list page returned the header and
`cf-cache-status: DYNAMIC` — so every crawler hit re-rendered at the single
`us-west2` Railway replica against Postgres. The fourth cache rule,
`boardsesh:www-html-edge-cache`, is what makes the origin's own TTL take effect.

Same action as the other three: eligible for cache, edge TTL
`bypass_by_default`, browser TTL `respect_origin`. `bypass_by_default` is the
safety model, not a detail — the origin decides, and anything it does not
decorate stays out of the edge. A list page carrying a user-specific filter
(`?onlyDrafts=true`, `?minUserRating=4`) was measured returning
`Cache-Control: private, no-cache, no-store` and **no** `CDN-Cache-Control`, so
the expression never has to enumerate `USER_SPECIFIC_SEARCH_PARAMS`. The
sticky-locale 307 (`/kilter/…` → `/es/kilter/…` for a visitor carrying
`boardsesh-locale`) returns before the middleware's cache-header block and
carries no cache directive at all, so it bypasses too. **Never switch this rule
to `override_origin`:** it ignores the origin *and* strips `Set-Cookie` in order
to cache.

Exception (#6803): MoonBoard and Woods list pages, and every `/b/{slug}` list page,
get `s-maxage=900` (15 minutes) to match the 15 minute Next data cache for
boards with live stats. Middleware cannot tell the board from a `/b/` slug
without a backend call, so the whole slug tree takes the short TTL; every other
board's config-tuple pages keep 24 h. The stale-while-revalidate window is also 900
s (not the usual 7x), so a quiet page is at most about 30 minutes old. Existing 24 h edge copies age out on
their own.

The expression carries three explicit bypasses on top of the host and path
gates. All three exist because **Cloudflare honours `Vary` only for
`Accept-Encoding` below Enterprise** and these responses ship
`Vary: rsc, next-router-state-tree, next-router-prefetch,
next-router-segment-prefetch, Accept-Encoding`.

1. **The session cookie.** `not (http.cookie contains "next-auth.session-token")`.
   The origin does not help here: a request carrying a session cookie was
   measured still getting `CDN-Cache-Control: s-maxage=86400`. One substring
   covers `__Secure-next-auth.session-token` (production), the bare
   `next-auth.session-token` (which the read path still honours — see
   `sessionCookieNameCandidates`), and the `<name>.0`, `<name>.1` chunks
   next-auth splits an oversized session into.
2. **The RSC header.** `not (any(http.request.headers["rsc"][*] != ""))`. This
   is the one that would have hurt. `RSC: 1` on a list page returns a **307 to
   `?_rsc`** carrying `CDN-Cache-Control: s-maxage=86400` and no
   `Cache-Control` — a redirect the edge would store under the *same cache key
   as the HTML document* and serve to real browsers for 24 hours. Anyone can
   send that header. `list-page-cache.ts` already carries the #4592 warning that
   a cacheable redirect loop at this TTL pins for a full day. Bypassing on any
   non-empty value rather than on `== "1"` (the only value Next acts on today)
   keeps a Next.js change from reopening it.
3. **`?_rsc`.** `not (http.request.uri.query contains "_rsc")`, the redirect's
   own target and the shape Next's router actually fetches.

Two things about that second clause:

- It reads the header through the documented map accessor
  `http.request.headers["rsc"]`, **not** `http.request.headers.names` — the
  field production rejected in the `http_ratelimit` phase with `not entitled:
  the use of field http.request.headers.names is not allowed, an higher
  Advanced Rate Limiting plan is required`. That entitlement is rate-limiting
  specific (Advanced Rate Limiting is a rate-limiting SKU); it is not a
  zone-wide ban on header fields. Cloudflare's cache-rule docs list
  **Request Headers — `http.request.headers`** among the fields a cache rule
  expression may use, and Cloudflare's field catalogue tags 70 of its 173
  fields with a `plan_info_label` (`http.request.body.raw` → `Enterprise`) while
  tagging `http.request.headers` and `http.cookie` with none. **This has not
  been proven against the live zone** — nobody has applied it yet.
- If Cloudflare *does* reject it, the failure is safe: the `http_request_cache_settings`
  PUT 400s, no rule is created, and www HTML keeps behaving exactly as it does
  today. `deploy-cloudflare` goes red and the fix is a deliberate one. The
  dangerous state — a rule that caches HTML *without* the RSC bypass — cannot
  be reached by that failure, only by someone deleting the clause.

The list gate includes the cross product of locales and board roots. The
climb gate includes unprefixed catalogue roots only. Grouping exact prefixes
by length keeps the expression below Cloudflare's 4,096-character limit.

**Known behaviour change: `/es`, `/fr` and `/de` pages stop handing out the
sticky-locale cookie once they are served from cache.** The middleware sets
`boardsesh-locale` on every non-default-locale response for a non-crawler, and
Cloudflare does not cache a response carrying `Set-Cookie` under
`bypass_by_default`. Crawlers never receive that cookie, so their responses are
the ones that populate the edge — and a human landing on a cached `/es` page
gets no cookie. Navigation within `/es` is locale-prefixed anyway
(`LocaleLink`), so this only affects a later unprefixed entry point.

### Error pages stay out of the edge cache

**What went wrong.** On 2026-11-22,
`https://www.boardsesh.com/kilter/original/12x12-square/screw_bolt/40/list`
(a sitemap URL) answered Next's "404: This page could not be found" twice
through Cloudflare. The Railway origin answered 200 for the same path. The
origin's 404s carried the list page's TTL: a `curl -sI` against
`boardsesh-web-production.up.railway.app` for
`/kilter/original/99x99-not-a-size/screw_bolt/40/list` returned `HTTP/2 404`
with `cdn-cache-control: s-maxage=86400, stale-while-revalidate=604800`. A
missing climb under `/view/` returned the same header.

**Why.** The middleware stamps `CDN-Cache-Control` before the page renders.
Next copies middleware headers onto the response with `res.setHeader` before
it renders (`next/dist/server/lib/router-server.js`). No error path in Next
16.3.5 removes the header:

- An in-page `notFound()` or a thrown render error ends in app-render's shell
  catch (`server/app-render/app-render.js`, the "errorRecovery classification"
  block). That only sets the status to 404 or 500. `Cache-Control` comes from
  `build/templates/app-page-runtime.js` and `send-payload.js`
  `sendRenderResult`, and both set it only when no `Cache-Control` exists yet.
- The unmatched-route 404 in `router-server.js` and `base-server.js`
  `renderErrorImpl` overwrite `Cache-Control` and leave other headers alone.

Cloudflare ranks `CDN-Cache-Control` above `Cache-Control`, and
`bypass_by_default` honours it. One 404 from a deploy blip or a failed read was
therefore served from the edge for 24 hours, and then for up to 7 more days as
stale content. Moving the TTL into `Cache-Control` would not help: the shell
catch keeps a `Cache-Control` set beforehand in exactly the same way.

**Fix: at the origin, on any plan.** `app/lib/error-response-cdn-cache.server.ts`
wraps `ServerResponse.prototype.writeHead`, and `instrumentation.ts` installs it
at boot, before the first request. When a 4xx or 5xx carries
`CDN-Cache-Control`, `Cloudflare-CDN-Cache-Control` or
`Vercel-CDN-Cache-Control`, the response leaves with that header set to
`no-store`. The guard sits in `writeHead` because that is where the status is
final: Node calls it on the first `write` or on `end`, however the body is sent.

- List redirects retain their TTL. Climb redirects always use no-store.
- An error response that never had a shared-cache header gets none added.
- The middleware cannot make this decision. It would need the page's own
  database reads to know whether a URL will 404, and the URL that failed was a
  valid one.
- The cost: a URL that is permanently missing now renders at the origin on every
  request. An out-of-range `?page` 404s before the query runs, so that render is
  cheap.
- Not covered: a degraded page that still answers 200 keeps the full TTL. One
  example is a setter page whose `generateMetadata` falls back to noindex
  metadata during a database brownout. That copy stays at the edge for the TTL.
  The follow-up is the Cache Response Rule below, which can match response
  headers as well as status. It needs the page to mark the degradation on a
  response header first, because a 200 status looks the same either way.
- The production smoke (`scripts/production-smoke.ts`, "a missing climb view
  404s without a CDN cache TTL") checks the whole path on every deploy against
  the Railway origin, and every 30 minutes against www. It asks for a climb that
  does not exist to confirm the 404 carries no shared TTL. The smoke user agent skips custom challenges on GET via
  `CRAWLER_ALLOW_TOKENS`. Cloudflare passes `CDN-Cache-Control`
  downstream; only `Cloudflare-CDN-Cache-Control` stays at the edge. The check
  adds a query key that changes on every run, so the edge has never stored the
  URL it asks for.

**Edge options considered and not adopted:**

- **Cache Rule `edge_ttl.status_code_ttl`.** Cloudflare's Cache Rules docs name
  no plan for it. The Page Rules version ("Cache TTL by status code") was
  Enterprise only, and the docs say a status code TTL ignores the origin's
  `Cache-Control`. It is not confirmed on this zone's Free plan.
- **Cache Response Rules** (phase `http_response_cache_settings`, action
  `set_cache_control`). These are documented for every plan, with 10 rules on
  Free. They can match `http.response.code` and take precedence over an origin
  `CDN-Cache-Control`. A rule matching
  `http.host eq "www.boardsesh.com" and http.response.code ge 400` that sets
  `no-store` with `cloudflare_only` would add a second layer at the edge. It is
  not added yet for two reasons: `cf:apply` does not manage that phase
  (`MANAGED_RULE_PHASES`), and the token scope it needs has not been checked.
  Add it if an error response is ever seen cached again.

The fix does not remove copies the edge already holds. Purge an affected URL by
hand: Caching → Configuration → Custom Purge, by URL. There is no purge tooling,
and the CI token has no `Zone.Cache Purge` scope. Without a purge, a cached copy
expires on its own once its TTL and stale window run out.

### Rate limiting the climb-view path

`http_ratelimit` is the third managed phase. One rule,
`boardsesh:climb-view-rate-limit`, counts requests per client IP against the
`/view/` path on www — the segment every climb-view URL shape shares, across the
config-tuple tree, the `/b/{slug}` tree and the `/de`, `/es` and `/fr` locale
prefixes. Matching the segment rather than enumerating the trees means the rule
cannot silently miss whichever tree is added next. The expression is host +
path only, with no header check: a `next-router-prefetch` header exclusion
shipped here once, and production apply rejected it — `not entitled: the use
of field http.request.headers.names is not allowed, an higher Advanced Rate
Limiting plan is required`. The Free plan's rate-limit expressions cannot
reference request headers at all, so Next.js router prefetches off a list
page count toward the limit the same as real page loads.

**It ships in `block` mode, because that is the only rate-limit action the
Free plan allows.** Every gentler option was rejected at apply time: `log` is
Enterprise-only, and `managed_challenge` came back as `not entitled to use the
managed_challenge action in ratelimiting` (run 33476545859). A client that
trips the rule loses `/view/` paths for the 10 s mitigation window and is then
counted afresh — so the threshold is deliberately generous (below).

**The zone is confirmed Free plan, and the period is fixed at 10s by the
API.** The first production apply attempted `period: 60` and Cloudflare
rejected it: `not entitled to use the period 60, can only use a period among
[10]`. 10s is the only counting window Free accepts — this is not a choice,
it's a hard constraint from the API. The threshold is tuned around it and
around the fact that the action is a block: 60 requests per 10s per IP per
colo (~360/min sustained) trips on a single-address bulk crawler sustaining
6 req/s, while a gym behind one NAT would need 60 climb-page loads inside 10s
— prefetch bursts included, since the plan won't let the expression exclude
them (see above) — to be blocked, and then only for 10s. Read a few days of
Cloudflare analytics at this setting, size the number against real traffic,
then re-tune — `requests_per_period` stays free to change; `period` does
not, and neither does the header restriction on the expression.

Two things to know:

- `mitigation_timeout` is plan-bound below Business: Free caps it at 10s, Pro
  at 60s. The rule is pinned to **10s** to match the confirmed Free plan —
  raise it to 60s only if the zone is upgraded to Pro or above.
- `cf.colo.id` is a required characteristic outside Enterprise, so the counter is
  per-datacentre rather than global and the effective allowance is higher than
  `requests_per_period` alone suggests.

Guessing low and blocking on day one throttles a gym full of climbers behind one
NAT, which is why the threshold is generous rather than tight. Rollback is the
usual one: set `enabled: false` on the rule and re-run
`vp run cf:apply -- --apply`.

This rule holds the zone's one Free-plan rate-limit slot. The
[partner API flood rule](#partner-api-flood-rule) is the second and waits for
Pro.

The API token driving `cf:apply` needs **Zone > Zone WAF > Edit** to create or
update this rule and the crawler rules. Cloudflare documents the API permission
as `Zone WAF Write` for the `http_ratelimit` phase in
[rate limiting rules configuration](https://developers.cloudflare.com/terraform/additional-configurations/rate-limiting-rules/).
See the token scope list in `scripts/cloudflare-apply.ts` and the token section
below. Without that scope, both the firewall-custom and rate-limit phases fail
authorization while other phases may already have applied.

### One-time: create the API token

Create ONE token covering today's zone tooling and the Pages deploy of
`app.boardsesh.com`, so this setup never has to be repeated.

> **One token, two consumers.** `CLOUDFLARE_API_TOKEN` in the GitHub Production
> environment is read by `deploy-cloudflare` (zone config) and `deploy-app-web`
> (`wrangler pages deploy`). **Rotating or re-scoping it for one of them silently
> breaks the other** — a token carrying
> only the zone scopes below authenticates fine against the zone and returns
> `Authentication error [code: 10000]` on `/pages/projects/boardsesh-app`. That
> exact regression took `app.boardsesh.com` off the deploy train on 2026-08-25.
> Grant every section below, not just the one you came here for.

**Needed now (zone tooling, `vp run cf:apply`):**

Create a token at <https://dash.cloudflare.com/profile/api-tokens> scoped to the
`boardsesh.com` zone with:

- **Zone.Zone Read** — resolve the zone id by name + read the zone list and the
  zone's plan
- **Zone.DNS Edit** — patch the `ws` proxy flag, manage the apex and DR records,
  and read the zone's CNAME-flattening settings
- **Zone.Cache Rules Edit** — create/update the `/og/` and board-render cache rules
- **Zone.Zone WAF Edit** — create/update the crawler rules, the partner API
  flood exemption, and the climb-view and partner API rate-limit rules in
  `http_request_firewall_custom` and `http_ratelimit`.
  The permission picker is **Zone > Zone WAF > Edit**. Without it, these phases
  fail authorization while earlier phases may already have applied.
- **Zone.Single Redirect Edit** — create/update the apex → www redirect in the
  `http_request_dynamic_redirect` phase. Same partial-convergence failure mode,
  and worse in effect: the apex DNS record flips to the originless address while
  no rule exists to answer it. The permission picker is
  **Zone > Single Redirect > Edit**, as documented in
  [Create a redirect rule via API](https://developers.cloudflare.com/rules/url-forwarding/single-redirects/create-api/).
- **Zone.Zone Settings Read** — read the SSL/TLS mode
- **Zone.Zone Settings Edit** — only if you'll run `--allow-zone-ssl`

**Needed now (Pages deploy of app.boardsesh.com, `deploy-app-web`):**

- **Account.Cloudflare Pages Edit** — `wrangler pages deploy` against the
  `boardsesh-app` project. Account-scoped, so the token cannot be zone-only.
  Without it the publish step fails with `Authentication error [code: 10000]`
  while `wrangler whoami` still succeeds — it reads as a bad token, but it is a
  missing scope.

  **The permission picker is grouped by resource type, and Cloudflare Pages
  exists only in the Account group** — never in the Zone/domain group where every
  other scope on this token lives. Browsing the domain section for it is a dead
  end: what surfaces there is `Custom Pages` (branded error pages), `Page Shield`
  and `Page Rules`, none of which is Cloudflare Pages. That is what cost four
  attempts in 2026-08. Set the row's left-hand dropdown to **Account** first,
  then pick it, and name the account under **Account Resources**.

  Verify by reading the token back rather than by eye — the dashboard renders all
  three resource forms similarly, and only the first grants Pages:

  ```jsonc
  { "com.cloudflare.api.account.<id>": "*" }                                           // account — Pages attaches here
  { "com.cloudflare.api.account.<id>": { "com.cloudflare.api.account.zone.*": "*" } }  // all zones — it does NOT
  { "com.cloudflare.api.account.zone.<id>": "*" }                                      // one zone — it does NOT
  ```

  Read it from `GET /accounts/{account_id}/tokens/{id}` for an account-owned
  token (dashboard → account → API tokens) or `GET /user/tokens/{id}` for a user
  token (`/profile/api-tokens`). Those are two separate token systems with
  separate lists; ours is account-owned, which `wrangler whoami` confirms by
  printing `You are logged in with an Account API Token`.

Then store both values in the GitHub Production environment:

```
gh secret set CLOUDFLARE_API_TOKEN --env Production
gh secret set CLOUDFLARE_ACCOUNT_ID --env Production
```

### Flip runbook

> **Railway origins:** before flipping any hostname to a `*.up.railway.app` target, add Railway's `_railway-verify.<host>` ownership TXT (dashboard-only value) and wait for the domain to show `verified: true` — see docs/operations/production-deploy.md, "Railway custom-domain verification".

```bash
# 1. Dry-run (default) — prints the diff, exits non-zero if there's drift. Never mutates.
CLOUDFLARE_API_TOKEN=... vp run cf:apply

# 2. Apply — performs only the needed mutations.
CLOUDFLARE_API_TOKEN=... vp run cf:apply -- --apply

# (optional) also set the zone-wide SSL mode when it's weaker than strict:
CLOUDFLARE_API_TOKEN=... vp run cf:apply -- --apply --allow-zone-ssl
```

That one apply covers managed DNS records, R2 domains, and the cache/WAF phases. A missing
`ws` record remains a hard error because this repo does not know its origin
target. The static-assets domain is converged through the R2 custom-domain API,
rather than by creating a Tigris CNAME.

`CLOUDFLARE_ZONE_ID` is optional — when unset, the zone id is resolved by name.

Confirm WebSockets are enabled for the zone (Network tab; on by default on
current plans). The cache rules scope to `/og/`, `/render/board`, and the exact
Live Activity compatibility path `/api/internal/board-render`, so
`wss://ws.boardsesh.com/graphql` upgrades and every other path continue to pass
straight through to Railway.

### Verify

`wss://ws.boardsesh.com/graphql` still connects (web party mode + mobile app);
`curl -sI 'https://ws.boardsesh.com/og/climb?...'` twice — the second response
shows `cf-cache-status: HIT`.

The current web renderer uses the backend endpoint directly. Use the existing
production-smoke identity when probing it: plain `curl` identifies itself as
automation and is intentionally blocked by the crawler rule. No API token is
needed for these public GETs.

```bash
B='https://ws.boardsesh.com/render/board?board_name=kilter&layout_id=1&size_id=10&set_ids=1,20&frames=p1085r15p1128r12&include_background=1&render_mode=aura'
V=$(sed -n "s/.*BOARD_RENDER_VERSION = '\(.*\)';/\1/p" packages/shared/board-render/src/generated/render-version.ts)
curl --fail --silent --show-error -A 'boardsesh-production-smoke/1.0' -D - -o /dev/null "$B&v=$V"
curl --fail --silent --show-error -A 'boardsesh-production-smoke/1.0' -D - -o /dev/null "$B&v=$V"
```

Expect `200`, an image content type, `Access-Control-Allow-Origin: *`, and
`public`/`immutable` cache headers with a one-year lifetime. The first GET may
be a `MISS` or an existing `HIT`; the repeated GET should be a `HIT`. Test the
same complete URL: frames, board configuration, render mode and `v` must all
remain in the cache key. Errors must not gain a cacheable lifetime. The
backend handler tests and declared cache-rule tests cover those policies.

For the legacy www rules:

```bash
# Board-render becomes cacheable: DYNAMIC -> MISS -> HIT.
B='https://www.boardsesh.com/api/internal/board-render?board_name=kilter&layout_id=1&size_id=10&set_ids=1,20&frames=p1085r15p1128r12&include_background=1'
curl -sI "$B" | grep -i cf-cache-status
curl -sI "$B" | grep -i cf-cache-status

# The versioned URL is the one the site actually emits, and the only one that
# gets the immutable branch. Use the current constant from
# packages/shared/board-render/src/generated/render-version.ts.
V=$(sed -n "s/.*BOARD_RENDER_VERSION = '\(.*\)';/\1/p" packages/shared/board-render/src/generated/render-version.ts)
curl -sI "$B&v=$V" | grep -iE 'cache-control|cf-cache-status'   # immutable; MISS then HIT
curl -sI "$B"      | grep -iE 'cache-control|cf-cache-status'   # s-maxage=86400 + SWR

# Blocked crawlers get a Cloudflare 403 and never reach the origin; allowed ones
# still do. `x-vercel-id` present == the request reached Vercel, which is the
# assertion that matters — a 403 alone could come from anywhere.
for UA in "AhrefsBot/7.0" "SemrushBot/7~bl" "Brave-Search/1.0" "Googlebot/2.1" "Bingbot/2.0"; do
  printf '%-18s %s ' "$UA" "$(curl -sS -o /dev/null -A "$UA" -w '%{http_code}' https://www.boardsesh.com/)"
  curl -sSI -A "$UA" https://www.boardsesh.com/ | grep -ci '^x-vercel-id' | sed 's/^/reached-vercel:/'
done
```

#### After the www HTML cache rule applies (#4652)

Run these in order. Step 4 is the one that matters: a cached RSC redirect is the
failure this rule was designed around, and it is invisible until a browser hits
it. Use `-o /dev/null -D -` (a GET) rather than `-I` — a HEAD is a different
cache entry.

```bash
L='https://www.boardsesh.com/kilter/homewall/7x10-full-ride/main_aux/40/list'
show() { curl -s -o /dev/null -D - "$@" | grep -iE '^(HTTP|cf-cache-status|age|location|cdn-cache-control|set-cookie)'; }

# 1. Anonymous list page: DYNAMIC before the rule, MISS then HIT after it.
show "$L"
show "$L"

# 2. Board-specific climb links always bypass. For public catalogue HTML
#    use the activation checks above.
show 'https://www.boardsesh.com/b/<board-slug>/40/view/<climb-uuid>'

# 3. Signed in: BYPASS, every time. Paste a real session cookie from a logged-in
#    browser (DevTools -> Application -> Cookies).
show -H 'Cookie: __Secure-next-auth.session-token=<paste>' "$L"

# 4. THE ONE THAT MATTERS. The RSC request must stay uncached, and — critically —
#    must not have poisoned the entry for everyone else.
show -H 'RSC: 1' "$L"          # expect: 307, location .../list?_rsc, cf-cache-status BYPASS
show "$L"                      # expect: STILL 200 HTML. A 307 here means the rule is broken.
show "$L?_rsc"                 # expect: BYPASS

# 5. A user-specific filter must never share the anonymous entry.
show "$L?onlyDrafts=true"      # expect: no cdn-cache-control, cf-cache-status BYPASS
```

Expected: step 1's second call is `HIT` with a growing `age`; step 3 and steps
4–5 are all `BYPASS`; step 4's middle call is a 200 HTML document, not a
redirect. **If step 4's middle call returns a 307, purge immediately** —
Caching → Configuration → Purge Everything in the dashboard (there is no purge
tooling and the CI token has no `Zone.Cache Purge` scope) — then set
`enabled: false` on the rule in `infra/cloudflare/config.ts` and re-apply.

Then confirm it actually moved the needle: Railway `web` CPU and the Postgres
query rate should fall, and Cloudflare Analytics → Caching should show a
non-trivial cached share of HTML requests on www.

Rolling back is the usual one-liner: `enabled: false` on
`boardsesh:www-html-edge-cache` and `vp run cf:apply -- --apply`. That stops new
entries but does **not** evict what is already cached, so pair it with a purge
whenever the reason for rolling back is a wrong cached response.

Expect Ahrefs and Semrush at `403 reached-vercel:0`; Brave, Google and Bing at
`200 reached-vercel:1`.

After the static-assets cutover, confirm R2 domain activation, valid TLS,
no public listing, and identical catalog-object bytes through both `HEAD`
and cross-origin `GET`. Check CORS again without an Origin header:

```bash
dig +short assets.boardsesh.com
curl -sS -o /dev/null -w '%{http_code}\n' https://assets.boardsesh.com/
curl -sSI -H 'Origin: https://www.boardsesh.com' \
  https://assets.boardsesh.com/static/v1/<catalog-object>
curl -sS -H 'Origin: https://www.boardsesh.com' -o /dev/null -D - \
  https://assets.boardsesh.com/static/v1/<catalog-object>
```

The live hostname must resolve through Cloudflare rather than the retained
Tigris CNAME, and the bucket root must not expose an object listing. Object
responses must include the image's correct content type,
`cache-control: public, max-age=31536000, immutable`, and
`access-control-allow-origin: *` with and without Origin. Warm the same immutable
object again and confirm `cf-cache-status: HIT`; compare its SHA-256 with the
signed R2 object and the retained Tigris source.

Then confirm the compute actually fell — the point of the exercise. Rerun the
route breakdown a day later and compare against the table above:

```
get_runtime_logs since=6h group_by=route source=["serverless"] environment=production
```

### CI auto-apply

`production-deploy.yml` runs `vp run cf:apply -- --apply` on pushes to main
that touch `infra/cloudflare/` or the apply script (and on manual dispatch),
reading `CLOUDFLARE_API_TOKEN` from the GitHub **Production** environment
secrets: `gh secret set CLOUDFLARE_API_TOKEN --env Production`. A failing job
means unapplied drift — run the dry-run locally to see the plan.
R2 custom-domain convergence is included in the same job; the live assets domain
does not require a separate Tigris registration or manually managed DNS record.

A **blocked** zone-SSL change is the one failure a merge cannot clear: pushes
deliberately resolve `--allow-zone-ssl` to empty, so `cf:apply` re-plans the same
change, skips it, and exits non-zero on every subsequent push. Clear it once, by
hand — either `Actions → Production Deploy → Run workflow` with
**cloudflare_allow_zone_ssl** ticked, or by setting the mode in the dashboard.
Before flipping the zone, check that every **proxied** hostname's origin serves a
publicly-trusted cert for its exact name, since the mode is zone-wide:

```bash
# Proxied hosts resolve to Cloudflare IPs (104.21.x / 172.67.x); DNS-only hosts
# resolve straight to the origin and the zone SSL mode does not govern them.
for H in www ws updates app; do
  echo "$H: $(dig +short "$H.boardsesh.com" A | tr '\n' ' ')"
done

# For each proxied host, ask its origin for the cert it would show Cloudflare.
# Railway's edge selects the cert by SNI, so any Railway hostname reaches the
# right one — the app name below is not load-bearing, `-servername` is.
openssl s_client -connect backend-production.up.railway.app:443 \
  -servername ws.boardsesh.com </dev/null 2>/dev/null |
  openssl x509 -noout -subject -issuer -dates

# Vercel-backed hosts answer on their CNAME target the same way.
openssl s_client -connect cname.vercel-dns.com:443 \
  -servername www.boardsesh.com </dev/null 2>/dev/null |
  openssl x509 -noout -subject -issuer -dates
```

`updates.boardsesh.com` is Railway too, so it takes the first form with its own
`-servername`. `app.boardsesh.com` is Pages — the origin is Cloudflare itself, so
there is nothing to check.

Measured 2026-08-25: `www` (Vercel), `ws` and `updates` (Railway) are the only
proxied origins and each serves a Let's Encrypt cert for its exact hostname, so
`strict` is safe. `ota.boardsesh.com` is DNS-only and unaffected;
`*.preview.boardsesh.com` rides a Cloudflare Tunnel, which does not use the
zone's origin-encryption mode. The apex became proxied with the redirect rule
above, but it is originless — there is no origin connection for the zone SSL
mode to govern, so it needs no cert check.

### Rollback

For a bad board-render cache rule, set the matching rule's `enabled` field to
`false` in `infra/cloudflare/config.ts` and run `vp run cf:apply -- --apply`.
For a bad renderer deployment, roll back the web and Railway releases together;
the compatibility path remains routed to Railway. Grey-cloud `ws` only for a
Cloudflare proxy incident, because doing so removes edge caching from both image
endpoints and sends their full load directly to Railway.


### Analytics consent and shared HTML caches

Consent does not vary the HTML cache key. The root layout always includes the
banner and analytics components; a pre-paint client script parses the
boardsesh-consent cookie and marks html[data-consent]. CSS hides an already
answered banner. Never branch server rendering, CDN headers or cache keys on
this cookie: opposite choices must receive identical list/climb HTML and
resolve their SDK behavior locally. The cookie is Secure, SameSite=Lax,
Path=/, one year, and Domain=.boardsesh.com on production so www and the Expo
browser app share the choice. Embeds show no banner and send no product
analytics; kiosks show no banner and use minimal operational telemetry.


### Site icon and web app manifest

www answers `/favicon.ico`, `/icon.png` and `/manifest.webmanifest` with
`Cache-Control: public, max-age=86400`, so browsers and Cloudflare may keep them
for a day. That is one day in total: Cloudflare passes on the age of its copy,
and the browser subtracts it. The rule is in `packages/web/config/site-icon-headers.mjs`,
which `next.config.mjs` adds to its `headers()`.

- `.ico` and `.png` are on Cloudflare's
  [default list of cached extensions](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/),
  so the header is all the edge needs.
- `.webmanifest` is not on that list, so the cache rule
  `boardsesh:next-static-edge-cache` names `/manifest.webmanifest` on www. It
  shares the rule for `/_next/static/` because the Free plan has ten cache rules
  and all ten are in use. The rule is in `infra/cloudflare/next-static-cache.ts`.
- A request with an `rsc` header does not get this `Cache-Control`. Next answers
  `RSC: 1` with a 307 to `?_rsc`, and with a lifetime on it Cloudflare could keep
  that redirect under the URL of the file. The rule for the manifest leaves
  these requests out as well, and a rule for another of these paths must do the
  same: `not (any(http.request.headers["rsc"][*] != ""))`.
- The link tag of `/favicon.ico` has a content hash in its query, so a new
  favicon is a new URL. The link tags of `/icon.png` and the manifest have none,
  so those two and a plain `/favicon.ico` are at most a day behind a deploy. To
  replace Cloudflare's copy sooner, purge the URL in the dashboard: Caching,
  Configuration, Custom Purge. A browser that has the old file keeps it until
  its day is over.
- A manifest from an earlier deploy keeps working. The icons it names have
  permanent URLs on the static asset host; see
  [static-assets.md](static-assets.md#recovery-and-retention).

### Anonymous marketing HTML (#8140)

The `boardsesh:www-marketing-html-edge-cache` rule uses the exact paths in
`packages/web/app/lib/marketing-page-cache.ts`. Cloudflare honors a dedicated
TTL on successful anonymous HTML. Browsers and other CDNs receive no-store.

| Public document | Maximum edge lifetime | URL count |
| --- | --- | --- |
| English app guides, hub and comparison | 30 days | 6 |
| About, For gyms and Bring your logbook | 30 days | 18 |
| Homepage, legal and privacy | 24 hours | 18 |
| Boards, gyms and the three gym facets | 1 hour | 30 |
| Spray wall finder | 15 minutes | 6 |

The five translated prefixes are `/de`, `/es`, `/fr`, `/it` and `/zh-CN`.
Translated documents save language after hydration so shared HTML never sets a
cookie. Without JavaScript a direct visit preserves the URL language for that
page only. Unprefixed pages with a saved language bypass the cache for the
redirect, except the English-only guides. Queries, credentials, session cookies,
router traffic, redirects, errors and responses setting cookies stay outside.
Gym MCP, support, playlists, build plans and account pages have no entry.
Directory renders must opt in after successful public data and rollout checks.

#### Activation and invalidation

Use the existing web Cloudflare purge token, zone ID and backend revalidation
secret documented under public catalogue climb HTML. Additionally configure
the same dedicated `MARKETING_REVALIDATE_SECRET` on Railway production web and
GitHub Production. With that secret absent only the original seven documents
retain their five-minute policy. The first render may bypass during the shared
Cloudflare permissions probe. No page waits for the probe.

On deployment the asset publisher compares the new source to the live release
and last successful workflow baseline. It follows page and layout imports and
maps changed translation sections to affected route and language tags. The
production web job submits known tags to `/api/internal/revalidate-marketing`
after origin smoke. Unrelated deploys retain cached HTML and hashed assets.
Changes to the route registry currently refresh all registered marketing pages.
The dependency scan does not infer external data changes or runtime-generated
imports. Update its mapping when adding indirect dependencies or translation
namespaces. A failed purge fails the workflow without rolling back a healthy
origin. Retry after checking credentials. Purge removed URLs separately.

Backend mutations use `REVALIDATE_SECRET` and the same endpoint with
`{"group":"gyms"}` or `{"group":"spraywalls"}`. After changing a board launch
flag externally, POST `{"group":"boards"}` with that bearer token to expire
the server flag and both board and gym directories. Repeat the appropriate
group after out-of-band imports or web-revalidate warnings. Verify HTTP 204,
wait 15 seconds, then check for MISS followed by HIT in one location.
Notifications are best effort. Missed invalidations can leave stale entries
until expiry. The in-flight render guard assumes one active web process.

Shared marketing HTML must contain deterministic platform markup and no recent
beta cards. Fresh beta waits for session resolution, sends a signed-in viewer's
token, and keys its browser cache by account and login. Its query runs near the
viewport and preserves the backend's per-response visibility check when a video
becomes private. Store/platform selection happens after hydration.
Shared screenshot frames reserve their space, but their image URLs are only
attached after browser platform detection. A `noscript` image remains available
without JavaScript. This avoids fetching Android captures and then their iOS
replacements on Apple browsers.

Next normalizes middleware requests by removing Flight headers and `_rsc`.
Middleware exclusions alone therefore cannot identify every router request.
The final response guard requires `text/html` and rechecks the Node request
before keeping the marketing TTL. It withdraws ordinary and CDN cache
directives on Flight/non-HTML responses, ineligible requests, redirects, errors
and responses setting cookies, while preserving intentional board 308s.

After deployment check a repeated anonymous GET, a signed-in request, an RSC
request and a saved-language redirect. Only the anonymous HTML should hit.
For rollback disable the marketing edge rule and purge existing marketing tags
before restoring eligibility. Board climb caching has a separate rule.
