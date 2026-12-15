# docs.boardsesh.com

The help pages, FAQ and public developer documentation are a static Fumadocs
export in `packages/docs`. Cloudflare Pages hosts the export in the
`boardsesh-docs` project. Every document has a language prefix: `en`, `es`,
`fr`, `de`, `it` or `zh-CN`. English catalog locale `en-US` maps to `en`.

## Provisioning and the first deployment

1. Approve the Production environment gates. The jobs use the existing
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets; the token needs
   Account Cloudflare Pages Edit on the Boardsesh account.
2. Before applying DNS, `scripts/ensure-docs-pages.mjs` creates the direct-upload
   `boardsesh-docs` project with production branch `main` when missing, then
   attaches `docs.boardsesh.com`. Existing matching resources are left intact;
   unexpected ownership or authentication failures stop the job before DNS.
3. Cloudflare apply converges the CNAME to `boardsesh-docs.pages.dev`. The docs
   job waits for successful or skipped Cloudflare/static-asset jobs, builds the
   export, rechecks project/domain ownership, then publishes with Wrangler.
4. Confirm root language negotiation, `/en`, `/favicon.ico`, and an unknown
   route. Unknown routes must return 404 rather than an HTML shell with 200.

Registering the custom domain with Pages must precede its CNAME. A CNAME alone
is not a Pages domain association and can leave the host returning a Cloudflare
error. Domain activation can depend on DNS; provisioning does not wait for an
active certificate before DNS is applied. The post-publish smoke check verifies
the public host.

### Repair missing Pages resources without a local token

1. Open Actions → Provision Docs Pages → Run workflow, selecting `main`.
2. Approve its Production environment gate. It only creates/verifies the fixed
   project and custom domain; it does not change DNS, upload files or deploy any
   other application. The existing docs publication hold remains in force.
3. After provisioning succeeds, retry only the failed `deploy-docs` job in the
   original Production Deploy run. A full manual Production Deploy selects all
   targets and is not needed for this resource-only repair.
4. Check the public host using the smoke cases above. Project creation alone
   does not prove that the export has been published or the domain is active.

The recovery workflow uses only GitHub's Production-scoped secrets and does not
print them or require a local Cloudflare token/OAuth session. Its success does
not advance Production Deploy's shared last-successful deployment baseline.
With Cloudflare dashboard access, the equivalent manual repair is to create the
same direct-upload project and attach the same custom domain, then retry the
docs job. Keep file/Function publishing in Wrangler rather than dashboard upload.

In the dashboard's Create application screen, use the small **Looking to deploy
Pages? Get started** (or **Continue to Pages**) link at the bottom before choosing
Direct Upload. The default creation flow creates a Worker. Confirm that the
project address is `boardsesh-docs.pages.dev`, rather than an address ending in
`workers.dev`, before attaching the domain. Leave the repo-managed DNS record
unchanged when correcting this project-type mistake.

Help and FAQ pages are indexable. Developer documentation has its own
publication gate; invitation pages remain `noindex, follow` independently of
hosting, while unavailable developer pages are excluded from the export.

## Deployment

`production-deploy.yml` detects a separate `docs` target. Docs-only edits do
not rebuild www, the backend or the Expo app. Shared docs links, tokens,
catalogs, schemas and shell icons rebuild docs too. The job runs
`vp run build:docs`, including the export checks, copies the Pages files into
the export, and publishes with `vp dlx wrangler@4 pages deploy`.

Wrangler runs from `deploy/docs-subdomain`, keeping `functions/index.ts` beside
the static output rather than copying it into that output. This also preserves
the Function's import of the shared docs locale table. `_routes.json` invokes
the Function only for `/`; documents, icons, search and chunks are static.

Search downloads one index per language from `/api/search/<lang>`. The file has
no extension, so `_headers` gives it `application/json` and Cloudflare
compresses it; without that it went out as 1.1 MB of `application/octet-stream`.
The export check budgets each index at 416 KiB gzipped (about 390 KiB in
December 2026; each help page adds roughly 12 KiB per language) and 2 MiB uncompressed.

The smoke check retries edge propagation and verifies the root's 302,
the German language redirect, `/en`, the favicon, and a real 404. The deploy
job participates in the production failure and success reports.

## Hold and rollback

Set the **repository** variable `DOCS_DEPLOY_HOLD` to a nonempty reason before
using the Pages dashboard's rollback. The hold skips docs publishing and writes
a visible run summary and posts a hold notice to the deploy Discord channel
when its webhook is configured; www, backend and app deployments continue independently.
Environment-scoped variables are unavailable to the job-level hold condition.

In Workers & Pages → `boardsesh-docs` → Deployments, roll back to the last
known-good production deployment. Confirm `/en` and its assets before declaring
recovery. A rollback restores files and the Function together. It does not
change DNS. Clear `DOCS_DEPLOY_HOLD` when ready to publish again, then merge a
docs-path change to trigger a fresh docs deployment. Later successful production
runs can advance the shared deployment baseline past a held docs change, so
re-running an old push run does not reliably detect it. Manually dispatching
Production Deploy on `main` also resumes publishing, but deliberately deploys
every target rather than docs alone.

## Root language redirect

The root Function reads the weighted `Accept-Language` header and falls back
to English. Positive regional language tags map to the six supported languages;
a zero-quality regional range excludes only matching supported tags, so
`de-CH;q=0` does not exclude `de`, while `zh;q=0` excludes `zh-CN`.
The 302 response preserves query parameters and carries
`Cache-Control: private, no-store` and `Vary: Accept-Language`. The Function sets
these headers itself because Pages `_headers` does not apply to Function responses.
Explicit locale URLs never negotiate or redirect.

No shared docs preference cookie is currently written. www's `boardsesh-locale`
cookie is host-only, so it is not available to docs; `NEXT_LOCALE` is not written
by either app. Cross-subdomain saved preferences require a separate cookie policy
and migration. Use explicit locale links to preserve a choice today.

Cloudflare Pages serves the English static `404.html` for missing documents in
every locale. Localized not-found layouts are not part of this static export.

## Cut-over order

Publish and verify help, developer HTML, Markdown and API reference pages before
merging the mobile or www cut-over. Keep cross-origin www redirects temporary
(307) for **14 days after their production deployment**. Record that deployment
date in the cleanup PR; only then may the prepared permanence change merge.
Only explicit locale-prefixed URLs become permanent (308) after that soak.
Unprefixed URLs, including cookie-selected languages and the English fallback,
stay temporary (307) so changing or clearing the language preference takes effect.
Do not remove an existing www page before its matching docs page is live.

### Moving another www page after the cut-over

`DOCS_REDIRECTS_PERMANENT` is already `true`, so a new entry in
`LEGACY_DOCS_REDIRECTS` (`packages/shared/docs-links`) would skip the soak. Give
the entry `soak: true`: `buildDocsRedirects()` then keeps every rule for it 307.
Remove the flag 14 days after the production deployment, in its own PR.

`/spraywalls` moved this way on 2026-12-08. It redirects to
`/<lang>/help/spray-walls#how-it-works`, the guide that absorbed the landing
page. The exact-match source leaves `/spraywalls/find` on www: that directory
reads live walls from the database and cannot be a static docs page.

Add the docs property to Search Console after the public content deployment.

## Gym admin screenshots

The gym help pages (claim-your-gym, gym-boards, run-your-gym, gym-wall-displays) show website captures from
`packages/docs/media/images/help/gym/`. A Playwright suite takes them, so a Manage gym change is one command to
re-shoot:

1. Start the dev stack with `vp run dev`. Note the backend port it prints.
2. Run `BACKEND_PORT=<that port> vp run help:gym-shots`. It takes about 25 seconds.
3. Run `vp run generate:static-assets` so the new images get catalog entries, then copy each changed size from
   `packages/web/e2e/help-screenshots/gym-shots.json` into the page's `width`/`height` props. `help-content.test.ts`
   fails until they match.

The suite (`packages/web/e2e/help-screenshots/`, Playwright project `help-screenshots`) runs only on the local dev
stack and never in CI. It signs in as the test user and keeps one fixture gym, Crimp Factory, with two of the test
user's boards and one wall display, created through the GraphQL API on the first run and reused after. Three things
have no API, so it writes them to the dev database and Redis directly: an unclaimed gym (Sendhaus Climbing) for the
claim shots, and one lit climb per board, in `board_climb_events` and the `board:<id>:history` list the wall display
reads. The kiosk liveness chip is pinned by rewriting the `GetGymKiosks` response in the browser, so "Live" and
"Reinstall on TV" are shot without waiting for a real TV.

Captures are 1280 × 800 at 2x, cropped to the manage screen or a dialog, and saved as webp at most 1600 px wide
(quality 87). `<Screenshot variant={"desktop"} />` shows them at half their pixel width at most, so a small dialog is
not stretched across the column.
