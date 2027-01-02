# Feature flags

Two kinds, and they fail in different ways.

**Client flags** (`FEATURE_FLAG_KEYS` in `packages/web/app/flags.ts`) resolve in the browser via `FeatureFlagsProvider`. They hide a control. If PostHog is slow or unreachable the control stays hidden and nothing else happens.

**Kill switches invert that default, deliberately.** A flag named `*-kill` gates a shipped feature and an unresolved read means _not killed_, i.e. the feature is on — the opposite of the rule above. The reason is the same asynchrony: a positive flag reads as OFF for the first frames of a cold open, which for a surface whose off-state is a redirect means the visitor watches a redirect flash before the flag lands. `anonymous-climb-view-kill` (mobile, `useAnonymousClimbViewEnabled`) is the worked example — its off-state is the login wall the feature exists to remove, so a flash of it on arrival would defeat the whole surface. Read a kill switch as `useFeatureFlag(key) !== true`, never `=== false`, so a missing key and an unresolved one both mean on.

**Server flags** (`SERVER_FEATURE_FLAG_KEYS`) resolve during SSR via `getServerFeatureFlag` and decide whether a route renders at all — with one off, its route is a plain `notFound()`. A client-resolved flag could not do this: by the time the browser knows the answer the HTML has already shipped.

The registry holds `developer-console` for the signed-in partner console at `/developers/apps`, `cnc-packs` for `/build-plans`, and `directory-reports` for the Report a problem entry points. `cnc-packs` resolves with `allowAnonymous: true` so visitors can discover build packs before signing in. `/gyms` and its facet routes render for everyone; their former `gyms-directory` gate is gone. The diagnostics endpoint answers any key you name.

`developer-console` is also one of eleven flags the backend reads: before every developer console operation it asks PostHog the same question for the same `users.id` (`packages/backend/src/auth/partner/developer-access.ts`; the key is `PARTNER_DEVELOPER_CONSOLE_FLAG` in `@boardsesh/auth-protocol`, so the two cannot drift). Target it by `distinct_id` only, never by email, a cohort or another person property: anyone holding the public project token can set those on their own person. The backend's rules are in "Who is invited" in [integration-platform.md](../integrations/integration-platform.md#what-the-backend-does-today-f12).

The second is `directory-reports`, the switch for Report a problem on boards and gyms. It is one answer for the whole service (PostHog evaluates it for the fixed id `system:directory-reports`, so turn it on with a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed. www reads it too, for the same id (`isDirectoryReportsEnabled`, in `SERVER_FEATURE_FLAG_KEYS`), and renders the Report a problem entry points only while it is on; set the override on both the backend and the web deployment. See "The `directory-reports` flag" in [directory-reports.md](../product/directory-reports.md#the-directory-reports-flag).

The third, `directory-setup-suggestions`, sits on top of it: the switch for the setup fields on "Set up wrong", and for a suggestion changing a board at a gym nobody runs. Same shape: one answer for the whole service (the fixed id `system:directory-setup-suggestions`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed. Off, the backend still stores a suggestion but always sends it to review; the app and www hide the setup fields. www reads it through `isDirectorySetupSuggestionsEnabled` (in `SERVER_FEATURE_FLAG_KEYS`) on the gym page and the board list. Set the override on the backend and the web deployment alike. Turning it off leaves www list pages the CDN already cached offering the setup fields for up to a day; a suggestion sent from one is stored and goes to review, never changing the board. See "The `directory-setup-suggestions` flag" in [directory-reports.md](../product/directory-reports.md#the-directory-setup-suggestions-flag).

The fourth, `developer-registration`, is the pause for new partner app registration (`packages/backend/src/services/partner-registration-flag.ts`), backend only. Same shape again: one answer for the whole service (the fixed id `system:developer-registration`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed. It gates two console operations in `PARTNER_OAUTH_MODE=open`: registering an app and asking for a developer email proof; existing apps, consent, tokens and `/v1` never read it. Fail-closed is the right direction for it too: a pause is the lever for strangers misbehaving, so a PostHog outage must not reopen registration, and closing only delays new apps. That makes the flag a stage D prerequisite: in `open`, a flag PostHog does not have reads as paused. A pause nobody chose (the flag missing, no key, a bad host, no answer) logs one error per replica per hour, and boot logs the state registration starts in. In `allowlist`, PostHog is not asked and only `developer-registration=false` pauses. See "Pausing registration and banning a developer" in [integration-platform.md](../integrations/integration-platform.md#pausing-registration-and-banning-a-developer).

The fifth, `moonboard-logbook-import`, opens the once-off MoonBoard logbook import (`packages/backend/src/services/moonboard-logbook-import-flag.ts`), backend and app. Same shape: one answer for the whole service (the fixed id `system:moonboard-logbook-import`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed; only a boolean `true` opens it. Closed (or with no usable `MOONBOARD_CREDENTIALS_SECRET`), `POST /api/moonboard-migration/account` and `POST /api/moonboard-migration/request` answer 503 with `code: moonboard_import_closed` before the request body is read, so no MoonBoard login is read or stored; status, cancel and unlink always answer, and every 200 answer carries `importOpen` so the app can tell. Turn it on only once the import runs. See "The app" in [moonboard-migration.md](../backend/moonboard-migration.md#the-app).

The sixth, `partner-climb-images`, opens the partner climb image API (`packages/backend/src/services/partner-climb-images-flag.ts`), backend only. Same shape: one answer for the whole service (the fixed id `system:partner-climb-images`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed. Off, `GET /v1/logbook/images` and every image URL it minted (`GET /v1/images/{token}.{ext}`) answer `404 not_found`, as if neither existed; the rest of `/v1` never reads it. Turning it off does not reach images the Cloudflare edge already holds: they stay served until their cache time runs out, at most a day, unless purged (see "Partner climb image cache rule" in [cloudflare.md](./cloudflare.md#partner-climb-image-cache-rule)). On is not enough by itself: an app that has not accepted the developer terms named by `PARTNER_IMAGE_TERMS_VERSION` in `@boardsesh/auth-protocol` (`2026-12-07`, the first with "Climb images") gets `403 terms_required`. For public Kilter previews, switching this off sets `image` to null and makes the JPEG route return 404. See "Climb images" in [partner-api.md](../integrations/partner-api.md#climb-images).

The seventh, `year-recap-push`, is the switch for the once-a-year "Your {year} on the wall is ready" push (`packages/backend/src/services/year-recap-push/flag.ts`), backend only. Same shape: one answer for the whole service (the fixed id `system:year-recap-push`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, it fails closed, and only a boolean `true` opens it. Off, the sweep reads no climber and queues nothing, and a push already queued is dropped when its turn comes; while PostHog does not answer, a queued push waits and retries instead of being dropped. Rules, the dry run and how to turn it off: [year-recap-push.md](../product/year-recap-push.md).

The eighth, `gym-comps`, is the switch for gym competitions (`packages/backend/src/services/gym-comps-flag.ts`), backend only for now. Same shape: one answer for the whole service (the fixed id `system:gym-comps`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed. Off, every comp read (`gymComps`, `compSetup`, `comp`) answers an empty list or null and every comp write is refused with `FEATURE_DISABLED`; the comp rows stay where they are, so turning it back on brings them back unchanged. See [gym-comps.md](../product/gym-comps.md#the-gym-comps-flag).

The ninth, `contribution-points`, gates reading the contribution points ledger (`packages/backend/src/services/contribution-points/read-flag.ts`), backend and app. Same shape: one answer for the whole service (the fixed id `system:contribution-points`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, it fails closed, and only a boolean `true` opens it. Off, `myContributionStanding` and `myContributionHistory` answer null, as for a signed-out caller. It gates reads only: the worker keeps writing the ledger while it is off, and `CONTRIBUTION_POINTS_WRITES=off` is the separate switch that stops it. PostHog holds one flag for this key, so the release conditions are the rollout: during QA, one condition on `distinct_id` listing `system:contribution-points` plus each tester's user id; at launch, replace it with a plain 100% condition. Never add a 100% condition while testers are the audience, because it opens the feature to every climber. The two points reads, and so the app's Points shelf on your own Profile, the referral dashboard's Community builder bar and its pushes all ask per person too (the service-wide answer AND the climber's own, `isContributionPointsShownTo`), so the tester ids are what keep them to testers. See [contribution-points.md](../product/contribution-points.md).

The tenth, `contribution-points-public`, holds back other climbers' rungs (`isPublicStandingServiceOn` in the same `read-flag.ts`), backend only. Same shape: one answer for the whole service (the fixed id `system:contribution-points-public`), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, it fails closed, and only a boolean `true` opens it. Off, `PublicUserProfile.contributionStanding` is null on every profile and `ContributionStanding.shownOnProfile` is false, so the Profile's Points caption never claims visitors see a rung. It opens nothing by itself: the field also needs `contribution-points` on for the service, for the profile's owner and for the viewer, a public account and a rung. A signed-out viewer has no person answer, so `contribution-points-public-signed-out` (below) decides for them. Keep it off until the dry run has calibrated the ladder, so a rung other climbers have seen does not drop. To turn it on, give `contribution-points-public` a plain 100% condition in PostHog (or `contribution-points-public=true` in the backend's `FEATURE_FLAG_OVERRIDES`); during QA the testers' person answers to `contribution-points` still keep public rungs to testers, shown to testers only. See "Public rung" in [contribution-points.md](../product/contribution-points.md#public-rung).

The eleventh, `contribution-points-public-signed-out`, lets signed-out visitors see other climbers' rungs (`isPublicStandingServiceOnFor` in the same `read-flag.ts`), backend only. Same shape: one answer for the whole service (the fixed id `system:contribution-points-public-signed-out`), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, it fails closed, and only a boolean `true` opens it. It lets signed-out visitors in and nothing more: they still need `contribution-points` and `contribution-points-public` on for the service, and the owner's own `contribution-points` answer on, a public account and a rung. It exists because a signed-out visitor has no person to bucket: asking `contribution-points` under one fixed anonymous id would put every signed-out visitor in or out together, and PostHog's hash puts such an id inside any rollout of about 24% or more, while most signed-in climbers would still see nothing. Person answers always apply: there is no launch mode in which the backend stops asking the viewer's and each owner's `contribution-points` answer. Rollout order for public rungs: first `contribution-points` to a plain 100% condition, then `contribution-points-public`, then `contribution-points-public-signed-out`. To roll back, turn `contribution-points-public-signed-out` off first. The backend reads all three whole-service answers at boot and keeps them warm with the shared system-flag refresh, so a request rarely waits on PostHog for them.

The twelfth, `gym-notices`, is the switch for a gym's notice to its climbers (`packages/backend/src/services/gym-notices-flag.ts`), backend only for now. Same shape: one answer for the whole service (the fixed id `system:gym-notices`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed. Off, `gymNotice` answers null, `Gym.viewerCanPostGymNotice` is false, and posting, removing and reporting are refused with `FEATURE_DISABLED`; the admins' queue of reports stays open, and turning it back on brings back the notices that haven't run out. Keep it off until the app has a screen for that queue. See [gym-notices.md](../product/gym-notices.md#the-flag).

The thirteenth, `gym-guest-wifi`, is the switch for a gym's guest Wi-Fi (`packages/backend/src/services/gym-guest-wifi-flag.ts`), backend only for now. Same shape: one answer for the whole service (the fixed id `system:gym-guest-wifi`, so a plain 100% condition), `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed. Off, `gymGuestWifi` and `revealGymGuestWifiPassword` answer null, `Gym.viewerCanShareGuestWifi` is false and saving is refused with `FEATURE_DISABLED`; removing stays open. Set `GYM_WIFI_SECRET` on the backend before turning it on: without that key no password can be saved. See [gym-guest-wifi.md](../product/gym-guest-wifi.md#the-flag).

`logbook-import-onboarding` is read per person, not per service: the backend asks PostHog for the climber's `users.id` (`createPersonServerFlag`, as `cnc-packs` does) before it queues a logbook arrival push, `FEATURE_FLAG_OVERRIDES` decides it on or off, and it fails closed. The app gates the screens with the same key; the backend leaves the offer, status and arrival reads ungated so a tester's in-app override works. Target it by `distinct_id` only. See [logbook-import-onboarding.md](../product/logbook-import-onboarding.md#the-flag).

`gym-picks` is read per person too: before `gymPickOptions` and `setGymPicks` the backend asks PostHog for the staffer's `users.id` (`packages/backend/src/services/gym-picks-flag.ts`), `FEATURE_FLAG_OVERRIDES` decides it on or off, and it fails closed with `GYM_PICKS_CLOSED`. Reading a gym's picks (`gymPicks`) is never gated, so a gym keeps its picks while the flag is off. Target it by `distinct_id` only. See [gym-picks.md](../product/gym-picks.md#the-flag).

`gym-beacons` is read per person as well: before a gym's devices are listed, added or moved the backend asks PostHog for the staffer's `users.id` (`packages/backend/src/services/gym-beacons-flag.ts`), `FEATURE_FLAG_OVERRIDES` decides it on or off, and it fails closed with `GYM_BEACONS_CLOSED`. Removing a device and the public file of devices are never gated. Target it by `distinct_id` only. See [gym-beacons.md](../product/gym-beacons.md#the-flag).

`climb-video-posting` and `climb-video-watching`, for videos on a climb, are read both ways (`packages/backend/src/services/hosted-beta/switches.ts`), backend only. First the backend asks once for the whole service whether the flag is on for everyone, then, if not, for the climber's `users.id`. So testers can be let in one by one, and somebody signed out gets in only at a plain 100%. "Everyone" is a fixed id that a percentage rollout reaches last (`system:climb-video-posting:15906` and `system:climb-video-watching:197411`), never `system:<flag>`: with that one, a 60% rollout could have opened watching to everybody. The place of an id follows from the flag key, so a new key needs a new id, and the test says so. `FEATURE_FLAG_OVERRIDES` decides both on or off, they fail closed, and `HOSTED_BETA_ENABLED` stands above both. Target testers by `distinct_id`, never by a property. See [hosted-beta.md](hosted-beta.md#switches).

`climb-video-ranker-<name>` puts one climber on another order for [the video feed](../product/video-feed.md#adding-a-ranker) (`packages/backend/src/services/climb-video-feed/rankers.ts`), backend only and one boolean flag per order on trial. Off, signed out or without an answer means the first order. There is none on trial now.

`gym-finder-v2-web` picks which page `/gyms` and its facet routes render, not whether they render (`packages/web/app/gyms/finder/finder-flag.ts`): on, the full-viewport gym map; off or unresolved, today's list. It is read per visitor with `allowAnonymous: true`, so testers are targeted by `distinct_id` and every signed-out visitor shares one answer. Signed-out `/gyms` pages fill the edge cache, so the answer behind a shared copy must be one PostHog gave: `override`, `posthog-enabled`, `posthog-disabled`, or `flag-missing`, which can only render the list. A failure to ask (`no-api-key`, `quota-limited`, `http-error`, `request-failed`) renders the list and keeps it out of the shared cache. Turning the flag off is not instant: signed-out visitors keep the edge copy for up to 3600 s (the `/gyms` routes' TTL in `marketing-page-cache.ts`) unless the `gyms` directory tag is purged, which is what `POST /api/internal/revalidate-marketing` with `group: gyms` does (the backend's `invalidateDirectory('gyms')`). Signed-in visitors get the new answer on their next request.

## Gym management is enabled by default

The former `gym-kiosk` rollout flag has been retired from www. Gym editors see
the Manage gym link and setup prompts without waiting for feature flags. The
server and deferred interaction providers still enforce the current viewer and
editor permissions. These entry points no longer mount a feature-flag provider.
Keep the PostHog flag enabled while any older deployed web bundle still reads it;
this code cleanup does not change the dashboard flag.

## How a server flag resolves

`packages/web/app/lib/feature-flags/server-feature-flag.ts`, in order:

1. `FEATURE_FLAG_OVERRIDES` — wins over everything, including the dashboard.
2. No PostHog project key in the environment → off.
3. No distinct id (signed out, and the caller did not pass `allowAnonymous`) → off.
4. `POST {POSTHOG_HOST}/flags/?v=2` under a 1.5s deadline, cached 60s per flag+person.
5. Anything that throws, times out, or comes back unparseable → off.

It fails **closed**: a flag exists because the surface is not ready for everyone, so an unreachable PostHog must not open the gate.

Every step returns a `reason` alongside the boolean, because failing closed and failing silently are not the same thing:

| reason                                 | what it means                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `override`                             | `FEATURE_FLAG_OVERRIDES` decided it, ON or OFF                                                                                                                             |
| `no-api-key`                           | no `POSTHOG_PROJECT_KEY` / `NEXT_PUBLIC_POSTHOG_KEY` in the runtime env                                                                                                    |
| `no-distinct-id`                       | nobody signed in and the caller did not pass `allowAnonymous`                                                                                                              |
| `posthog-enabled` / `posthog-disabled` | PostHog evaluated the flag. The gate is working                                                                                                                            |
| `flag-missing`                         | 200 OK, flag not in the payload — the key does not exist in the project this api key belongs to. A typo, a renamed or deleted flag, or a key pointing at the wrong project |
| `quota-limited`                        | PostHog has stopped serving flags for the project                                                                                                                          |
| `http-error` / `request-failed`        | non-2xx, timeout, or unparseable body                                                                                                                                      |

The bottom four are "the gate is broken", not "the gate is closed", and each sends one Sentry warning per key per outage — a flag that starts failing fails on every request, so the key latches after the first message and re-arms as soon as PostHog answers again. Repeated warnings for one key therefore mean it recovered and broke again, not that it is noisy.

## The dashboard says 100% and the page still 404s

Ask production. Signed in as a global admin, open:

```
https://www.boardsesh.com/api/internal/feature-flags
```

It is a normal session-cookie-authenticated GET, so the browser you are already signed in with is enough. `?key=<flag>` asks about one flag — any key, not only the registered ones, which is how you check whether the dashboard renamed it. With no key it covers every registered server flag, which while `SERVER_FEATURE_FLAG_KEYS` is empty means `?key=` is the only useful form.

Per flag it reports a 2x2 — cached vs live, signed-out visitor vs you:

- `cached.public` — the entry an anonymous request to the gated route used. **This is the one that 404'd the visitor.**
- `cached.viewer` — the entry your own request to that route used
- `live.public` — an uncached probe as a signed-out visitor (what a crawler gets)
- `live.viewer` — an uncached probe as you

Both halves matter because the cache is keyed per flag **and** per person, so your answer says nothing about theirs. The two `live` probes are uncached, so one request costs 2 PostHog calls per flag (each capped at 1.5s) — negligible at today's handful of keys, worth a thought before `SERVER_FEATURE_FLAG_KEYS` grows long enough that an admin page load fans out dozens.

Read it like this:

- `cached.public` off but `live.public` on → the 60s data cache has not caught up. Wait a minute and reload twice; the first request after expiry still serves the stale answer while it revalidates.
- `live.public` off but `live.viewer` on → the rollout is still person-targeted. A condition matching an email or a cohort cannot match `anonymous-web-visitor`, the single distinct id every signed-out visitor shares. A public launch needs a plain percentage rollout, not 100% of a filtered set.
- `live.public.reason` is `flag-missing` → the flag key and the project key disagree. Check `config.apiKeySource` and that the flag exists in PostHog project 412845 under exactly that name.
- `live.public.reason` is `no-api-key` → the Vercel runtime env has no PostHog key. Every server flag is off, whatever the dashboard says.
- `config.overrides` names the flag → an env override is deciding it, and the dashboard is not being consulted at all.

## The override lever

`FEATURE_FLAG_OVERRIDES` is a comma-separated list, `some-flag` (forces ON) or `some-flag=false` (forces OFF). The parser is `parseFeatureFlagOverrides` in `@boardsesh/analytics`, shared by www and the backend.

**The backend's whole-service flags (`directory-reports`, `directory-setup-suggestions`, `developer-registration`, `moonboard-logbook-import`, `partner-climb-images`, `year-recap-push`, `gym-comps`, `gym-notices`, `gym-guest-wifi`, `contribution-points`, `contribution-points-public`, `contribution-points-public-signed-out`) and the two for videos on a climb take it either way in every environment; for `developer-console` it trusts an "on" only off production.** `developer-console=false` refuses every console operation in every environment, production included, in `allowlist` mode, so www's kill switch closes the operations with the pages. In `open` mode neither service asks `developer-console`, so `developer-console=false` restricts nothing there; use `developer-registration` off to pause new registration or set the backend to `hold`. `developer-console` (on) lets every account in without PostHog only when the backend's `DATABASE_URL` is on this machine, a container or a private network; that is how backend tests, CI, the partner e2e journey and a laptop register apps. Anywhere else, whatever `SENTRY_ENVIRONMENT` or `NODE_ENV` say, the backend ignores the "on" and logs a warning once, because it would open app registration to every account. www's "on" still works in production, so it can show the console pages, but the backend then decides who registers from PostHog alone.

Locally it is the only way in: the browser PostHog client refuses to initialise off a production hostname, so on localhost there is no person and nothing to evaluate against.

**Crawlers are in the same position, on purpose.** Since 2026-09-11 the client also refuses to initialise for a crawler user agent (`isAutomatedCrawlerUserAgent`, the same predicate the Sentry gate uses), so a crawler fetches no flags and every client flag reads as its shipped default. That is the intended answer for a crawler — it should see what an unflagged visitor sees — but it means "Googlebot renders the default UI" is correct behaviour, not a flag bug. Server flags are unaffected: `getPosthogDistinctId` returns `null` for anyone not signed in, so a crawler never had a person to evaluate against there either.

The gate exists because crawlers were not a rounding error in this project. Applebot executes our JavaScript and holds no cookies, so every page load minted a fresh anonymous person and it parsed as "Safari / Mac OS X" — on 2026-09-10 that was 917 "people" against 29 real web visitors, roughly 90% of web product analytics. See the comment on `getPosthog()` in `packages/web/app/lib/analytics.ts` for the full measurement.

In production it is the kill switch and the "I need this reachable now" lever — set it in the Vercel production environment and redeploy. It short-circuits before any network call, so it also keeps a flagged surface up during a PostHog outage. It outranks the dashboard silently, which is why the diagnostics endpoint always reports it.

## Adding a server flag

1. Export the key from `packages/web/app/flags.ts` and add it to `SERVER_FEATURE_FLAG_KEYS` (not `FEATURE_FLAG_KEYS` — the browser provider would fetch a flag no client component reads).
2. Gate the route with `getServerFeatureFlag(KEY, { distinctId, allowAnonymous })`.
3. Pass `allowAnonymous: true` for anything that must eventually be public. Without it a null distinct id short-circuits to off, so the surface stays signed-in-only however the dashboard is configured, and flipping the rollout to 100% changes nothing for visitors or crawlers.
4. Ship `noindex` while the flag is on: a surface that 404s for half its visitors must not be in the index.

## Retiring a server flag

When the surface launches for everyone, delete the gate rather than pinning the
dashboard to 100%: a flag left at 100% is still a PostHog round trip in front of
every render, and still fails closed when PostHog does.

1. Drop the `getServerFeatureFlag` call and the `notFound()` it guarded. Check
   what else used the `getPosthogDistinctId` read feeding it before deleting
   that too — on the directory it also settled the claim call-out's viewer
   state, so it stayed and only moved into the page's existing `Promise.all`.
2. Remove the key from `packages/web/app/flags.ts` and `SERVER_FEATURE_FLAG_KEYS`.
3. Rewrite the gate's tests as "this route renders" rather than deleting them —
   an unconditional surface still has to be reachable on every facet it claims.
4. Archive the flag in the PostHog dashboard; nothing reads it any more.
5. Revisit the `noindex` from step 4 above, but only on its own merits. The
   directory kept its `noindex` past its launch because the reason for it was the
   duplicate-gym queue, not the flag.

## Anonymous bucketing

A percentage rollout puts a climber in a bucket by hashing the flag request's distinct id. Signed
out, that id is one random UUID per app install (`flags-install:<uuid>`,
`packages/mobile/src/lib/anonymous-install-id.ts`, in the app's preference store) or per browser
(`flags-browser:<uuid>`, `packages/web/app/lib/anonymous-flags-id.ts`, in IndexedDB), whatever the
consent answer. Before this, a signed-out climber without consent got a new id every launch or
hard page load, so a 20% rollout re-rolled on every launch, and Allow switched to the SDK's own
anonymous id and re-rolled it once more. Now the bucket holds across launches and across Allow /
No thanks. Signing in moves the climber to the account's bucket once; from then on it follows the
account across devices.

The id is stored without asking, under the ePrivacy "strictly necessary" exemption: kill switches
and staged rollouts need a stable bucket (the argument is in
[analytics-consent.md](../analytics/analytics-consent.md#legal-basis-per-tracker)). www sends it on flag
requests and nowhere else. The app also uses it as the distinct id of its anonymous OTA health
report (`ota-install:<uuid>`), which has no person, no account and no GeoIP. It never lives in
PostHog's own storage, is never sent beside an account id, and is not a device identifier. A
signed-out flag request drops the SDK's own `$anon_distinct_id` and `$device_id`, consented or not:
the anonymous id is the one that merges into the account at sign-in, and bucketing reads
`distinct_id` only. A flag request creates no PostHog person.

The id is replaced 13 months after it was minted. In the app the record also holds the install
time it was minted under (`Application.getInstallationTimeAsync()`), so storage restored onto a
reinstall or a new phone by Android Auto Backup gets a new id. Either way the climber is re-bucketed
once, like a sign-in.

What this means for targeting:

- **Kill switches and percentage rollouts work for everyone**, consented or not, signed in or out.
- **Conditions on what the request carries still work**: OS, app version and build, and the
  proxy's edge-verified country.
- **Conditions on stored person properties or cohorts cannot match a climber who is signed out,
  or who declined.** Signed out, every flag request carries the `flags-install:` / `flags-browser:`
  id, which never has a person, so person-property and cohort conditions miss every signed-out
  climber, consented ones included. (Before, a consented signed-out climber bucketed on the SDK's
  anonymous id, which has a person.) Signed in without consent, the app sends no person traits, the
  account was never identified, and a No thanks erases the PostHog person
  ([analytics-consent.md](../analytics/analytics-consent.md#erasure)). An email- or cohort-targeted flag
  therefore evaluates to its default for both, even when the account's email is on the list.
  Target testers and staff some other way (the QA tester gate, a build property) when it must reach
  them whatever they answered, and do not target signed-out traffic by person property or cohort.

## Client request bursts

www and the mobile app share `createFeatureFlagRequestDeduplicator` from
`@boardsesh/analytics`. Each SDK client holds one in-memory entry for its
`/flags` transport. Identical requests share an in-flight response, and a
complete successful answer can be reused for one second after it arrives.
This removes duplicate requests queued by initialization and subscriptions;
later subscriptions still request refreshed flags.

The key includes the exact URL and rewritten request body, the selected
account, and the effective analytics grant. Mobile also includes the full
flag-authority snapshot, so authentication epochs and unsettled accounts
cannot share answers. Changed inputs immediately replace the entry, including
an account A → B → A round trip. The SDK keeps the original response request
ID; reuse does not manufacture evidence of a newer evaluation.

Failed, malformed, quota-limited and partially evaluated responses are not
retained for subsequent calls. Capture and config requests are unaffected;
mobile's initial `config=true` flags request remains separate from an ordinary
flags reload. Nothing is stored on disk, no refresh timer is added, and no flag
definition or rollout changes. A dashboard change may take up to one extra
second to reach an otherwise identical refresh during that burst.

This targets redundant API requests, which are how
[PostHog bills feature flags](https://posthog.com/docs/feature-flags/cutting-costs).
It does not remove flag checks or sample experiment assignments.

## Mobile flags

`short-share-links` controls outgoing public share URLs on iOS, Android, Expo web
and www. Off or unresolved keeps full URLs. Incoming codes remain readable
independently of the flag. See the [domain and release checks](public-share-links.md).

The app keeps its own copy of the two Report a problem switches, read per climber from PostHog: `directory-reports` (`useDirectoryReportsEnabled`) and, on top of it, `directory-setup-suggestions` (`useDirectorySetupSuggestionsEnabled`): the setup menus on "Set up wrong", "Use this setup" on the review sheet and Undo on the climber-change notice. Both are positive and fail closed, so an unresolved flag shows the plain note field. The plain 100% condition that turns the server copy on turns these on too.

`moonboard-logbook-import` (`useMoonBoardLogbookImportEnabled`) is the app's copy of the backend switch above, read per climber. On, a signed-in climber whose active board is a MoonBoard sees the "Bring your MoonBoard logbook, favorites and lists over" invite once, and the MoonBoard card in Connected apps offers "Bring it all over" where "Request your data" (the email to Moon Climbing) was. Positive and fail-closed: off or unresolved shows no invite and keeps the email. On is not enough by itself: the app also waits for `importOpen: true` from `GET /api/moonboard-migration/status`, so a tester override, a cohort or a partial rollout that turns the app's copy on ahead of the backend's shows nothing, records nothing and keeps the email. The plain 100% condition that opens the backend opens the app too.

`logbook-import-onboarding` (`useLogbookImportOnboardingEnabled`) opens "Bring your logbook", the `/import-logbook` route: one list of Kilter, MoonBoard, Tension and the other Aurora boards, each with where its copy stands, and the sign-in or file path for each. On, Connected apps leads with a "Bring your logbook" row and the logbook's link-your-account card opens the route on the climber's board instead of Connected apps. Off or unresolved, both stay as they were and a deep link to the route lands on Connected apps. MoonBoard rows still need `moonboard-logbook-import`: with it off, the MoonBoard sign-in says copying is not switched on and sends nothing.

`logbook-sessions` (epic #8761) groups the Logbook screen under the session each climb was logged in: a pinned header per session, a summary row, and the climbs in one card, under a glass large-title bar on iOS. Off or unresolved keeps the day dividers, unchanged. `logbook-grouping-kill` wins over it: with the kill switch on the screen keeps the day dividers too. Ticks with no session (Aurora imports, or a session the viewer may not open) fall into day groups with no chevron. Turning it off needs no OTA. The Profile tab's Logbook card does not read it yet.

`long-tasks` puts everything that takes a while (posting videos, board downloads, imports, exports) in one registry, see [long-running tasks](../mobile/long-running-tasks.md). Positive and fail-closed, and nothing on screen uses it yet. **It counts from the next launch.** Read it with `isLongTasksOn()`, never with `useFeatureFlag`: PostHog answers after the start, and a run that changed sides half way would ask the system for its background time twice. So `LongTasksRuntime` keeps each fresh answer on the phone, and a launch goes by what the last one kept. A tester's switch works the same way: set it, force-quit the app and open it again. Turning the flag off reaches a phone at the second start after it: the first one hears it, the next one goes by it.

`native-video-upload` lets the phone's own uploader send a posted video, so it can finish after the system closed the app, see [the native uploader](../mobile/long-running-tasks.md#the-native-uploader). Positive and fail-closed. It counts from the next launch and is kept on the phone the way `long-tasks` is; read it with `nativeUploadFlag.isOn()`. A video finishes the way it started, so turning the flag off changes only videos posted from the second start on. To stop uploads that are under way, use the server's switches ([recovery](hosted-beta.md#recovery-and-rollback)).

The video features have no mobile flag since 3.0. `hosted-beta`, `compare-tries`, `attempt-publish`, `video-links` and `attempt-personal-storage` are gone from the catalog: the app goes by what the build can do, the account, and the server's `climbVideoAccess` answer ([hosted beta](hosted-beta.md#switches)). Those flags still exist in PostHog for older test builds. Archive them there once nobody runs one.

Aura GPU rendering uses `aura-gpu-enabled`. Keep the flag active: **an active 0% release condition disables every GPU surface**, including the stationary swipe carousel, without changing the selected appearance. PNG supplies the same Aura artwork. Missing flags preserve the existing Kilter Homewall path; they do not enable additional catalogue layouts. The climber's own **GPU acceleration** switch (Settings > Board, MMKV key `gpuAcceleration`, on by default) sits between the two: precedence is remote kill switch (`aura-gpu-enabled` = false), then the user switch, then the rollout. The switch can only turn the GPU off, never force it on. `useGpuClimbOverlayEnabled` is the single gate (`auraGpuRolloutEnabled` takes `userEnabled` as an explicit input), so every surface follows it. See [GPU climb overlay](../rendering/gpu-climb-overlay-experiment.md#climber-switch).

The boolean flag carries a versioned JSON payload under `true`:

```json
{"version":1,"enabledFamilies":[],"disabledFamilies":[]}
```

`enabledFamilies` is an explicit allowlist of `kilter`, `tension`, `decoy`, `touchstone`, `grasshopper`, `soill`, `moonboard` and `woods`. `disabledFamilies` is optional and defaults to an empty list; a disable wins over an enable and also disables legacy Homewall when it names `kilter`. An explicit remote global or family disable also wins over a local tester override. Unknown versions or malformed lists preserve only the existing Homewall behavior. Custom spray walls remain ineligible. Additional catalogue layouts also require native API 5; flags cannot bypass native capability, appearance or resource checks.

The [production flag](https://us.posthog.com/project/412845/feature-flags/1089342) starts with an empty allowlist. Enable one family only after its release checks pass. Flag values and payloads are read from the same account-owned response, without flag exposure events. The current draft native changes require new handset measurements before enabling additional families.

Static GPU failures are remembered locally by the installed application ID, native version/build, platform, GPU API version and running OTA update ID (`embedded` without one), plus a SHA-256 of the static configuration. Up to 64 hashes are retained; raw configurations never enter storage or telemetry. A new native binary or a new OTA update starts a new namespace, so an OTA that fixes a failure clears its latch. While storage or hashing is unresolved, a drawing that is cold in this process renders its PNG at once; a warm one renders none for that wait, shows a PNG already in the cache, and renders one after 300 ms (the hedge in [the GPU overlay doc](../rendering/gpu-climb-overlay-experiment.md)). Storage failure keeps that JS session on PNG. Only a failure that repeats for the same configuration on the same binary and phone is static: a configuration or atlas the build rejects, or a GPU feature the phone lacks. Frame errors, context loss, GPU command and allocation errors, the 10-second presentation timeout, cancellation and backgrounding fall back for the current frames only. Two presentation timeouts in a row for one configuration send it to PNG for the rest of the JS session, so a configuration that never presents does not cost a 10-second wait on every climb; a presented frame resets the count, and nothing is saved, so a relaunch or OTA tries the GPU again. Binaries before native API 5 send no scope; their errors persist only when the raw reason is on the short list in `resolveGpuFailureScope`.

`privacy-consent-step-kill: true` suppresses the privacy step and disables product analytics,
replay and attribution publishing. First-party Observe diagnostics remain independent. The choice stays saved. Product capture waits until
the flag resolution gate completes (cached values or the existing two-second timeout), as well as
local consent, settled authentication and current-account consent synchronization. Turning the
kill switch off asks users with no choice before tracking resumes.

Before consent, one SDK client serves functional flags from memory through the first-party proxy.
Signed-in targeting uses only the current settled account ID; signed-out users use the install's
flags id (below). Requests omit cookies and remove persisted anonymous/device identifiers and person
or group traits. Feature-flag reads never emit `$feature_flag_called`. An unresolved signed-in
account cannot opt the product client in, even when the local choice says Allow; flags still work
while account sync is offline.

Self-hosted Observe is first-party operational diagnostics, independent of the analytics choice.
Dispatch stays off until the functional flags resolve; startup sampling remains `1` so launch
timings are retained. The dispatch kill switch and sample-rate flag use the public SDK configuration
API. No native purge or SDK patch is required. JavaScript dispatch stays disabled without an
embedded self-hosted endpoint. Every new native build embeds that endpoint because the native
SDK can dispatch before JavaScript and otherwise falls back to Expo's ingestion service.

Mobile has its own catalog and its own provider — none of the web machinery above
(server flags, `FEATURE_FLAG_OVERRIDES`, the `/api/internal/feature-flags`
diagnostic) applies on native. The whole surface lives in three files:

- **Catalog**: `FEATURE_FLAG_DEFINITIONS` in
  `packages/mobile/src/providers/feature-flags-provider.tsx` — `{ key, label,
  description, variants? }`. `useFeatureFlag` itself lives in
  `feature-flag-context.ts`, so a flag hook in its own module (`queue-flags.ts`, `wall-button-flags.ts`,
  `lib/gym-picks/gym-picks-flags.ts`) reads the bag without an import cycle. Add a flag once here and it shows up in the live
  PostHog read AND the tester-only Feature Flags screen (Settings → Developer → Feature Flags).
  Two of them steer telemetry rather than UI: `observe-dispatch-enabled` is the
  kill switch for expo-observe, and `observe-sample-rate` is the live
  multivariate flag carrying its sample rate. Both are read in
  `packages/mobile/src/hooks/use-observe-runtime-config.ts`; see
  `docs/operations/mobile-ota-updates.md`. A third, `backend-outage-detection`, is the
  kill switch for the connectivity store's backend-reachability flip and the
  fail-fast GraphQL short-circuit (#4862): on unless explicitly `false`, read by
  `useBackendOutageDetectionEnabled` and published to the store by
  `ConnectivityBridge`; the 20 s request deadline stays on either way. See
  `docs/data/offline-sync.md` → "Backend reachability".
  `add-board-wizard` is a POSITIVE flag (read through
  `useAddBoardWizardEnabled`, unresolved or off = off), rolled out by
  percentage, for the add-a-board wizard: the + opens `/boards/add` ("Where's
  the board?", then the gym map and the gym's boards, or the board type tiles,
  then a restyled Set up), a gym page's Set up a board opens on the gym's
  boards, first run's At home opens the type tiles, and In range's "It's my own
  board" opens the wizard's Set up. Off, the + keeps its menu (Set up a board,
  Add a Spraywall, Find a gym) and the builder its chips. It replaced
  `create-board-gym-first` (about one real person ever saw it), whose catalog
  row and hook are gone; leave that PostHog flag off and delete it once no
  build reads it. It gates the screens only: the builder sends
  `existingWallCheck` whatever it says, so the server's check runs either way.
  See `docs/product/existing-wall-check.md`, "The app".
  `climb-moderation-kill` is a kill switch (read through
  `useClimbModerationEnabled`, unresolved = enabled) that takes down the whole
  community-moderation surface at once: the "Report climb" action, the More-tab
  Moderation row, and the community moderation status on a climb. Admins keep
  the row: reports on videos have no switch, and their queue opens from there.
  `android-notification-bokeh-kill` is a kill switch (read through
  `useAndroidNotificationCardEnabled`, unresolved = enabled) for the Android lock
  screen card (#7327). On, the app stops sending the card's payload and the
  notification returns to the classic layout on its next update.
  `stale-current-hold-kill` is a kill switch (read through
  `useStaleCurrentHoldEnabled`, unresolved = enabled) for the #4979 hold: when
  the climb on the wall has not changed for 4 h, connecting a board keeps it
  dark and the wall button reads Put on board. With it on, connecting lights
  that climb as before. See `docs/product/current-climb-outside-queue.md`, section 6.
  `wall-swipe-to-drive` is a POSITIVE flag (read through
  `wallSwipeToDriveOffered`: unresolved or off means off in a store build; dev
  builds read it as on unless it is set to off; screenshot mode ignores it). It
  gates more than the swipe: the ‹‹ chevrons and the one-time peek, the Light
  every climb action and sheet row, since 2.7 Put on board's timed drive, and
  since 2026-11 **Always drive the wall**'s always-on drive (`alwaysDriveApplies`).
  The first-connect confirmation and the player's preview-first card read it
  too. Turned off, Put on board lights one climb and starts no drive, and
  nothing drives the wall: Always drive the wall's running drive ends keeping the
  link (`always_off`), and every pick is a preview until the flag is back. Check its rollout in PostHog before reading any
  driving metric.
  `wall-frost-motion` is a POSITIVE flag (read through `wallFrostMotionOffered`:
  unresolved or off means off in a store build; dev builds read it as on unless
  it is set to off; screenshot mode never moves). On, the driving wall button's
  frost is drawn by the Metal (iOS) or AGSL (Android 13+) view in
  `modules/frosted-bokeh-gpu`: its lights breathe while the climber drives and
  change climbs with the board's swap (`docs/design/mobile-motion.md`; binaries before
  `swapFrameApi` glide instead). It needs a binary with that module, so older
  Android, the web and older binaries keep the still frost whatever the flag
  says, and so does Reduce Motion. The view stops
  drawing in the background, off screen and, for the breathing, in Low Power
  Mode. Off, the button draws exactly what it drew before.
  `profile-summary` is a POSITIVE flag (read through `useProfileSummaryEnabled`,
  `=== true`, unresolved or off = off, default off) for the one-scroll Profile
  (#8682): on, the climber's own Profile tab and every other climber's profile
  show one scroll driven by the `profileSummary` query, with the scope pop-up,
  editable sections and a Logbook bar button (the import card at the top of
  your own is Progress's, so it also needs `logbook-import-onboarding`); old
  `?tab=` and `/profile/logbook` links open where that content lives now
  (`legacy-profile-link.ts`). Off, the five sub-tabs render exactly as before
  and none of the new queries run. The screens read it through
  `useProfileSummaryChoice`: until this launch's `/flags` answer arrives, a
  launch draws the Profile it drew last (kept per account, cleared at sign-out),
  so neither one flashes before the other; with nothing kept it draws the tabs.
  `gym-picks-kill` is a kill switch (read through `useGymPicksEnabled` in
  `packages/mobile/src/lib/gym-picks/gym-picks-flags.ts`, unresolved = shown)
  for the "New here?" lists a gym's staff pick (#8915): on, the gym page shelf,
  its + card and Edit, and the "Show New here? lists" row in the gym page's ⋯
  menu all go, and `gymPicks` is not read. `gym-picks` is the app's copy of the
  backend flag of the same name, POSITIVE and fail-closed
  (`useGymPicksEditingEnabled`): on, staff get the + card and Edit; off or
  unresolved, staff still see their gym's picks, with no way into the editor,
  because the backend refuses the editor's options and save while it is off.
  Target both by `distinct_id`. See `docs/product/gym-picks.md`, "The app".
  `gym-comps` is a POSITIVE flag (read through `useGymCompsEnabled`, `=== true`,
  unresolved or off = off, default off) for gym comps in the app
  (`docs/product/gym-comps.md`): on, the gym page shows its Comps shelf and staff
  reach the setup screens. Off, no comp surface draws and no comp query runs.
  The backend's server flag of the same name still decides whether the API answers.
  `gym-notices` is a POSITIVE flag (unresolved or off = off, default off) for a
  gym's notice in the app (`docs/product/gym-notices.md`). No screen reads it yet.
  The backend's server flag of the same name decides whether the API answers.
  `gym-beacons` is a POSITIVE flag (unresolved or off = off, default off) for
  recognising a gym by its Bluetooth devices (`docs/product/gym-beacons.md`).
  On, a gym's staff get "Beacons and devices" on the gym page; the app doesn't
  look for them on opening yet. The backend's flag of the same name decides who
  can register devices.
  `shared-session-browse` is a POSITIVE flag (read `=== true`, unresolved =
  off) that decides whether a crew's swipes and list taps preview instead of
  writing the shared queue and lighting the wall; off, every gesture lights the
  wall as before 2.7. `docs/product/climb-lists-and-queue.md` records its rollout.
  `active-board-follow-heal-kill` is a kill switch (read through
  `useActiveBoardFollowHealEnabled`, unresolved = enabled) for the silent
  launch follow of the active board (#5654, `use-active-board-follow-heal.ts`).
  Unlike most kill switches it is only read after `useFeatureFlagsResolved()`,
  because the heal is a one-shot server write at launch: acting on the
  unresolved first frame would send the follow before a set switch could stop
  it.
  `tab-bar-hide-on-scroll-kill` is a kill switch (read through
  `useTabBarHideOnScrollEnabled`, unresolved = enabled) for the Android phone
  nav bar's hide-on-scroll and the overlay bar it needs. On, the bar
  sits opaque below every screen and never moves, as before; it is also the QA
  switch for comparing the two.
  `player-swap-look-kill` is a kill switch (read through
  `usePlayerSwapLookEnabled`, unresolved = enabled) for the player board's swap
  look on iOS and Android (`play-drawer/player-swap-look.ts`, the board motion lab's I; see
  `docs/rendering/board-motion-lab.md`). It ships at 100% with no A/B test. On, the board
  swaps climbs exactly as before, the shipped wall swap, and the change reaches
  an open board at once, so it is also the QA switch for comparing the two.
  Current Android binaries compile the optional shader only when an active, visible
  view requests this look; module startup and capability reads do no GPU work.
  A kill already applied prevents that compilation, but cannot cancel driver work
  that has already started. Earlier binaries retain their startup probe.
  Binaries without `swapLookVersion` 2, Reduce Motion and (on iOS)
  Differentiate Without Color get the shipped swap whatever it says.
  `png-wall-fade-kill` is a kill switch (read through `usePngWallFadeEnabled`,
  unresolved = enabled) for the PNG player board's still wall
  (`play-drawer/png-swap-layers.ts`): with no GPU board, whole boards fade over
  a bare wall instead of sliding. On, the whole board slides from climb to
  climb as before, live on an open board, so it is also the QA switch for
  comparing the two. The GPU board never reads it.
  `picker-auto-scan-kill` is a kill switch (read through
  `usePickerAutoScanEnabled`, unresolved = enabled) for the board picker's In
  range slot scanning over Bluetooth by itself when the picker opens
  (`use-picker-board-scan.ts`). On, the slot shows a "Look for the board in front
  of you" card and scans only when the climber taps Scan. The Bluetooth question
  is never asked on open either way: only the slot's Continue button asks.
  Three more kill switches cover the launch surfaces #5654 woke up. From 2.2.0
  until that fix, all of them sat behind a `ready` prop frozen at `false` under
  `DatabaseProvider` (expo-sqlite's memo'd provider never re-renders its
  children; see `packages/mobile/src/providers/launch-ready-context.tsx`), so
  the OTA that fixed the wiring turned on features the fleet had never run.
  `connectivity-banner-kill` hides the bottom connectivity banner
  (`useConnectivityBannerEnabled`); outage detection itself stays on, since
  that is `backend-outage-detection`. `qa-tester-gate-kill` stops the
  tester-only launch prompt (`useQaTesterGateEnabled`). `send-recovery-gate-kill`
  stops the one-time recovered-sends notice (`useSendRecoveryGateEnabled`); the
  note stays owed in the database and the sends are requeued either way. All
  three read unresolved as enabled, and all three surfaces wait for
  `useFeatureFlagsResolved()` (at most 2 s) before they act, so a switch flipped
  in PostHog lands before the push (`QaTesterGate`, `SendRecoveryGate`) or the
  first paint (`ConnectivityBanner`) it exists to stop. The root layout passes
  no static bag, and a partial bag passed with `staticFlagsAreFinal={false}`
  still waits for PostHog. Only a test's `flags` bag counts as final on the
  first frame. The
  onboarding and board-look gates woke up in the same change but only
  evaluate and log (`Onboarding Gate Evaluated`, `Board Look Step Evaluated`).
  `first-board-picker-kill` (read through `useFirstBoardPickerEnabled`,
  unresolved = enabled) covers the one thing the onboarding gate does present:
  the board picker in first-board mode ("Where do you climb?") for an account
  at most 7 days old with no board, at most twice per account. It ships to
  every new account with no experiment, so this switch is the only way to take
  it back without a release. With it on the gate logs `would_present` with
  `picker_verdict: 'kill_switch'` and opens nothing, and it stops marking the
  board-look step seen for new accounts, so a new account gets exactly what it
  got before the picker. Find my board and every other way into the picker keep
  working. The gate waits for
  `useFeatureFlagsResolved()` before it decides, like the others.
  `no-board-preview-kill` (read through `useNoBoardPreviewEnabled`,
  unresolved = enabled) takes down the read-only climbs preview that Climbs
  shows an account with no boards. With it on, everyone with no board bound
  gets the "Pick your board" placard, as before the preview shipped. There is
  no experiment arm: every zero-board account that is online and has a
  previewable setup gets the preview, and the read is before/after.
  `Climbs No Board State Viewed` fires either way, with
  `fallback_reason: 'kill_switch'` while the switch is on. `NoBoardState`
  waits for `useFeatureFlagsResolved()` before it leaves the placard.
  `first-connect-cta-kill` (read through `useFirstConnectCtaEnabled`,
  unresolved = enabled) takes down the connect-step A/B test (#5654, PR 7):
  no new account is enrolled, and every enrolled one stops seeing the Climbs
  card and the first-connect confirmation. (The play view's "Light it on the
  board" pill went in #7000: the player's wall button (Put on board) does that job
  in both arms.) The confirmation ("Connected to {{board}}") shows at every
  enrolled account's first connect on the phone, in both arms, whatever **Light
  the board when I tap a climb** says. Until 2.7 it showed only with that switch
  on, and 2.7 turns it off by default, so it would have reached almost nobody.
  Its body now says what lights from there, read the way Always drive the wall and
  Put on board read it (`firstConnectConfirmationCopy`): every pick, while **Light
  automatically** drives there (`firstConnectAlwaysDrives`: the switch on, and in a
  crew In a session too on, on every board; it replaced the two switches in
  2026-11), Put on board's timed drive (30 or 45 seconds, or whole minutes from 1
  minute up), until the climber stops it (Until I stop), or the one climb
  Put on board lights (Stop driving after set to Right away, a crew with In a
  session too off, or `wall-swipe-to-drive` off) (`resolveKeepLightingReach`, the
  same rule the player's preview-first card reads). The Climbs card's body follows
  Always drive the wall and the crew the same way.
  The host announces the confirmation (`first-connect-confirmation-presence.ts`)
  before it records the connect, since that record hides the Climbs card: from
  then until the dialog closes the Climbs list's board-reveal and quick-actions
  tips and the player's one-shot preview-first card wait, so none of them shows
  under the dialog. The test deliberately assigns arms WITHOUT a PostHog flag: a
  first launch has no cached flags, so a flag-driven arm could change under a
  climber the moment it resolved. The arm is
  `murmurHash3_32(concat(user_id, ':first-connect-cta-v1')) % 2` (1 =
  treatment), computed on the phone, and only dealt on a production build
  (not a dev build, an EAS preview or a `pr-*` OTA preview) whose installed
  binary is 2.7.0 or later (`CONNECT_STEP_MIN_NATIVE_VERSION`): the code
  reaches older binaries by OTA and stays inert there. Its QA override,
  `first-connect-cta-arm` (variants `treatment` / `control`), is the one
  catalog entry whose PostHog value is IGNORED: the enrolment reads the
  on-device override store directly, so a flag of that name created in
  PostHog cannot move real climbers between arms. Forcing an arm skips the
  build, binary, age and never-connected checks, wipes the phone's
  connect-step state, takes effect right away for the signed-in account
  (`FirstConnectHost` re-enrols when the override changes), and tags the
  exposure `arm_forced: true`.
  `early-updates` is a POSITIVE rollout flag for the "Get updates early" switch
  in More (see `docs/operations/mobile-ota-updates.md` → "Early updates"). It is read
  through `useEarlyUpdatesFlagState`, the one hook that returns three answers,
  because this flag does more than hide a row. `on` is exactly `true`: the
  switch shows and a phone whose choice is on joins the early-updates branch.
  `off` is exactly `false`: the switch is hidden, and a member is moved back
  to the regular track, keeping their choice, but only once the `off` is
  confirmed: it arrived in a response received since the app opened
  (`useFeatureFlagsFresh`, which compares PostHog's request id with the cached
  bag's) for the account the launch started with, and at most once per launch.
  `unknown` is no value at all: the switch is hidden and nobody is moved. What
  produces each matters. PostHog answers `false` for any key missing from a
  non-empty flag bag, fresh or cached, so a flag that has not been created
  reads `off`, and so does a response that left this flag out. A failed request
  on an install that has loaded flags before re-emits the cached bag, so it
  reads whatever was cached, not `unknown`. `unknown` is only an install that
  has never loaded flags. It is deliberately NOT a `*-kill` switch: a kill
  switch reads unresolved as "feature on", and this one had to ship hidden
  with no flag created yet. Keep it off until the device checks listed in
  #6101 are done.
  `sheet-keyboard-calibration` is a QA-only diagnostic. It changes no behaviour.
  On iOS it makes every sheet with a header or footer draw a readout of where
  the keyboard really sits under the sheet (#5964). See "Known gap" in
  `docs/mobile/mobile-sheets-vs-routes.md`. The root layout reads it once through
  `SheetKeyboardCalibrationPublisher`, which writes a small store, and
  `Sheet` / `ModalSheet` read that store instead of `useFeatureFlag`. Dozens of
  suites mock the provider with only the hooks they use, so a flag hook inside
  the shared sheets would throw there.
  `workout-timed-blocks` is retired in code (#5380). It gated the three timed
  workout blocks (4x4, Limit Bouldering, On the Minute); every build now offers all
  8 type chips on the Record tab's block card and 7 in "Add a block", with no flag
  read. **Keep the PostHog flag on at 100%. Do not turn it off or delete it** while
  any active install still runs a bundle published before this change. Older
  bundles read a missing flag as off and drop the three blocks. That covers every
  store build on a runtime older than the first one this change reached by OTA
  (they keep their last compatible OTA, with no automatic backport), and any
  binary that falls back to its embedded bundle after an OTA rollback. Before you
  retire the flag, check in PostHog that installs on those app versions are close
  to zero. See `docs/product/workout-stages.md` → "Timed
  blocks".
- **Live read**: `readPosthogFeatureFlags` in `packages/mobile/src/lib/analytics.ts`.
- **Dev override**: `packages/mobile/src/lib/feature-flag-overrides.ts` — an
  on-device `Record<string, boolean | string>`, persisted to AsyncStorage,
  settable from the Feature Flags screen.

**Precedence, low to high**: PostHog < a static `flags` prop (build-time /
emergency override) < the on-device dev override. `FeatureFlagsProvider`
(`packages/mobile/src/providers/feature-flags-provider.tsx`) merges all three
into one `FeatureFlags` bag every consumer reads from.

**Unresolved reads as the shipped default, never a flash.** PostHog resolves
asynchronously on a cold start, so a flag with no value yet is indistinguishable
from a flag that will never resolve (no network, ad-blocker, dev build with no
key). Every flag in the catalog — boolean or multivariate — must pick a
direction where "not yet answered" and "off" (or "the un-flagged variant") are
the same rendered UI. `useAnonymousClimbViewEnabled`'s kill-switch inversion
above is the sharpest example of this rule; the two render-mode flags below are
a plainer one — the shipped defaults ARE the unresolved reading, so there is
nothing to invert.

### `cross-angle-stats` also needs the backend switched on

The flag makes the climb list send `crossAngleStats: true` on every board but
Woods, which has its own Other angles switch. On a large catalogue that search
ranks the whole layout before it cuts a page: about 0.9 s on MoonBoard and
5.6 s on Kilter, measured on production (issue #5412). So the backend honours it
only on boards its `CROSS_ANGLE_STATS_BOARDS` env var names (`gateCrossAngleStats`,
`packages/backend/src/graphql/resolvers/climbs/cross-angle-gate.ts`):

- unset or empty: no board. This is production.
- `*`: every board, which is how it behaved before the gate.
- a comma list, e.g. `moonboard,kilter`.

Raising the flag on its own changes nothing. The dev backend sets `*` in
`packages/backend/.env.development` so a forced-on flag can still be tried locally.
Turning a board on in production waits for the index-ordered query #5412 tracks.

### Quantum Board rollout

`quantum-board` is a positive web/mobile rollout flag, off by default. Only an explicit
boolean `true` offers Quantum Board in catalogue discovery, the board builder,
saved/offline board lists, Home board choices, scan results, and gym rosters.
Wall Finder hides its type chip, board rows, and gym type labels while disabled. Missing, unresolved, false, or invalid values keep
it hidden. Public compatibility lists and directory filters use the same shared policy;
server rendering resolves it for the admitted viewer (anonymous visitors included).
The common catalogue boundary owns the policy, so rows and renderers
need no board-specific flag checks. A selected setup cannot be submitted after
the flag turns off.

Testers can enable **Quantum Board** in Settings → Developer → Feature Flags.
The [PostHog flag](https://us.posthog.com/project/412845/feature-flags/1109454)
is disabled with 0% rollout. The shared eWalls catalogue worker is independent
of this visibility flag.

`quantum-board` is the first board launch flag, and the mechanism is not
Quantum's: see the next section.

### Board launch flags live in the capability table

Whether a board is released is two optional fields on its row in
`CAPABILITIES_BY_BOARD` (`packages/shared/board-config/src/board-capabilities.ts`):

- `launchFlag`: the PostHog key that gates the board. Absent, everyone sees the
  board. Present, only an explicit boolean `true` shows it. A multivariate
  string never opens it, in the browser, on mobile or in server rendering
  (`isBoardLaunchFlag`).
- `isConfigReleased({ layoutId, sizeId, setIds? })`: which setups have shipped.
  Absent, every setup in the catalogue is released. This is not a rollout
  switch. An unreleased setup stays hidden with the flag on, and the backend
  refuses it. Quantum's row releases four of its five models (not the Belay
  Board), on its one hold set.

Everything else reads the row through `@boardsesh/board-config/visibility`:

- `isBoardTypeVisible` and `isBoardConfigVisible` (flags + release) at every
  place that offers, opens or selects a board.
- `isBoardConfigReleased` (release only, no flags) on the backend: the climb
  read (`getClimbByUuid`) and the climb search validation. The setup cascade
  (`getBoardLayouts`, `getBoardSizesForLayoutId`, `getBoardSetsForLayoutAndSize`,
  `getDefaultBoardSizeForLayout`) offers only released setups the same way.
- `getBoardLaunchFlags()`: every launch flag in the table. Web's
  `FEATURE_FLAG_KEYS` and `SERVER_FEATURE_FLAG_KEYS`, web's server-side
  `getBoardVisibilityFlags`, and mobile's `useIsBoardTypeVisible` /
  `useIsBoardConfigVisible` read all of them, so none of these lists a board.

To put a new board behind a launch flag:

1. Set `launchFlag` (and `isConfigReleased` if only part of the board ships) on
   its row. Spell the key once, as a constant next to the row, as
   `QUANTUM_BOARD_FLAG` is.
2. Add a mobile catalogue entry in `FEATURE_FLAG_DEFINITIONS` with that
   constant as the key, so testers get a switch. A flag missing from the
   catalogue is never read from PostHog, and
   `feature-flag-rows.test.ts` fails until it is there.
3. Create the PostHog flag, off, as a plain boolean flag.

Launching the board removes `launchFlag` and the catalogue entry;
`isConfigReleased` stays until every setup has shipped. Board-specific rules
that are not about release (a board's own per-field setup validation, its BLE,
its catalogue importer) still name the board where they live.

### Spray walls are enabled by default

The former `spray-walls` rollout flag has been retired. The boards picker and
`/boards/spray/*` routes are available without a PostHog flag or an environment
override, including before flags resolve and when PostHog is unreachable. Old
PostHog values and saved on-device overrides for `spray-walls` no longer control
these surfaces. No dashboard change is required for the new release.

Detection-worker deployment and quality checks remain in
[the service rollout runbook](../product/spray-recognition-rollout.md).

### A flag that sets a SETTING's default, not a gate

`personal-grades` is the one flag in the catalog that gates nothing. The
behaviour it names — a climber's own grade outranking the crowd's on the climb
row, the play header, the Grades section, and the grade filter and difficulty
sort (#4796, #4828) — is **user config**, persisted in
`packages/mobile/src/lib/personal-grades-preference.ts`. The flag only decides
what climbers who have never touched that setting get.

Resolution lives in `packages/mobile/src/hooks/use-personal-grades.ts`:

    usePersonalGradesActive() = choice ?? usePersonalGradesDefault()

The stored choice is deliberately **tri-state**. `null` means "never chosen" and
defers to the flag; a stored `false` does not. Collapsing the two would let a
later flag change silently reverse a decision someone made on purpose, which is
the opposite of what a setting is for.

The flag itself is read strictly (`=== true`), so an unresolved or unreachable
PostHog leaves the default OFF — the rule in the section above, applied. That is
what makes the rollout deliberate rather than an outage looking like one.

Two things to keep in mind when touching this:

- **Both halves must read the same resolution.** `useMyGrade` covers everything
  that displays a grade and the climbs screen covers the search input. A state
  where rows showed your grade while the filter and sort reverted would put a
  V10 row behind a V0 filter, which is precisely the defect the feature exists
  to remove.
- **A flag absent from `FEATURE_FLAG_DEFINITIONS` never resolves at all.**
  `readPosthogFeatureFlags` iterates the catalog, so an unregistered key reads
  `undefined` forever. Under a strict `=== true` that is indistinguishable from
  a permanent "off", and a feature defaulted this way ships dead. Register the
  key in the catalog in the same change that first reads it.
### Optional board-account linking during first-run

`board-link-onboarding-step` is a positive mobile rollout flag: missing, unresolved,
or false skips the extra step. Supported boards are Kilter, Tension, Decoy,
Touchstone, Grasshopper and So iLL. The onboarding board picker also checks
connectivity, no previous answer and a known empty credential list. Once
binding and its optional download dialog finish, only a known eligible result
opens the link card; unresolved eligibility continues to Climbs. Direct navigation
to the link step also respects the flag and supported-board check.

The card is optional. Linking and Not now record an answered marker in app-sandbox
preferences; Android Back declines the card, or closes its credential dialog first.
Closing the dialog without linking does not answer the card. A failed preference
write is reported without blocking exit. MoonBoard retains its separate file-import
flow. Linked accounts sync available history with variable timing; this step adds
no complete-history or delivery-time guarantee.

Testers can enable **Onboarding board-account link step** through the avatar →
Settings → Developer → Feature Flags. Then use avatar → Settings → General → Replay walkthrough to
reopen onboarding; replay does not clear an existing link-step answer.
Production rollout is a separate action: compare board activations per tour start
across cohorts and inspect prompt decline/abandonment before expanding exposure.
This change does not enable the production flag.

### Boolean vs multivariate

Most flags are plain on/off: `FeatureFlags[key]` is `boolean | undefined`, read
with `useFeatureFlag(key)` (`=== true`, or `!== true` for a kill switch).

A flag with a `variants: readonly string[]` list on its definition is
**multivariate** — PostHog resolves it to one of those strings instead of a
boolean. Read it with `useFeatureFlag(key)`, which returns
`boolean | string | undefined`, and narrow it yourself; there is no
`useFeatureFlagVariant` helper (an earlier version of this doc described one
that never came back after 2.4). The narrowing that matters happens before the
hook, in the coercion below: anything that is NOT a declared member — a boolean
read (a build that predates the variant, or a flag PostHog says `false` for
because it matched nothing), an unknown string, or an unresolved read — never
reaches the bag at all. A missing key always means "fall back to the shipped
default", the same contract every boolean flag follows.

> **The multivariate path is only as alive as its last consumer.** It was
> deleted wholesale for 2.4 when the last two variant flags were retired — the
> `variants` property, the coercion branch, and the read helper — while this doc
> and several comments went on describing it. `observe-sample-rate` restored the
> first two in #5038. If you retire the last multivariate flag again, update this
> section in the same change rather than leaving it describing a path that no
> longer exists.

The coercion happens once, in `readPosthogFeatureFlags` /
`coerceFeatureFlagValue` (`packages/mobile/src/lib/analytics.ts`): pass the
flag's `variants` and only a declared member survives the read; omit it for a
plain boolean flag and the behaviour is byte-identical to before multivariate
flags existed. The on-device override widens the same way — `setOverride(key,
value)` accepts `boolean | string`, and the Feature Flags screen renders
Default plus one choice per declared variant instead of the boolean On/Off
control whenever a definition has `variants`: a segmented control for up to
three choices, a menu past that (`buildFeatureFlagRows`, `MAX_SEGMENTS`). A
choice writes the variant string; Default clears it. A boolean left on a
multivariate flag (the screen wrote one while the select was gone), or a
variant the flag no longer declares, is cleared when the screen opens
(`findStaleFeatureFlagOverrideKeys`).

### `donation-links-v2` — the one flag that guards a store policy

Almost every flag here decides whether a feature is visible. This one decides
whether the app breaks a store policy, so it is worth reading before touching it
in the dashboard.

An external donation link is a rejection risk in both stores. The app acts on
one narrow window: the **iOS US storefront** (external purchase links, allowed
since May 2025). Everywhere else the compliant surface is unlinked text that
merely names the website — the pattern StreetComplete ships and Google
sanctions. The Acknowledgements screen renders exactly one of those two, and
`useDonationLinksAllowed` (`packages/mobile/src/lib/donation-links.ts`) picks.
The same answer gates the Support Boardsesh row in Account and the monthly
card on Home (days 1 to 7 of each month) (`packages/mobile/src/lib/support-asks.ts`), which also need the
climber's own "Show support asks" switch in Settings › General to be on. The
Account row never pushes the menu down: `SupportAsksWarmup` asks once the climber
is signed in, and while the answer is out the row is dimmed and not tappable,
unless that phone's last answer was a no, or an earlier launch opened Account and
never got one (`supportRowExpected`). The
Home card is US iPhones (and admins' phones, for QA) only: it never shows in the Expo browser app, where the
Account row and the Acknowledgements link are the only asks.

**On a phone, the code enforces the platform and the region; the flag is only
the native kill switch.**

- **iOS cannot be rolled out wrong.** Past the flag, the hook also requires an
  App Store storefront of `USA`, read from the device through
  `requireOptionalNativeModule('Storefront')`. A flag enabled worldwide still
  shows a French iPhone the unlinked text. On a binary without the module, in
  Expo Go, and on Android the probe returns null, which reads as not-allowed.
- **Android never shows the link**, whatever the flag says. Play exposes no
  storefront to the app, so the only possible guard there was the PostHog
  targeting, and Google threatened AnkiDroid with removal over a donation link
  in Aug–Oct 2026. The earlier plan to open AU Android after 30 Sept 2026 is
  withdrawn.
- **The Expo browser app shows it unless `donation-links-web-kill` is on**,
  whatever `donation-links-v2` says. At `/app` the app is a web page, not a store
  binary, so no store rule applies — the same reason boardsesh.com links
  /support from every page. Turning `donation-links-v2` off is a store-policy
  call and should not take the link off the web, so the browser app has
  its own kill switch, an ordinary `-kill` flag: absent or unresolved leaves the
  Account row and the link on, and turning it on in PostHog takes both off
  `/app` without a deploy. Native builds never read it.
- **Screenshot mode never shows it**, on any platform, so App Store captures and
  the replayed screenshot fixtures stay free of donation asks.
- **Admin accounts see it on any phone, for QA.** With the flag on, an admin
  (`useIsAdmin`) gets the link on iOS in any storefront and on Android, so the
  maintainer can check it from Australia. App Review never signs in as an admin.
  It is still covered by the kill switch and by screenshot mode.

**Why the key ends in `-v2`.** Every Android bundle from #5523 (17 Sep 2026)
until #7057 (31 Oct 2026) returns `true` on Android whenever the old
`donation-links` key is on. Targeting cannot fence them off: the app sends no
`$os` with its flag requests, so an `OS = iOS` condition is matched against the
person's last-seen OS, and a climber who also has an iPhone would get `true` on
their Android phone. Older store binaries never receive a main OTA either. So
the app reads `donation-links-v2`, which only bundles with the Android hard-off
know about, and the old key stays absent from PostHog for good (absent reads as
off). `donation-links.test.ts` pins that the old key does nothing.

**How it is set (since 31 Oct 2026):** active, 100% of everyone, no conditions.
The code limits the link to iPhones on the US storefront; the flag only turns it
off. To stop the link everywhere, disable the flag. Never add a percentage, and
never create `donation-links`.

**The tester override is disabled for it in production**, which is what
`policyControlled: true` on a flag definition means. Ordinarily the on-device
override is the highest-precedence layer — the whole point of the Feature Flags
screen. Here that would be a hole: testers install the same store binaries as
everyone else, so an override travels to a region where the behaviour it unlocks
is not allowed, and it overrules PostHog, the only layer that knows where the
device is. `applyOverridePolicy` in the provider therefore strips overrides for
policy-controlled keys unless `isDevBuild()` — so QA can still force the CTA in a
dev client, and a store build ignores the stored value. The tester row says so
rather than showing a choice it is not honouring ("override ignored on this
build"). Mark any future flag the same way if flipping it wrong is a policy
violation rather than an early look at a feature.

Everything else about the flag is ordinary: a POSITIVE rollout flag read as
`=== true`, so unresolved, absent and off all land on the unlinked text on
native, which is the safe answer in every region. It deliberately does not wait on
`useFeatureFlagsResolved` — the first-frame render is already the compliant one.

### The board-render flags (issue #2202) — both retired

Neither `board-render-mode-default` nor `board-glow-falloff` exists any more.
They gated the 2.4 rollout of the Aura drawing and A/B'd its glow curve;
2.4 ships that drawing as the app default and every knob as a climber-facing
setting under **More > Board look**, so there is nothing left for a flag to
decide. `requestedBoardRenderMode` answers `'aura'` for a stored
`mode: 'default'`, and a `default` glow falloff resolves to `soft`.

What still gates the drawing is not a flag: the native capability probe. An
installed binary that cannot draw the Aura mode is forced to `classic` by
`resolveEffectiveRenderSettings`
(`packages/mobile/src/lib/board-render-settings.ts`), and that is now the only
thing standing between an older build and a drawing it cannot produce.

They were also the last two **multivariate** flags, and their removal took the
whole path with them: `useFeatureFlagVariant`, the variant row rendering, the
coercion branch and the `variants` field on a definition.

`observe-sample-rate` (#5038) brought back the two pieces a live flag actually
needs — `variants` on the definition, and the coercion branch that lets a
declared member survive `readPosthogFeatureFlags`. The tester screen's variant
select came back with the QA-only `first-connect-cta-arm`, which is read from
the on-device override alone, during #7000: `buildFeatureFlagRows` and `resolveFeatureFlagOverrideAction`
(`packages/mobile/src/components/feature-flag-rows.ts`) render Default plus each
variant and write the variant string, so the sample rate can be forced from
the device too (`parseObserveSampleRate` reads the string).

Full event contract, the PostHog dashboard setup (both flags plus the
Experiment), and the stratification rule for reading the results:
`docs/analytics/board-render-analytics.md`.
