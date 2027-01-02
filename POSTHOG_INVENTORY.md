# PostHog Event Instrumentation Inventory - Boardsesh

## Executive Summary

Boardsesh has comprehensive PostHog instrumentation across both web (Next.js) and backend (Node.js) packages. Events are captured client-side via `track()` helper and server-side via `captureBackendEvent()`. Analytics is dual-layered: Vercel Analytics as primary, PostHog as secondary via hostname-gated reverse proxy.

**Total Web Events: 91 unique event names across 119+ track() call sites**
**Backend Events: 5 event types for Live Activity tracking**
**Key Infrastructure:**

- Client: PostHog JS Lite, localStorage persistence, IndexedDB-backed anonymous IDs
- Server: PostHog Node SDK with configurable flush/timeout
- Proxy: `/api/posthog` reverse proxy to `us.i.posthog.com`
- Identity: Anonymous → Authenticated merge via `identify()` on login. Neither client sends `alias()` (see "Identity & Lifecycle")

---

## 1. Client-Side Analytics Infrastructure

### Analytics Initialization

**File:** `/packages/web/app/lib/analytics.ts` (149 lines)

- **Hostname gating:** Only `boardsesh.com` writes to production PostHog
- **Persistence:** localStorage (with documented exception for IDB due to posthog-js-lite SDK limitation)
- **SDK:** PostHog JS Lite with `autocapture: false` (manual capture only)
- **Proxy:** Points to backend reverse proxy at `${backendUrl}/api/posthog` for first-party cookies

### Core Analytics Functions

- `track(name, properties?, options?)` — Wraps Vercel + PostHog capture
- `identify(distinctId, properties?)` — Sets authenticated user ID
- `setPersonProperties(set?, setOnce?)` — Upserts person properties
- `pageview(url)` — Captures $pageview with sanitized pathname
- `capturePosthog(name, properties)` — PostHog-only bypass

### Super Properties (mobile)

Values registered once and stamped onto **every** subsequent event from that
client until re-registered or cleared. PostHog's `reset()` wipes all of them, and
`getPostHogClient()` caches the singleton, so each one is re-registered inside
`reset()` (`/packages/mobile/src/lib/analytics.ts`) — otherwise it silently
disappears for the rest of the launch after a sign-out.

| Property | Values | Registered from | Why |
| --- | --- | --- | --- |
| `connectivity` | `online` \| `offline` | `analytics-connectivity.ts`, on network transition | Slice any event by whether the network was usable at capture time (#4317) |
| `offline_engine_state` | `baked-on` \| `web-off` (+ legacy flag values) | `analytics-offline-engine-state.ts`, once per launch | Offline-engine bake measurement (#4312) |
| `render_mode`, `glow_falloff`, `glow_falloff_source` | see `docs/analytics/board-render-analytics.md` | `registerRenderSuperProperties`, on settings change | Board-render A/B (#2202) |
| `gym_uuid`, `gym_name` | the active board's gym, or absent | `analytics-gym.ts` via `AnalyticsGymProperties`, on active-board change | Which venue a climber is at — the only gym dimension on climbing events. Cleared (not left stale) when the active board has no gym |
| `arm_connect_step` | `treatment` \| `control`, or absent | `analytics-connect-step-arm.ts`, at the connect-step exposure and on each launch for an enrolled account | The connect-step test's arm (#5654, Appendix C). Cleared for a signed-in account that is not enrolled |

### Server-Side Analytics

**File:** `/packages/web/app/lib/analytics.server.ts`

- Thin wrapper around Vercel Analytics Server (no backend event capture from server components)

### Identity & Lifecycle

**Files:** `/packages/web/app/components/providers/analytics-identity.tsx` (web),
`/packages/shared/analytics/src/reconcile-identity.ts` driven by
`/packages/mobile/src/providers/party-profile-provider.tsx` (mobile)

- **Anonymous ID:** the SDK's own anonymous id, on web and mobile. The
  party-profile UUID is a party-session peer id and not an analytics id
- **Signed out:** no `identify()`. `reset()` only when the SDK is still pinned
  to a person
- **Authenticated ID:** `users.id` on both
- **Sign-in:** `identify(userId, { email })` and nothing else. It carries the
  anonymous id as `$anon_distinct_id`, which is what merges the pre-login
  events into the account's person
- **Person profiles (mobile):** `personProfiles: 'always'`, so signed-out
  events build an un-identified person, as they did before #6078
- **No `alias()` on either client.** `$create_alias` can merge two real
  people, and `identify()` already carries the anonymous id
- **To confirm:** mobile used to identify its signed-out anonymous person,
  which split returning climbers on a fresh install across two persons. #6078
  stops that; the split rate has not been re-measured yet
  (`docs/analytics/growth-metrics.md`, "Identity-split pitfall")
- **Person Properties:**
  - `email` (on login)
  - `language` (synced on locale change via `setPersonProperties()`)
  - `signup_at`, `signup_auth_method` (first-touch, set on signup)

---

## 2. Web Events - Grouped by Domain

### 2.1 Authentication & Identity (7 events)

| Event Name               | File:Line                         | Properties                                 | Context                                                        |
| ------------------------ | --------------------------------- | ------------------------------------------ | -------------------------------------------------------------- |
| Login Attempted          | auth-page-content.tsx:106         | `auth_method` (credentials/oauth)          | User clicked login button                                      |
| Login Failed             | auth-page-content.tsx:72,116      | `auth_method`, `failure_reason`            | Credentials invalid or OAuth error                             |
| Login Succeeded          | auth-page-content.tsx:122,198     | `auth_method`, `is_first_login` (optional) | Login completed, redirect firing                               |
| Signup Completed         | auth-page-content.tsx:160         | `auth_method`, `requires_verification`     | Registration form submitted                                    |
| Login Attempted (Social) | social-login-buttons.tsx:88       | `auth_method` (google/github/etc)          | OAuth button clicked                                           |
| Login Succeeded (Party)  | party-profile-context.tsx:104     | `auth_method`, `flow` (OAuth provider)     | OAuth flow completed (server-side redirect)                    |
| Logout                   | _(none — web no longer emits it)_ | `method`                                   | Was user-drawer.tsx (W-16) + delete-account-section.tsx (W-21) |

### 2.2 Climb Management (13 events)

| Event Name              | File:Line                                                          | Properties                                                                                                            | Context                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Climb Created           | create-climb-form.tsx:900                                          | `boardLayout`, `isDraft`, `holdCount`                                                                                 | User saved new climb                                                                                                                        |
| Climb Updated           | create-climb-form.tsx:863                                          | `boardLayout`, `isDraft`, `holdCount`                                                                                 | User edited existing climb                                                                                                                  |
| Climb Create Failed     | create-climb-form.tsx:932                                          | `error_message`, `boardLayout`                                                                                        | Save attempt failed                                                                                                                         |
| Climb Forked            | use-climb-actions.ts:100                                           | `fromClimbUuid`, `boardLayout`                                                                                        | User created copy of climb                                                                                                                  |
| Draft Edited            | fork-action.tsx:58                                                 | (same as Fork)                                                                                                        | User edited draft version                                                                                                                   |
| Climb Info Viewed       | use-climb-actions.ts:88                                            | `climbUuid`, `boardLayout`                                                                                            | User opened climb details. WEB-ONLY now — mobile retired this; mobile climb-view opens fire `Play Drawer Opened` with `source: climb_view`. |
| Climb Shared            | use-climb-actions.ts:196,204                                       | `climbUuid`, `boardLayout`, `method` (native/clipboard)                                                               | User shared via web share or copy                                                                                                           |
| Mirror Climb            | use-climb-actions.ts:174                                           | `climbUuid`, `boardLayout`                                                                                            | User flipped climb horizontally                                                                                                             |
| Set Active Climb        | QueueContext.tsx:598,740,862; queue-bridge-context.tsx:270,389,536 | `climbUuid`, `boardType`, `layoutId`, `source` (setCurrentClimb / setCurrentClimbQueueItem / takeControl / bridge.\*) | User activated a climb (any UI path — button, queue nav, list tap, swipe, playlist, browse). Fired centrally from queue context mutators.   |
| Open in Aurora App      | use-climb-actions.ts:160                                           | `climbUuid`, `boardLayout`                                                                                            | User clicked "open in app"                                                                                                                  |
| Create Climb Set Active | create-climb-form.tsx:747                                          | `boardLayout`                                                                                                         | User toggled active during create                                                                                                           |
| Beta Video Added        | attach-beta-link-form.tsx:137                                      | `boardType`, `climbUuid`, `platform` (youtube/vimeo)                                                                  | User attached beta video link                                                                                                               |
| Beta Video Link Clicked | boardsesh-beta-card.tsx:56                                         | `boardType`, `climbUuid`, `platform`                                                                                  | User clicked embedded video                                                                                                                 |
| Beta Video Opened | open-video.ts (`betaVideoOpened`) | `source` (home_project_beta/home_fresh_beta/feed_card/crew_ring/climb/logbook/profile/your_videos/notice/other), `board_name`, `is_own` | App only, with the climber's own Allow: a video posted here was opened, never which |

### 2.3 Logbook / Ticks / Ascents (6 events)

| Event Name          | File:Line                 | Properties                                                     | Context                          |
| ------------------- | ------------------------- | -------------------------------------------------------------- | -------------------------------- |
| Tick Button Clicked | tick-button.tsx:63        | `climbUuid`, `boardLayout`                                     | User opened quick tick modal     |
| Tick Logged         | logascent-form.tsx:166    | `climbUuid`, `boardLayout`, `attemptType` (send/flash/project) | User submitted full logbook form |
| Tick Save Failed    | logascent-form.tsx:176    | `climbUuid`, `error_message`                                   | Save attempt failed              |
| Quick Tick Saved    | use-tick-save.ts:166      | `climbUuid`, `boardLayout`, `attemptType`                      | Quick tick modal submitted       |
| Quick Tick Failed   | use-tick-save.ts:178      | `climbUuid`, `error_message`                                   | Quick save failed                |
| Logbook Row Clicked | logbook-feed-item.tsx:449 | `climbUuid`                                                    | User tapped logbook entry        |

### 2.4 Queue Management (11 events)

| Event Name              | File:Line                                     | Properties                                                                                      | Context                                                                                                                          |
| ----------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Add to Queue            | queue-button.tsx:39, use-climb-actions.ts:138 | `climbUuid`, `boardLayout`, `source` (optional)                                                 | User added climb to session queue                                                                                                |
| Remove from Playlist    | playlist-action.tsx:103                       | `climbUuid`, `playlistName`                                                                     | User removed from saved playlist                                                                                                 |
| Add to Playlist         | playlist-action.tsx:111                       | `climbUuid`, `playlistName`                                                                     | User added to saved playlist                                                                                                     |
| Create Playlist         | playlist-action.tsx:162                       | `playlistName`, `boardLayout`                                                                   | User created new playlist                                                                                                        |
| Queue Cleared           | layout-client.tsx:64,28                       | `source` (optional)                                                                             | User cleared session queue                                                                                                       |
| Queue Navigation        | play-view-drawer.tsx:569+                     | `direction` (next/prev), `source` (optional)                                                    | User navigated queue via button                                                                                                  |
| Play Mode Navigation    | play-view-client.tsx:114,126                  | `direction` (next/prev), `source`                                                               | User swiped between climbs in play mode                                                                                          |
| Queue Operation         | queue-metrics.ts:27                           | `operation` (setCurrentClimb/addToQueue/etc), `durationMs`, `mode` (local/party/party-offline)  | Queue state changed (throttled to 5 per operation per session)                                                                   |
| Queue Operation Error   | queue-metrics.ts:38                           | `operation`, `mode`                                                                             | Queue operation failed (max 10 per session)                                                                                      |
| Play Drawer Opened      | queue-control-bar.tsx:802                     | `climbUuid`, `boardName`, `layoutId`, `source` (`climb_view` / `current_queue_item` / `mobile`) | User opened the play drawer (`climb_view` = real climb-view; `current_queue_item` = queue-nav/accessory tap; `mobile` = default) |
| Session Queue Generated | start-sesh-drawer.tsx:613                     | `count` (queue items generated)                                                                 | Workout generator produced queue                                                                                                 |

### 2.5 Board Search / Filtering (7 events)

| Event Name                 | File:Line                       | Properties                             | Context                         |
| -------------------------- | ------------------------------- | -------------------------------------- | ------------------------------- |
| Climb Search Performed     | ui-searchparams-provider.tsx:54 | `query`, `boardLayout`                 | User submitted search text      |
| Search Hold Filter Changed | climb-search-form.tsx:212       | `boardLayout`, `selectedHolds` (array) | User tapped hold in heatmap     |
| Search Hold Filter Cleared | climb-search-form.tsx:228       | `boardLayout`                          | User reset hold filter          |
| Search Zone Enabled        | climb-search-form.tsx:283       | `boardLayout`                          | User toggled zone search on     |
| Search Zone Cleared        | climb-search-form.tsx:291       | `boardLayout`                          | User cleared zone selection     |
| Search Zone Mode Changed   | climb-search-form.tsx:304       | `boardLayout`, `mode`                  | User toggled between zone types |
| Search Zone Updated        | climb-search-form.tsx:355       | `boardLayout`, `zoneName`              | User edited zone bounds         |

### 2.6 Playlist / Workout Generator (6 events)

| Event Name                    | File:Line                         | Properties                                 | Context                           |
| ----------------------------- | --------------------------------- | ------------------------------------------ | --------------------------------- |
| Workout Generator Opened      | playlist-generator-drawer.tsx:88  | `boardLayout`                              | User clicked AI generator button  |
| Workout Generated             | playlist-generator-drawer.tsx:287 | `boardLayout`, `workoutType`, `climbCount` | AI playlist generated             |
| Create Playlist (via drawer)  | create-playlist-drawer.tsx:122    | `playlistName`, `boardLayout`              | User created playlist from drawer |
| Liked Climbs Add All To Queue | liked-climbs-view-content.tsx:102 | `count`                                    | User bulk-added liked climbs      |
| Playlist Shared | playlist-detail-content.tsx:313; mobile discover/[playlist_uuid].tsx | `playlistUuid`, `method` | Tapped Share on a playlist. Web: native/clipboard. Mobile: `share`, an intent |
| Setter Shared | setter-share-button.tsx:25; mobile SetterPlaylistScreen.tsx | `username`, `method` | Tapped Share on a setter page. Web: native/clipboard. Mobile: `share`, an intent |

### 2.7 Navigation / UI (8 events)

| Event Name                    | File:Line                                         | Properties                                                 | Context                            |
| ----------------------------- | ------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------- |
| Logbook Thumbnail Clicked     | logbook-feed-item.tsx:473                         | `climbUuid`                                                | User tapped logbook photo          |
| Angle Changed                 | angle-selector.tsx:80                             | `angle` (degrees), `boardLayout`                           | User rotated board view            |
| App Install Click             | home-page-content.tsx:208,230                     | `platform` (ios/android), `source` (app-store/google-play) | User clicked app store link        |
| Onboarding Tour Started       | onboarding-tour-provider.tsx:188                  | `durationSeconds`                                          | User started first-time experience |
| Onboarding Tour Step Viewed   | onboarding-tour-provider.tsx:167                  | `stepName`, `stepIndex`                                    | User saw step in tour              |
| Onboarding Tour Completed     | onboarding-tour-provider.tsx:233                  | `durationSeconds`, `totalSteps`                            | User finished tour                 |
| Onboarding Tour Skipped       | onboarding-tour-provider.tsx:260                  | `skippedAtStep`, `durationSeconds`                         | User closed tour early             |

### 2.8 Bluetooth / Hardware (11 events)

| Event Name                      | File:Line                              | Properties                                                        | Context                                             |
| ------------------------------- | -------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------- |
| Bluetooth Connection Success    | use-board-bluetooth.ts:390             | `boardLayout`                                                     | Device paired and connected                         |
| Bluetooth Connection Failed     | use-board-bluetooth.ts:415             | `boardLayout`                                                     | BLE connection attempt failed                       |
| Bluetooth Connection Cancelled  | packages/mobile/src/lib/ble/use-board-bluetooth.ts | `boardName`, `layoutId`, `sizeId`                       | Picker dismissal or provider teardown during selection; neither is a connection failure |
| Bluetooth Disconnected          | use-board-bluetooth.ts:181,371,455,480 | `boardLayout`, `reason`                                           | Device lost connection                              |
| Climb Sent to Board Success     | bluetooth-context.tsx:106              | `climbUuid`, `boardLayout`                                        | LED frames transmitted                              |
| Climb Sent to Board Failure     | bluetooth-context.tsx:111,119          | `climbUuid`, `boardLayout`, `error_reason`                        | Frame transmission failed                           |
| Play Mode Entered               | queue-control-bar.tsx:1367             | `boardLayout`                                                     | User entered play/send mode                         |
| Board Render Error              | rendering-metrics.ts:11                | `context` (thumbnail/card/full-board/feed), `renderer` (svg/wasm) | SVG/WebAssembly render failed (max 5 per session)   |
| Board Worker Rendering Disabled | rendering-metrics.ts:22                | `reason` (load-failed/construct-failed)                           | Web Worker initialization failed (once per session) |
| Beta Caption Copied/Failed      | attach-beta-link-form.tsx:157+         | `boardType`, `climbUuid`, `surface` (card/drawer)                 | User copied beta share caption                      |

### 2.9 Sessions / Collab (3 events)

| Event Name                 | File:Line                   | Properties                                                                              | Context                               |
| -------------------------- | --------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------- |
| Session Started            | start-sesh-drawer.tsx:356   | `boardName`, `hasGoal`, `isDiscoverable`, `generatedQueueCount`, `generatedWorkoutType` | Host created session                  |
| Session Joined             | board-session-bridge.tsx:59 | `session_id`, `board_name`, `layout_id`                                                 | Guest joined via link/QR              |
| Mirror Climb (in sessions) | use-climb-actions.ts:174    | `climbUuid`, `boardLayout`                                                              | User mirrored climb in shared session |

### 2.10 Server-Side Cache (1 event)

| Event Name                     | File:Line                       | Properties                                                          | Context                  |
| ------------------------------ | ------------------------------- | ------------------------------------------------------------------- | ------------------------ |
| Climb Search Cache Invalidated | climb-search-cache.server.ts:31 | `boardName`, `layoutId`, `source` (internal-route/save-climb-proxy) | Server cache revalidated |

### 2.11 Performance / System (3 events)

| Event Name  | File:Line               | Properties                                                                                         | Context                                    |
| ----------- | ----------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| $pageview   | analytics.ts:145        | `$current_url` (sanitized pathname)                                                                | Page navigation (per `usePathname()`)      |
| $web_vitals | analytics-client.tsx:50 | `$current_url`, `$web_vitals_LCP_*`, `$web_vitals_CLS_*`, `$web_vitals_FCP_*`, `$web_vitals_INP_*` | Core Web Vitals batch (LCP, CLS, FCP, INP) |

---

## 3. Backend Events - Server-Only

### Live Activity Events (iOS Push Notifications)

**File:** `/packages/backend/src/services/analytics/live-activity.ts`

| Event Name                                      | distinctId                          | Properties                                                                                                                                                    | Context                                          |
| ----------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Live Activity Started                           | `userId`                            | `sessionId`, `tokenLength`, `apnsConfigured`, `tokenPreviouslyRegistered`, `tokenRebound`                                                                     | Push token registered for session                |
| Live Activity Ended                             | `userId`                            | `sessionId`, `reason` (unregister/session-ended), `tokenCount`                                                                                                | Push subscription cleanup                        |
| Live Activity Widget Navigation                 | `userId`                            | `sessionId`, `action` (next/prev), `outcome` (success/rate_limited/error), `statusCode`, `queueLength`, `serverCurrentIndex`, `targetIndex`, `boundSessionId` | Widget next/prev button in notification          |
| Live Activity Widget Navigation Attribution Gap | `live-activity-session:{sessionId}` | Same as above + `reason: 'missing_user_id'`                                                                                                                   | Widget nav without user context (error tracking) |
| Live Activity Push Delivery                     | `live-activity-session:{sessionId}` | `sessionId`, `event` (update/end), `source` (event/heartbeat/registration), `tokenCount`, `sentCount`, `failedCount`, `staleCount`, `elapsedMs`               | Batch push send results                          |

**Backend Event Properties:**

- `service: 'boardsesh-backend'` (auto-added)
- `environment: $POSTHOG_ENVIRONMENT` (auto-added)
- `$process_person_profile: false` (for session-scoped events)

**Backend PostHog Initialization:**
**File:** `/packages/backend/src/services/analytics/posthog.ts`

- SDK: `posthog-node`
- Host: `$POSTHOG_HOST` (default `us.i.posthog.com`)
- Flush: 20 events or 10s (configurable)
- Error handling: Logged warnings, non-blocking

---

## 4. Proxy & Infrastructure

### PostHog Reverse Proxy

**File:** `/packages/backend/src/handlers/posthog.ts`

- **Path:** `/api/posthog/*` → `https://us.i.posthog.com/*`
- **Purpose:** First-party cookie domain (ad-blocker evasion)
- **Max body:** 64 KB
- **Timeout:** 5s
- **CORS:** Applied (see `cors.ts`)
- **Fallback:** If proxy down, client can override to `us.i.posthog.com` directly via `NEXT_PUBLIC_POSTHOG_HOST` env var

---

## 5. Feature Flags & Config

**Vercel Flags:** Empty runtime config (see `/packages/web/app/flags.ts`)

- No PostHog feature flags currently integrated
- Uses Vercel native flags for deploy previews (`vercel-flag-overrides` cookie)

**PostHog Feature Flag Calls:**

- No `getFeatureFlag()` or `isFeatureEnabled()` calls found
- SDK supports it but not currently used

---

## 6. Analytics Quality & Patterns

### Gaps & Inconsistencies

1. **Session Lifecycle Incomplete:**
   - ✅ `Session Started` (host creates)
   - ✅ `Session Joined` (guest joins)
   - ❌ `Session Ended` (never fired — only via Live Activity widget tracking)
   - ❌ `Session Left` (no tracking when user leaves shared session)
   - **Impact:** Cannot measure session duration or member churn

2. **Logbook vs. Quick Tick Duplication:**
   - Both `Tick Logged` and `Quick Tick Saved` fire for same action
   - No clear distinction in properties
   - **Impact:** Counts inflated for "tick attempts"

3. **Beta Videos Sparse:**
   - Link click, add, copy tracked
   - ❌ No "Beta Video Removed" event
   - ❌ No view duration / engagement time
   - **Impact:** Cannot measure video watch-through or retention

4. **Bluetooth Partially Instrumented:**
   - Connection success/failure tracked
   - Climb sent success/failure tracked
   - ❌ No connection attempt count
   - ❌ No reconnect loop detection
   - ❌ No LED state validation or error codes
   - **Impact:** Hard to diagnose intermittent hardware issues

5. **Queue Operations Throttled:**
   - Max 5 per operation type per session (documented in `queue-metrics.ts`)
   - **Impact:** Cannot debug long-tail queue errors; only first 10 errors per session visible

6. **Search vs. Filter Conflation:**
   - `Climb Search Performed` for text search
   - `Search Hold Filter Changed` for heatmap tap
   - `Search Zone Enabled/Cleared/Updated` for zone drawing
   - No unified "search_context" property
   - **Impact:** Hard to correlate hold-based and zone-based searches

7. **One-Off Events Never Reused:**
   - `Angle Changed` (only call site: line 80)
   - `App Install Click` (only call site, two iOS/Android variants)
   - `Onboarding Tour *` (5 events, used in single component)
   - **Impact:** Suggests reactive instrumentation rather than strategic dashboard design

8. **Admin URLs Excluded:**
   - All analytics blocked on `isAdminAnalyticsUrl()` paths
   - ❌ No internal team usage tracking
   - ❌ No A/B test exposure data from admins
   - **Impact:** Cannot measure dogfooding or internal UX validation

### Strengths

1. **Identity Cohesion:**
   - Anonymous → authenticated merge through `identify()` alone, on web and mobile
   - Email and language person properties tracked

2. **First-Party Analytics:**
   - Reverse proxy + localStorage avoids ad-blocker blind spots
   - Hostname-gated to production only (staging safe)

3. **Event Namespacing:**
   - Consistent "Entity + Action" naming: "Climb Created", "Queue Navigation", "Bluetooth Connection Success"
   - Clear error variants: "Climb Create Failed", "Climb Sent to Board Failure"

4. **Rich Context:**
   - Most events include `boardLayout` for cross-layout analysis
   - Climbs tracked with `climbUuid` for drill-down
   - Mode tracking in queue operations (local/party/party-offline)

---

## 7. Key Findings for PM Analysis

### High-Value Dashboards (Easy Wins)

1. **Climb Creation Funnel:**
   - `Climb Created` (event + draft flag) → filter by holdCount distribution
   - `Climb Create Failed` (error tracking)
   - Identify high-friction hold counts

2. **Authentication Cohort:**
   - `Signup Completed` → `Login Succeeded` retention (7-day, 30-day)
   - Auth method breakdown: credentials vs. OAuth providers
   - Email verification impact on login flow

3. **Session Engagement:**
   - `Session Started` (host) vs. `Session Joined` (guests)
   - Host behavior: goal-setting, discoverability flags
   - **Gap:** No session_ended; must infer from session duration

4. **Bluetooth Reliability:**
   - Connection success rate by `boardLayout`
   - "Climb Sent" success / failure ratio
   - Correlate with device OS (not tracked — **gap**)

### Missing Instrumentation (Recommended Additions)

1. **Session Lifecycle:**

   ```typescript
   track('Session Ended', { session_id, duration_seconds, member_count, reason });
   track('Session Left', { session_id, role: 'host' | 'guest', reason });
   ```

2. **Queue Depth Metrics:**

   ```typescript
   track('Queue Modified', { operation, queue_length, index_changed_to });
   ```

3. **Hardware Diagnostics:**

   ```typescript
   track('Bluetooth Reconnect', { attempt_count, last_success_ms_ago });
   track('LED Validation Failed', { board_name, error_code });
   ```

4. **Search Funnel:**

   ```typescript
   track('Search Started', { search_type: 'text' | 'holds' | 'zone' });
   track('Search Result Clicked', { search_type, rank, climb_uuid });
   ```

5. **Feature Adoption:**
   ```typescript
   track('Feature Used', { feature_name, first_time: boolean });
   // For: Playlist generator, mirror mode, zone search, etc.
   ```

---

## 8. Event Volume Forecast

**Assumptions:**

- 1,000 DAU
- 5 avg events per session (excluding pageviews/web vitals)
- 2 pageviews per session
- 1 web_vitals batch per pageview

**Daily:**

- Track events: 5,000
- Pageviews: 2,000
- Web vitals: 2,000
- **Total: ~9,000 events/day** (well within PostHog's quota)

**Monthly:**

- ~270K events
- **Cost impact:** Negligible at standard PostHog tier (usually 1M+ free)

---

## 9. File Reference Index

### Client-Side (Web)

- `/packages/web/app/lib/analytics.ts` — Core track/identify functions
- `/packages/web/app/lib/analytics.server.ts` — Server-side wrapper (Vercel only)
- `/packages/web/app/components/analytics-client.tsx` — Web Vitals capture
- `/packages/web/app/components/providers/analytics-identity.tsx` — Identity lifecycle
- `/packages/web/app/lib/analytics-paths.ts` — URL sanitization rules

### Server-Side (Backend)

- `/packages/backend/src/services/analytics/posthog.ts` — PostHog Node SDK init & event capture
- `/packages/backend/src/services/analytics/live-activity.ts` — Live Activity event helpers
- `/packages/backend/src/handlers/posthog.ts` — Reverse proxy handler
- `/packages/backend/src/__tests__/analytics-posthog.test.ts` — Backend event tests

### Event Sources (Top 10 by Call Volume)

1. `bottom-tab-bar.tsx` — 9 track() calls
2. `queue-control-bar.tsx` — 5+ track() calls
3. `climbs-list.tsx` — 4+ track() calls
4. `playlist-action.tsx` — 3+ track() calls
5. `favorite-action.tsx` — 3+ track() calls
6. `play-view-drawer.tsx` — 4+ track() calls
7. `climb-search-form.tsx` — 6+ track() calls
8. `auth-page-content.tsx` — 4+ track() calls
9. `use-climb-actions.ts` — 8+ track() calls
10. `use-board-bluetooth.ts` — 6+ track() calls

---

**Report Generated:** 2026-05-18
**Total Lines Scanned:** 45,000+
**Unique Event Names:** 94 (89 web + 5 backend)
**Call Sites:** 150+ (119 web + 31 backend/tests)

---

## Appendix A — 2026-05-18 instrumentation patch (Board Sessions & Hardware dashboard)

Six events added or enriched to unblock the new dashboard at `/dashboard/1597030`.

### New events (3)

| Event                      | Properties                                                                                                                                      | Emit sites                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Session Ended`            | `sessionId`, `durationSec`, `peerCount` (high-water-mark), `climbsAttempted`, `endedBy` (`user_left` / `tab_closed` / `server_disconnect`)      | `graphql-queue/hooks/use-session-id-management.ts` (user_left), `graphql-queue/QueueContext.tsx` (server_disconnect via `connectionState === 'error'`, tab_closed via `pagehide`). State held in `packages/web/app/lib/session-lifecycle-tracking.ts`.                                                                                                                                                                        |
| `Pairing Failed`           | `boardType`, `stage` (`scan` / `user_cancelled` / `gatt_connect` / `service_discover` / `first_write` / `unknown`), `errorCode`, `errorMessage` | `board-bluetooth-control/use-board-bluetooth.ts`. Fires alongside existing `Bluetooth Connection Failed` (kept for back-compat).                                                                                                                                                                                                                                                                                              |
| `Climb Added to Queue`     | `boardLayout`, `addedFromTab` (`search` / `playlist` / `climb_detail` / `peer_broadcast` / `unknown`), `currentQueueLength`, `partyMode` (bool) | `graphql-queue/QueueContext.tsx` (self), `graphql-queue/hooks/use-queue-event-subscription.ts` (peer_broadcast). Source attribution wired at: `climb-actions/use-climb-actions.ts`, `climb-actions/actions/queue-action.tsx` (both `climb_detail`); `climb-actions/queue-button.tsx`, `climb-card/climb-list-item.tsx` swipe (both `search`); `liked-climbs-view-content.tsx` (`playlist`). Other sites default to `unknown`. |
| `Climb Removed from Queue` | `boardLayout`, `partyMode`, `removedBy` (`self` / `peer`)                                                                                       | Same files as `Climb Added to Queue`.                                                                                                                                                                                                                                                                                                                                                                                         |

### Enriched existing events (3)

| Event                         | New properties                                                                                                                                  | Reason kept distinct from new event                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `Bluetooth Disconnected`      | `disconnectReason` (`user_initiated` / `gatt_error` / `unknown`), `connectionDurationSec`                                                       | Existing `reason` and `duration_connected_ms` properties preserved so older dashboards continue to render. |
| `Climb Sent to Board Failure` | `failureReason` (`characteristic_unavailable` / `not_connected` / `write_aborted`), `climbHoldCount` (count of `'p'` markers in `climb.frames`) | Pure addition — no existing property names overwritten.                                                    |

### Decisions made during implementation

- `partyMode = users.length > 1` (anything more than the local user counts as a party).
- `server_disconnect` detected via React-level `connectionState === 'error'`, not by editing `websocket-connection-manager.ts` directly — the manager doesn't know session IDs and the React signal is equivalent.
- `endedBy: 'idle'` not implemented — there's no inactivity timer that ends sessions today. Inline TODO marks the spot.
- `tab_hidden` not implemented as a Bluetooth disconnect reason — there's no code path that drops BLE on `visibilitychange`.
- `climbsAttempted` is incremented on every current-climb change (not on every BLE send) because BLE may be off.

### Validation

- `vp run typecheck:web` clean.
- `vp check` clean on every touched file. (Four pre-existing format issues in untouched files — three docs files and one drizzle snapshot — are unrelated.)
- 354 bluetooth tests, 126 graphql-queue/persistent-session/session-creation tests, 11 offline-mutations tests all pass.

### Follow-up enrichment (recommended, not implemented)

The Boardsesh user base skews **solo-BLE**: most users connect a board over Bluetooth and never start a party session ([[project-sessions-are-optional]]). To make session-mode a one-click breakdown on every BLE tile in the future, enrich `Bluetooth Connection Success` and `Climb Sent to Board Success` / `Failure` with `inActiveSession: bool` derived from `persistentSession.users.length > 0`. Today the same insight needs a HogQL join. Low effort, high analytical leverage.

## Appendix B — 2026-09-21 honest Bluetooth states (#5654)

Three mobile events so the "opened a climb, never scanned" stage of the newcomer funnel can be measured, plus two rows for the tab-bar platter and Climbs header board marks (`Board Controls Opened`, and `placement` on `Quick Tick Opened`). The definitions live in `packages/shared/analytics/src/events.ts`.

| Event                            | Properties                                                                                                                                          | Emit sites                                                                                                                                                                                                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Board Connect Tapped`           | `surface` (`play_drawer` / `toolbar` / `app_bar` / `board_control_indicator` / `wall_empty_state` / `wall_kiosk` / `create_climb` / `picker_scan_again` / `notification` / `first_connect_card` / `put_on_wall`; `first_connect_pill` until #7000), `boardName`, `reconnect`, `placement?` (`regular` / `inline`) | `packages/mobile/src/lib/analytics-board-connect.ts`, called from `use-lightbulb-control.ts`, `WallEmptyState.tsx`, `WallScrubber.tsx`, `use-create-climb-screen.ts`, the device picker's Scan again in `bluetooth-provider.tsx` and the Android session notification's bulb in `live-activity-bridge.tsx`. Fires on the tap, before permissions. `placement` comes only from the iOS 26 tab-bar platter's bulb (open or collapsed); the floating JS capsule's bulb shares `board_control_indicator` and sends none. |
| `Board Controls Opened`          | `surface` (`board_control_indicator` / `toolbar` / `app_bar` / `header_pill` / `play_drawer`; the type also admits `first_connect_card`), `placement?` (`regular` / `inline`), `source?` (`button` / `bulb` / `mini_bar` / `player_menu`, play drawer only: the view that was held, or ⋯; pre-release QA builds sent `wall_control` / `bulb_long_press`) | `packages/mobile/src/providers/ble-control-sheet-provider.tsx` (`open(source)`), via `trackBoardControlsOpened` in `analytics-board-connect.ts`, and since #7000 the player's own sheet in `PlayCore.tsx` (`surface: 'play_drawer'` plus `source`). Fires only when the sheet opens, which needs this device to hold the link. Callers: a lightbulb's long-press, the Climbs header's "You have the board" pill (`header_pill`), and in the player a hold on any view of the board control (through `use-wall-control.ts`), and ⋯ › Board controls. A tap never opens it. |
| `Wall Control Shown`             | `state` (`connect` / `put_on_wall`), `climbUuid` | `packages/mobile/src/components/play-drawer/use-wall-control-shown.ts`, via `analytics-wall-control.ts`. `connect` once per player open, `put_on_wall` once per climb per open, only while drawn. QA builds of PR #7017 also sent `variant`. |
| `Wall Control Tapped`            | `state` (`connect` / `on_wall_unlinked` / `put_on_wall` / `lit` / `dark` / `crew` / `take_wall` / `release_wall` / `none`), `action` (`disconnect` / `connect` / `put_on_wall` / `relight` / `relay` / `take_wall` / `release_wall` / `noop`), `control` (`button` / `bulb` / `mini_bar`) | `use-wall-control.ts`, via `analytics-wall-control.ts`. One handler for every view of the player's board control: the wall button (full width, or in a workout's top row), the first row's bulb, and the MiniPlayer's bulb standing in for a tablet or open-Duo player's, with the bulb chosen (`mini_bar`). Pre-release QA builds sent `wall_control` for the button. `disconnect` is a tap on You have the board (`state: lit`); pre-release QA builds sent `open_sheet` there. |
| `Quick Tick Opened`              | `source` (mobile `play_fab` / `logbook_card` / `climb_actions` / `queue_bar`), `placement?` (`regular` / `inline`) | `use-log-ascent-action.ts`, `use-climb-actions.ts`, `use-play-tick-opener.ts`. `logbook_card` is "Log a try" on the player's Logbook card. `placement` comes only from the tab-bar platter's tick, whose `source` stays `queue_bar` (shared with the JS bars). |
| `Support Link Tapped`            | `surface` (`acknowledgements` / `account` / `home-card`), `cadence` (`monthly` / `once`, Home card only) | `packages/mobile/src/lib/analytics-support-link.ts`, called from `app/acknowledgements.tsx`, the Account row in `app/user-drawer.tsx` and `src/components/home/HomeSupportCard.tsx`. Fires on the tap, before the in-app browser opens. Only US-storefront iPhones and the Expo browser app can see a link (`donation-links.ts`). |
| `Bluetooth Unavailable`          | `reason` (`unauthorized` / `powered_off` / `unsupported` / `unknown`), `surface` (`connect` / `quickstart_scan`), `platform`, `boardName` (connect only) | `packages/mobile/src/lib/ble/bluetooth-unavailable.ts`, called from `bluetooth-unavailable-alert.ts` (connect) and `use-board-scan.ts` (quickstart). Fires with the alert or sheet state.                                                                    |
| `Board Quickstart Scan Finished` | `outcome` (`completed` / `stopped` / `error`), `found_count`, `serialless_count`, `moonboard_count`                                                 | `packages/mobile/src/lib/ble/use-board-scan.ts`. Once per quickstart scan that started the radio. `trigger` says who did: `picker_auto`, `picker_tap`, or `app_open` (the silent scan on app open: no `bleEvidence*`, sent for 10% of sessions).                                                                                                                                                             |

### Decisions

- `Bluetooth Permission Denied` still fires for every Android denial. A browser with no Web Bluetooth (Expo web in Safari, Firefox or any iOS browser) no longer counts as one: it is `Bluetooth Unavailable {reason: 'unsupported'}`. `Bluetooth Unavailable` adds `unauthorized` only when only the Settings app can fix it (iOS denial, Android "never ask again").
- On the `connect` surface, `Bluetooth Permission Denied` carries `attempt` and `permission_status` (#6003). `permission_status` is `denied` (Android will ask again, and the alert offers Try again) or `blocked` (it won't, and the alert offers Open Settings). `attempt` is 1 for a connect the climber started and 2 or more for one started from Try again, so `attempt >= 2` counts retries that were refused again; a retry that was granted has no marker, because the event only fires on a denial. Read the retry's success as the before/after rate of `connect`-surface denials with no later `Bluetooth Scan Started`. A connect started from Try again also sends no `Board Connect Tapped`, so its `Bluetooth Scan Started` and what follows belong to the tap that raised the alert. Cancelling the alert and tapping the bulb again starts back at 1. Both are snake_case or single-word because the #6003 plan names them that way, and both are missing on `quickstart_scan` and on bundles older than the retry. A second "Don't allow" usually still reads as `denied`, because the dialog was on screen for longer than the 500 ms window below; the tap after it is the one that reads `blocked`.
- Android's `never_ask_again` counts as `unauthorized` only when the permission request came back inside 500 ms, meaning no dialog was drawn. React Native also reports `never_ask_again` when a climber closes the first dialog with back or a tap outside, and Android shows that dialog again next time. A slow phone that misses the window reads as a plain denial, so `unauthorized` on Android undercounts rather than overcounts.
- A connect picker whose scan hears nothing now stays open in its empty state (tips, Scan again, the no-lights offer) instead of failing at the 30 s scan timeout. So `Bluetooth Connection Failed {failureReason: 'board_not_found'}` no longer fires for an empty picker scan. Those sessions still show as `BLE Picker Devices Resolved {devicesTotal: 0}`, and the connect ends as `user_cancelled` when the climber closes the sheet, taps Scan again or takes the wall without lights. It also ends as `user_cancelled` when the scan window closes with the app in the background (the Android session notification's bulb), because nobody is there to close the sheet. Read `board_not_found` across this release as a break in the series.
- Scan again in the connect picker cancels the empty picker and starts a new connect, so it logs `Bluetooth Connection Failed {failureReason: 'user_cancelled'}` for the attempt it replaces, followed by `Board Connect Tapped {surface: 'picker_scan_again', reconnect: false}`. The new connect always opens the picker straight away, without the silent search for a remembered board.
- `reason: 'unknown'` is outside the three reasons the plan named. It covers a stop the radio state can't explain, so those stops aren't counted as the radio being off.
- `found_count` is snake_case because the #5654 experiment plan names it that way. The other properties follow the camelCase used by the Bluetooth events around them.
- `found_count` counts distinct serials only, before and after 2026-10, so its series doesn't break. The quickstart now also lists boards that advertise no serial; `serialless_count` counts those, one per BLE device (MoonBoards and Kilter-built boxes that advertise a bare `Kilter Board`), and `moonboard_count` is the MoonBoard part of it. Both count devices heard, not boards: a controller that rotates its private Bluetooth address mid-scan (Android reports the address as the device id) can count twice. Both are snake_case to match `found_count`. A scan that heard no board has all three at zero; older events carry no `serialless_count`.
- "Scanned" for the #5654 funnel is `Bluetooth Scan Started` (connect) or `Board Quickstart Scan Finished` (quickstart). The quickstart doesn't fire `Bluetooth Scan Started`, because that event's board config properties don't exist before a board is picked.

---

## Appendix C — 2026-09-21 launch-gate telemetry (#5654)

The first-run gate went silent for 10 weeks (2.2.0 to #5654) and nothing noticed, because no event
said whether it had decided anything. Native app only: the Expo browser build sends neither event,
because its launch URL is always the page, so every launch would read as a deep-link launch. Names
live in `SHARED_EVENTS`
(`packages/shared/analytics/src/events.ts`), where the full property contracts sit beside them.

### New events (2)

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `Onboarding Gate Evaluated` | `outcome` (`would_present` / `skipped` / `stalled`), `reason` (`no_board` / `has_board` / `deep_link_segment` / `launched_by_url` / `segment_after_reads` / `not_ready` / `board_unresolved` / `reads_pending`), `step` (`intro` / `board` / null), `had_board`, `seen_flag`, `account_age_hours`, `ota_is_embedded`, `trigger` (`cold_start` / `remount` / `account_switch`), `top_segment`, `ms_since_mount` (from the switch on an `account_switch` decision), `after_stall` | `packages/mobile/src/lib/onboarding/onboarding-gate-analytics.ts`, called from `OnboardingGate.tsx` once per decision and from its 15 s foreground-only stall watchdog | Decisions skip a returning climber's steady state (board bound, seen flag not false) and the signed-out login screen, so they are roughly newcomers and climbers without a board. Stalls are sent for every climber |
| `Board Look Step Evaluated` | `outcome` (`would_present` / `skipped`), `reason` (`never_asked` / `look_chosen` / `step_seen`) | `packages/mobile/src/lib/board-render/board-look-step-evaluation-log.ts`, from `BoardLookStepGate.tsx` in log-only mode | Once per device (AsyncStorage marker `boardLookStepEvaluationLogged`) |

### Reading them

- `outcome: 'would_present'` is not a presentation. In #5654's first PR both gates evaluate and log
  only; nothing is pushed. A later change turns presenting on for new accounts and adds `presented`.
- `stalled` should stay under 1% of launches. Divide by `OTA Update Status` (one per launch), not by
  this event's own count: stalls report for every climber while decisions leave out the returning
  majority, so the event's own count would overstate the rate several times over. A spike means the
  gate's inputs stopped arriving again; `reason` names which one.
- A mount that stalls and then decides sends two events. The late decision carries
  `after_stall = true`; leave it out when counting decisions, and use it to see how many stalls
  resolved on their own.
- `account_age_hours` splits new accounts from existing ones. The gate waits up to 5 s for the
  profile before it decides, so a null age means that read failed or timed out.
- Compare `Onboarding Gate Evaluated` (`trigger = remount`, `after_stall = false`) with
  `Login Succeeded` for the "does the gate run after sign-in" check. `ota_is_embedded` splits first
  launches (binary JS) from OTA JS.

### First-board picker (#5654, PR 3)

The onboarding gate now opens something for one group: an account at most 7 days old with no
board gets the board picker in first-board mode ("Where do you climb?"), at most twice per account,
never offline, never over a link or a tapped notification, and never with
`first-board-picker-kill` on. It ships to every
new account with no control, so it is read descriptively (2.6.0 cohorts against 2.5.0), with the
skip rate and `Board Created` per newcomer as guardrails.

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `Onboarding Gate Evaluated` (changed) | adds `outcome: 'presented'` (reason `new_account`, step `first_board`), the skip reason `launched_by_notification` (a tapped push opened the app; it routes into a tab and leaves no launch URL, so `launched_by_url` misses it), `picker_verdict` (`presented` / `profile_unavailable` / `not_new_account` / `kill_switch` / `offline` / `shown_twice` / `storage_error`, null off the no-board branch) and `picker_times_shown` (showings before this decision, null when not read) | `OnboardingGate.tsx` via `onboarding-gate-analytics.ts` | Unchanged |
| `First Board Path Chosen` | `path` (`gym` / `own` / `scan` / `gym_map`) | `use-first-board-picker-tracking.ts`, from the picker's choices | One per tap; a climber can try several |
| `First Board Picker Skipped` | `method` (`close_button` = the header X "Not now" / `dismissed` = swipe or Android back), `secondsOpen`, `lastPath` | `use-first-board-picker-tracking.ts`, when the picker unmounts with no board stored | At most one per showing, so at most two per account |

- **Skip rate** = `First Board Picker Skipped` (`entry = 'launch_gate'` or absent, see PR 5 below)
  ÷ `Onboarding Gate Evaluated` with `outcome = 'presented'`. A bind from any path the picker leads to (the list, the builder, the gym
  map, the Bluetooth scan) is not a skip, because every bind writes the board before it navigates.
- **Bound from the picker**: `Onboarding Board Activated` (source `onboarding`) after a `presented`
  decision. The picker also fires `Board Picker Opened` with source `onboarding` like any picker.
  Every bind path counts, the gym map included: the picker forwards `source` to `/gyms`, which
  binds through the same `useActivateBoard` as the picker itself.
- `picker_verdict` on the `would_present` rows says why a climber without a board did not get the
  picker; `not_new_account` is the existing fleet, which never gets it.

### Sign-up counting, board type and shared-climb replay (#6027)

Mobile only, shipped by OTA on 2026-10-05. Reading notes and queries: `docs/analytics/growth-metrics.md`.

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `Login Attempted` / `Login Succeeded` / `Login Failed` / `Login Cancelled` / `Signup Completed` (changed) | adds `provider` (`email` / `google` / `apple`); `auth_method` (`credentials` / `google` / `apple`) is unchanged | `loginProviderProperties` in `packages/shared/analytics/src/login-provider.ts`, spread at every call site | Unchanged |
| `Login Succeeded` (changed) | adds `account_age_read` (`ok` / `timeout` / `empty` / `error`): how the 5 s wait for the account's creation time went | `packages/mobile/src/lib/login-analytics.ts` | Unchanged |
| `Login Account Age Resolved` | the login's own props (`auth_method`, `provider`, `flow`, `screen`, `is_registration`), `is_new_account`, `account_age_hours`, `resolved_after_ms` | `packages/mobile/src/lib/login-analytics.ts`, after a `Login Succeeded` that went out with `is_new_account` null, when the creation time arrives within two minutes | At most one per sign-in; never when `Login Succeeded` already carried the age |
| `Tick Logged` / `Set Active Climb` / `Climb Created` (changed) | adds `boardType`: one of the nine board types or null, the climb's own board (`boardTypeProperty` in `@boardsesh/analytics`). On `Set Active Climb` it falls back to the active board when the climb carries none | `use-quick-tick-form.ts`, `queue-provider.tsx`, `use-create-climb-screen.ts` | Unchanged |
| `Set Active Climb` (changed) | adds `trigger`: `climb_saved` when the create screen queued a climb it had just saved, null when a climber chose the climb | `packages/mobile/src/providers/queue-provider.tsx` | Unchanged |
| `Set Active Climb` (changed, 2026-10-28) | also fires on Next and Previous: `trigger` `next` / `previous` / `rest_timer` (the rest timer's own Next), plus `navSource` (`up_next` / `list` / `peek` / `queue`), `listIndex` (place on the track, null off it), `fromQueueItemUuid`, `toQueueItemUuid`. `rewrite` / `placement` / `nowSlotMode` as on a pick | `nextClimb` / `previousClimb` in `packages/mobile/src/providers/queue-provider.tsx` | About one more per Next or Previous, roughly 15 per active session |
| `Onboarding Gate Evaluated` (changed) | adds the skip reason `replayed_board_link`: this sign-in opened a board or climb link tapped while signed out, so the first-board picker is not pushed over it | `OnboardingGate.tsx` via `onboarding-gate-analytics.ts` | One per sign-in that opened a stashed link; not measured yet |

- **Sign-ups** are people with `is_new_account = true` on `Login Succeeded` or
  `Login Account Age Resolved`. Both are backdated to the moment sign-in succeeded.
- **`trigger` has two meanings by event.** On `Set Active Climb` it is `climb_saved`, `put_on_wall`, null (a pick), or `next` / `previous` / `rest_timer` (a step). On
  `Onboarding Gate Evaluated` it is `cold_start` / `remount` / `account_switch`. Never pool them.
- A spray wall's `layoutId` is created with the wall, so `boardType = 'spray'` is the only way to
  tell a spray session from a Kilter one. Leave `trigger = 'climb_saved'` rows out of any "lit a
  climb" step: saving a climb puts it on the queue.
- `replayed_board_link` sits beside `launched_by_url` and `deep_link_segment` as an "arrived by
  link" skip. Add it to any breakdown that groups those two.

### Connect-step test (#5654, PR 7)

An A/B test on the largest drop-off: 18.6% of newcomers open a climb and never tap the unlabelled
bulb. The treatment puts a "Light climbs on {{board}}" card at the top of Climbs (Connect · This
wall has no lights · X "Not now", on at most two launches) and turns the play view's bulb into a
labelled "Light it on the board" pill (share and queue move into ⋯) for at most three calendar
days. Control keeps the bare bulb. Both arms get a one-time "Connected to {{board}}" confirmation
after the phone's first successful connect. Kill switch: `first-connect-cta-kill`.

**#7000 changes both arms mid-test.** From the #7000 OTA the player has no bulb in either arm:
its second row is a labelled "Connect board" wall button for everyone, and the treatment's pill
is gone. After #7000 the arms are:

- **treatment**: the Climbs card, plus the player's Connect board;
- **control**: the player's Connect board alone.

So the player half of the test no longer differs between arms, and the control arm got a labelled
connect control it never had. Read exposures from before and after the #7000 OTA as two separate
comparisons, never pooled: split by exposure date (the OTA's publish day per platform) or by
`ota_is_embedded` together with the bundle the launch ran.

**Assignment** is local and needs no flag: `murmurHash3_32(concat(user_id, ':first-connect-cta-v1')) % 2`,
1 = treatment (`packages/mobile/src/lib/onboarding/connect-step-arm.ts`). **Eligible**: the
native app (the Expo browser build never enrols) on a production build (not a dev build, an EAS
preview or a `pr-*` OTA preview) whose installed binary is 2.7.0 or later
(`CONNECT_STEP_MIN_NATIVE_VERSION`; the code reaches 2.5 and 2.6 by OTA and stays inert there),
signed in, account at most 7 days old (the first-board picker's line), kill switch off, and a
phone that has never connected to a board (a board remembered for one-tap reconnect counts as
connected, so returning climbers are never enrolled). Enrolment is stored per account on the
phone, so the exposure fires once per account per phone.

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `First Run Exposed` | `arm_connect_step` (`treatment` / `control`), `arm_forced` (QA override; leave these out), `assignment_salt`, `user_id`, `account_age_hours`, `ota_is_embedded`, `native_version` (the installed binary), `ui_variant` (`liquidGlass` / `material` / null), `had_board` | `packages/mobile/src/lib/onboarding/connect-step-enrolment.ts`, called by `OnboardingGate` at its post-login decision, before either arm differs | Once per account per phone, both arms |
| `First Run Card Action` | `action` (`connect` / `no_lights` / `dismiss` / `retry`) | `FirstConnectCard.tsx` (treatment only) | One per tap |
| `Board Lights Declined` | `surface` (`climbs_card` / `device_picker`) | `FirstConnectCard.tsx`; `device-picker-no-lights.ts`, from the tap on the device picker's own "This wall has no lights" (never inferred from a virtual hold, which also moves when a climber switches boards) | Once per phone that has never connected, enrolled accounts only (both arms) |

New super property:

| Property | Values | Registered from | Why |
| --- | --- | --- | --- |
| `arm_connect_step` | `treatment` \| `control`, or absent | `analytics-connect-step-arm.ts`: at exposure, and on each launch by `FirstConnectHost` for the signed-in account (cleared for anyone not enrolled); re-registered in `reset()` | Splits every funnel by arm without joining to `First Run Exposed` |

Reading it:

- **Primary**: `Climb Sent to Board Success` within 7 days of `First Run Exposed`, by
  `arm_connect_step`, analysed per `user_id` (about 8% of newcomers are split across two persons),
  with `arm_forced = true` removed. Only 2.7.0+ binaries enrol, but TestFlight testers on 2.7.0
  can enrol before release day, so also keep exposures on or after the release day (iOS) or the
  100% rollout day (Android). `ota_is_embedded` still splits a first launch on the binary's own JS
  from a later OTA launch.
- **Leading**: `Board Connect Tapped` with `surface` `first_connect_card` (the card's Connect and
  Try again) and, before #7000, `first_connect_pill` (the play-view pill), next to the player's
  own `play_drawer` (the bare bulb before #7000, Connect board after), plus `First Run Card
  Action` with `action = 'connect'`. The card and every connect control run one connect
  (`useLightbulbControl().connect`), so each tap is logged once. Compare `play_drawer` taps
  before and after #7000 separately: the control behind it changed.
- **"a"**: `Board Lights Declined` ÷ `First Run Exposed` bounds how many newcomers had no LED board
  to connect to. Over 40% of card views in week 2 means the Bluetooth-first work should wait.
  "No lights" is recorded per phone, not per board: one `noLightsAt` in the phone's
  connect-step state, never the board's `hasLeds`. A climber who marks a dark board A as having no
  lights never sees the card or the pill for a lit board B on the same phone, so read a decline
  as "this phone left the treatment", not "this board is dark".
- **SRM**: exposures per arm should sit near 50/50 every week.

### No-board states and the iOS 26 tab tip (#5654, PR 5)

Climbs' no-board empty state ("Pick your board" / **Find my board**) now opens the picker as its
own entry, `source=no_board`. A climber with no boards at all gets the same "Where do you climb?"
block the launch gate opens; one whose active board was only cleared gets their list. That entry is
an ordinary pick: no `Onboarding Board Activated`, no reveal banner.

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `First Board Path Chosen` (changed) | adds `entry` (`launch_gate` = opened by the gate / `no_board` = Climbs' Find my board); `path` gains `spray_wall` ("Add my spray wall", `no_board` entry) | `use-first-board-picker-tracking.ts` | Unchanged per showing |
| `First Board Picker Skipped` (changed) | adds `entry`; `close_button` now also covers the plain Close X on the `no_board` entry | `use-first-board-picker-tracking.ts` | Adds the Climbs showings |
| `Board Picker Opened` / `Board Picker Selection Completed` (changed) | `source` gains `no_board`, a gym-map pick made from that picker included | `use-board-picker-analytics.ts` (the picker and `/gyms`) | Unchanged (those rows used to read `board_picker`) |
| `Board Builder Abandoned` | `boardType`, `hadLayout`, `hadSize` (what was selected at the end), `source` (`popular_seed` / `scratch`, as on `Board Created`), `preset` (opened from "My own board", which preselects the board type's most used setup when the popular list carries that type), `openedFrom` (`onboarding` / `no_board` / `board_picker`), `submitAttempted`, `secondsOpen` | `app/boards/create.tsx`, when the builder unmounts without a board created, reused or followed | At most one per builder visit |
| `Board Created` (changed) | adds `preset` (as on `Board Builder Abandoned`) and `presetKept` (the saved layout, size and sets are exactly the preselection: no chip below the board type changed) | `app/boards/create.tsx` | Unchanged |
| `Board Create Reused Existing` (changed) | adds `preset`, `presetKept` (as on `Board Created`) | `app/boards/create.tsx` | Unchanged |
| `Climbs Tab Tip Shown` (retired, #6827) | `fromTab` | Was `ClimbsTabReturnTip.tsx` | None since #6827: Climbs became a labelled tab, so the tip and its event were removed |

- **Read the launch gate's skip rate on `entry = 'launch_gate'` only.** Rows without `entry` came
  from builds that had PR 3 but not PR 5, where every showing was the gate's.
- **Builder funnel**: mobile builder visits ≈ `Board Created` (`source` `popular_seed` / `scratch`) +
  `Board Create Reused Existing` + `Board Builder Abandoned`. The one path with no event of its own is
  "use that wall" on the serial-reuse prompt, which follows an existing board. Split `Board Builder Abandoned` on `preset` before reading
  `hadLayout` / `hadSize`: a preset visit usually starts with both true. `submitAttempted = true` means the
  climber tapped Save and a server refusal or a duplicate prompt came first.
- **Did the preset help?** Completion = (`Board Created` + `Board Create Reused Existing`) ÷ that plus
  `Board Builder Abandoned`, split on `preset`. Within `preset = true`, the `presetKept` share of
  `Board Created` is the wrong-board watch: those boards were saved with a setup nobody changed.
  Split on `boardType` too. Only setups on the popular list are preselected, so a MoonBoard (absent
  from that list today) opens with nothing chosen and never reads `presetKept = true`.
- **iOS 26 tab decision**: made in #6827. Climbs is an ordinary labelled tab on iOS 26 and 27,
  like Apple Music's Search tab, so the tip went away with its reason. Rows before that build still
  carry `Climbs Tab Tip Shown` as the exposure count.

## Appendix D — 2026-10-04 launch update gate telemetry (#6006)

A store binary's first launch runs the JS embedded at build time, and the reload that used to move it
forward landed mid-sign-in for 26% of 2.5.0 newcomers. The launch update gate now holds launch
readiness while the update downloads. Native app only. The name lives in
`packages/mobile/src/lib/ota-telemetry.ts` (`OTA_LAUNCH_UPDATE_EVENT`), beside `OTA Update Status`.

### New event (1)

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `OTA Launch Update` | `outcome` (`updated` / `timed_out` / `failed` / `offline` / `nothing_newer` / `skipped_failed_update`), `phase_at_release` (`check` / `download` / `none`), `duration_ms`, `trigger` (`fresh_install` / `binary_update` / `cold_start`), `cap_ms` (the profile's full cap, 15000 for a fresh install and 5000 otherwise; bundles from before #6613 send 10000; the 4000 check cap is not reported), `ota_runtime_version`, `ota_is_embedded` | `packages/mobile/src/lib/launch-update-gate-store.ts`, once per gated launch, before any reload | Roughly one per cold start. Dev builds, background launches, emergency launches and the runtime a reload produced send nothing |

### Reading it

- Success is two numbers on `Login Succeeded` for newcomers: the share with `ota_is_embedded = true`
  (48% on 2.5.0, aim under 15%) and the share where a reload landed between `Login Attempted` and
  `Login Succeeded` (26%, aim near 0). Neither is measured on a build with the gate yet.
- Compare `duration_ms` with `cap_ms`. Split `timed_out` on `phase_at_release`: `check` means the
  manifest request did not answer in 4 s (a dead upstream), `download` means the bundle was still
  coming down at the cap, so that cap may be too short. The caps are JS constants, so an OTA can
  change them.
- `updated` is sent before the reload; the flush waits up to 700 ms, so it can still be
  undercounted. Count the reload from the next `OTA Update Status` (`ota_is_embedded = false`) too.
- `trigger = fresh_install` is a first launch with no earlier marker; `binary_update` is a store
  update to a new fingerprint, on the 5 s cap since #6613 (15 s before). Split by `cap_ms` before
  comparing durations across that change. A `failed` event with `trigger = cold_start` and `phase_at_release = none` can also mean the marker
  could not be read. `skipped_failed_update` means a stored update that already failed to launch was
  not reloaded onto again.

## Appendix D — 2026-10-06 Liked climbs on Climbs (#6002)

Hearts became Climb later: one list, one bookmark. Climbs → Collection → Climb later (called Liked
before) filters the climb list to it on the active board. `LIKED_CLIMBS` in older rows is the same list.

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `Smart Playlist Opened` | `type` (`CLIMB_LATER`, `FIVE_STARS`, ...), `source` (`discover` / `home` / `climbs_menu` / `other`, and for Climb later also `climbs_shelf` / `climb_menu` / `player` / `video` / `intro`; `other` is a deep link or a caller with no source) | `app/(tabs)/discover/smart/[type].tsx` | Once per mount of a known type |

Reading it:

- **The Liked Climbs list, in app versions that had it**: people with `Smart Playlist Opened` where
  `type = 'LIKED_CLIMBS'`, per week. Its link opens Climb later now and reports `CLIMB_LATER`.
  The list called Liked Climbs since then is `FIVE_STARS`. Before this event, `$screen`
  `/discover/smart/[type]` covered every smart list at once.
- **Climbs saved with the old heart**: `Favorite Toggle` with `action = 'added'`. Only app versions
  with a heart send it. Since then a save is `Climb Later Toggled`, below.

### Climb later

A climb a climber saves to come back to. Mobile only, in
`packages/shared/analytics/src/climb-later-events.ts` and not in `SHARED_EVENTS`.

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `Climb Later Toggled` | `action` (`added` / `removed`), `source` (`player` / `climb_menu` / `video` / `session` / `logbook` / `feed` / `list` / `shelf` / `home`: the screen the button was on) | `src/lib/climb-later/climb-later-session.ts`, the one function every save button calls | Once per tap |
| `Climb Later Shelf Shown` | `climbs` (how many saved climbs fit the board, on the shelf or past it) | `src/hooks/climbs/use-climbs-climb-later.ts` | Once per showing, when half the shelf is on screen: at most once a day per account and phone |
| `Climb Later Shelf Tapped` | `target` (`climb` / `hide`), `position` (the card's 0-based place; null for `hide`) | `src/components/climbs/ClimbsClimbLaterShelf.tsx` (`climb`), `use-climbs-climb-later.ts` (`hide`) | Once per tap |
| `Climb Later Intro Shown` | `favorites` (`counted` / `unknown` / `none`: what the sheet could say of the climber's list; `unknown` when it had not loaded or this launch had not pulled the favorites yet), `climbs` (the number on the sheet; null unless `counted`) | `src/components/climb-later/ClimbLaterIntroPrompt.tsx` | Once per account and phone, to accounts made before favorites became Climb later |
| `Climb Later Intro Resolved` | `choice` (`see_list` / `closed` / `replaced`: another sheet or a sign-out took it down) | Same | Once per Shown. None when the app was closed with the sheet up |

- Sent when the button flips, not when the server has the save. An offline tap counts, and so does a
  write that fails later.
- A send that takes a climb off the list sends nothing. Never read adds minus removals as the length of a list.
- Coming back to the shelf within half an hour is the same showing and sends nothing. Its See all tile sends
  `Smart Playlist Opened` with `source = 'climbs_shelf'`. Undo after hiding sends nothing, so `hide` counts
  taps on the ✕, not climbers who keep it hidden.
- **People who come back to the list**: `Smart Playlist Opened` where `type = 'CLIMB_LATER'`, by
  `source`. Undo on the list sends `added` with `source = 'list'`: leave `list` out when counting saves.
- Clear list sends nothing.
- No climb, board or climber is named. `Climb Later Toggled` with `action = 'added'`, by `source`, says
  which screens earn saves.

## No-board climbs preview

Signed-in climbers with no boards can preview up to 30 climbs on a popular setup.
The most sent climb lights up on the board. Tapping the board, a row or **Find my board**
opens the picker. A name search replaces the board with matching rows. Devices without
tab-bar search show a field above the list. The preview never binds a board.

| Event | Properties | Emit site | Volume |
| --- | --- | --- | --- |
| `Climbs No Board State Viewed` | `variant` (`placard` / `preview`), `owned_board_count` (null when the board list could not be read), `account_age_hours` (null when the profile could not), `preview_board_type` (the board type listed first; null on a placard), `fallback_reason` (null on a preview; `kill_switch` / `signed_out` / `offline` / `boards_unknown` / `has_boards` / `no_config` / `search_error` / `no_climbs`) | `NoBoardState.tsx` | Once per variant per mount of Climbs' no-board state, while Climbs is focused |
| `No Board Preview Climb Tapped` | `board_type`, `row_index` (0-based place among the climbs shown: `0` is the lit board at the top, rows run `1` to `29` under it; a name search has no board, so its rows start at `0`) | `NoBoardState.tsx` | Per tap on the board or a row |
| `Board Picker Opened` (changed) | adds `trigger` (`cta` = Find my board, `preview_hero` = the lit board at the top of the preview, `preview_row` = a row under it; null outside `source = no_board`) | `use-board-picker-analytics.ts` | Unchanged |

- Count exposures only while Climbs is focused. The launch picker can cover the screen before
  the climber sees it. A preview counts once the first page has climbs.
- Each variant reports at most once per mount. A failed first search can show the placard
  before a reconnect restores the preview. The live kill switch or a newly added board
  can also replace a preview with the placard.
- Once climbs have loaded, a failed chip selection shows **Try again** within the preview.
- To measure binds, filter for `owned_board_count = 0` and group by `variant`. Count people
  with `Board Picker Selection Completed`, `Onboarding Board Activated`, `Board Created` or
  `Board Create Reused Existing` within seven days. Use a window with the kill switch on
  for a measured baseline.
- Check how often a picker opening with `trigger = preview_row` or `preview_hero` ends without
  a pick. Climbers may have expected to see the climb.

## Board account linking

Mobile Connected apps emits `Board Account Link Started` on credential submission,
then `Board Account Linked` or `Board Account Link Failed` when that request settles.
All three carry `boardType` and `source` (`integrations` for this screen). Failed
adds the existing `BoardAccountError` code, with `request_failed` for an untyped
network or parse error. Opening or dismissing an unsubmitted form emits no event.
Usernames, passwords and other credentials are never event properties.

These events are separate from external `Integration*` events and do not change
`integrations_connected_count`. Later linking surfaces can report `onboarding`,
`progress_empty` or `logbook_empty`; this change does not configure production
PostHog dashboards or person properties.

## Logbook search and filters (mobile, #6363)

Three events from `packages/mobile/src/components/you/use-logbook-filters.ts` and one from
`packages/mobile/src/components/you/LogbookScreen.tsx`, all built by
`packages/shared/analytics/src/logbook-events.ts`. None carries the typed text, a grade, a date, a
setter name or a user id. The two note events come from the play drawer
(`components/play-drawer/logbook/`) and never carry the note, its length or the climb. The thread event
(`components/play-drawer/climbers/`) never says whose log it is.

| Event | Properties | When |
| --- | --- | --- |
| `Logbook Opened` | `source` (`profile_card` / `profile_bar` / `deep_link` / `other`), `own` | Once per mount of the Logbook screen (#8682), whatever filters it opened on. `profile_card`: See all on the Profile's Logbook card or a Month by month row; `profile_bar`: the Profile's Logbook bar button; `deep_link`: an old `?tab=logbook` or `/profile/logbook` link; `other` when the route names no valid source. The Logbook screen is the only sender, so a visit counts once |
| `Logbook Searched` | `length`, `own` | 300 ms after the last keystroke in the filter sheet's Climb name field (the Logbook screen: its header search bar), when the term isn't empty |
| `Logbook Filter Changed` | `fields` (sorted, comma-joined field names; `reset` from the sheet's Reset, `all` from the empty state's Clear filters), `surface` (`capsule` / `rail` / `sheet` / `token` / `setter_picker` / `empty_state`), `own` | Every committed filter change |
| `Logbook Sort Changed` | `preset` (`recent` / `hardest` / `easiest` / `custom`), `sortKey`, `direction`, `surface` (`capsule` / `sheet` / `token`), `own` | Every committed sort change |
| `Logbook Note Prompt Seen` | `surface` (`player_card` / `side_panel` / `full_logbook`), `result` (`flash` / `send` / `attempt`), `minutesSinceLog` | The player's Logbook card, or its full logbook sheet, showed the question under a newest log with no note: at least half the field on screen, or tapped. At most once per climb open, card and sheet together |
| `Logbook Note Saved` | `surface` (where the composer was opened), `result`, `minutesSinceLog` (values as above), `edited` (the log already had a note) | The note composer saved a note, or queued it offline. Clearing a note sends nothing |
| `Climb Log Thread Opened` | `surface` (`card`: the player's Climbers card / `everyone`: its full list / `own_log`: the likes and replies on the climber's own newest log), `hasNote` | A log's likes and replies were opened from the player. Once per tap. Read it with `Logbook Note Saved` to see whether being answered leads to more notes. Likes and replies themselves have no event: count them in the database |

`own` (#8682) is `true` when the viewer owns the logbook (the Profile tab, or their own public
profile page) and `false` on another climber's, matching `own` on the Profile events. Events from
builds before it carry no `own`.

`surface` is new with the capsule row; events from older builds have only `fields` (Filter Changed)
or only `preset` (Sort Changed). The sheet applies live, so each tap in it is its own event; there is no
Apply to batch them.

## Profile sub-tabs and charts (mobile)

Two events shipped ahead of the Profile redesign, so there is a "before" to compare against.
Types live in `packages/shared/analytics/src/profile-events.ts`. Neither carries user content.

| Event | Properties | When |
| --- | --- | --- |
| `Profile Tab Switched` | `tab` (`progress` / `sessions` / `logbook` / `climbs` / `social`; `climbs` is labelled "Created"), `own` (their own profile, not another climber's) | The climber changes sub-tab. Not on mount, not when the current tab is tapped again. A public profile has no `social` tab |
| `Profile Chart Interacted` | `chart` (`calendar` / `weekly_activity` / `grade_distribution` / `flash_redpoint` / `v_points`), `action` (`tap` / `zoom`), `own` | First tap (bar tooltip or calendar day) and first pinch-zoom on a Progress chart, once per chart per action per mount. Under 12 sends Progress draws grades as a dot strip with nothing to tap, so `grade_distribution` comes only from the full chart. The session detail charts carry no chart id and track nothing |

## Climbs Filters sheet (mobile, 2026-10-26)

The Climbs list lost its search field: the climb-name search is the first row of the Filters
sheet, as in the Logbook, and a second tap on the Climbs tab (the rightmost tab) opens that sheet.
Two events from `packages/mobile/app/(tabs)/climbs/index.tsx`. Neither carries the typed name.

| Event | Properties | When |
| --- | --- | --- |
| `Climb Filters Opened` | `source` (`tab_reselect` = second tap on the Climbs tab / `filters_chip` = the Filters chip or Material filter button / `empty_recovery` = "Open filters" on an empty search), `activeFilterCount`, `hasName` | The sheet actually opened; a tap while it is open fires nothing |
| `Climb Filters Closed` | `source` (as opened), `activeFilterCount`, `hasName` (as left on close) | The sheet closed: close button, swipe, or a navigation that dismissed it. Not when the app cancels it (switching board or account) |

`activeFilterCount` leaves the name out, like `Climb Search Performed`; `hasName` covers it. Expect
the `hasQuery` share of `Climb Search Performed` to move from this build on: name search now starts
inside Filters instead of a field on the page.

## One-scroll Profile (mobile, #8682)

Six events from the one-scroll Profile, built in `packages/shared/analytics/src/profile-summary-events.ts`
and sent through `packages/mobile/src/lib/profile-summary/profile-summary-analytics.ts`. They fire only
while the `profile-summary` flag is on. None carries a climb, a name, a month, a year or a board type.

| Event | Properties | When |
| --- | --- | --- |
| `Profile Scope Changed` | `period` (`month` / `year` / `allTime`), `board_filter` (a board type is picked), `own` | A row in the hero's scope pop-up that changes what is asked for. Picking the row already asked for fires nothing |
| `Import Hint` | `action` (`shown` / `opened` / `dismissed`) | The Profile's copy of Progress's "Sent on {Brand} before Boardsesh?" card (needs `logbook-import-onboarding`): `shown` once per Profile mount while it is up; `opened` on a tap on the card, which opens Bring your logbook; `dismissed` on its ✕, which also hides it on Progress. The Progress copy sends `Logbook Import Card Action` (card `progress`) instead; see [Logbook import funnel](#logbook-import-funnel-mobile) |
| `Profile Sections Edited` | `hidden_count` (sections hidden after the edit), `reordered` | Once when Edit sections closes, only if the layout differs from when it opened |
| `Profile Section Tapped` | `section` (`topSends` / `sessions` / `social` / `grades` / `climbingDays` / `months` / `benchmarks`), `own` | A top send, a session row, the followers or the following count (or "Find your crew"), or See all on Sessions (your own and anyone else's), Top sends, Grades, Climbing days, Month by month or Benchmarks (the last five open a detail screen; Benchmarks reads "Verified" on Kilter). The "climbs created" link on someone else's profile sends nothing |
| `Recap Played` | `period` (`month` / `year`), `kind` (`full` / `soFar`; a year is always `full`; see below for what `soFar` means), `pages_viewed` (distinct pages shown), `completed` (the closing page was reached), `source` (`push`, only when the year recap push opened it; absent otherwise) | Once when a recap story closes: close button, swipe down or Android back. Own profile only |
| `Recap Shared` | `period` (`month` / `year`), `kind` (`full` / `soFar`), `outcome` (`opened` / `shared` / `dismissed` / `failed`) | Once per tap on Share in the recap. The native image share sheet cannot say whether anything was sent, so the app sends `opened` when it came up; the browser app's Web Share sends `shared` or `dismissed`. `failed`: the link, the download or the sheet failed |

Reading them: `Import Hint` `opened` over `shown` is the hint's click-through. The Logbook card, the
Month by month rows and the Logbook bar button have no `Profile Section Tapped`: the Logbook screen
counts those visits as `Logbook Opened` (see Logbook above; `source` says which way in). Builds
before the cut-over sent it from the card itself, as `profile_card`, own profile only. `Recap Shared` over `Recap Played`,
split by `kind`, is the share rate. A month's `kind` is `full` from 10 sends and `soFar` under that: a short month (1 to
9 sends), its own sends without the week-by-week page, shareable like a full one. Until the backend from #8784 deployed,
`soFar` was an all-time story with no Share, and a month with no send offered it too; since then a month with no send
has no recap, so month `Recap Played` counts drop from that date. Every bundle's `soFar` story now holds the month's own
sends, but bundles from before #8784 still word it "so far" and offer no Share, so `Recap Shared` with `soFar` comes only
from newer bundles.
Break both down by `period` to read the month and year stories apart. Events sent before the year
story shipped have no `period`; they are all months. Bundles with the benchmarks page add one page
to a story with a benchmark first sent in its period, so `pages_viewed` can reach 7 for a month and
8 for a year; the props are unchanged. Bundles with the year's top-board page (second, after the
title) show it in place of the boards page, and also for a year on one board, so a one-board year
gains a page; the year's most stays 8. Against a backend from before the top board, those bundles
keep the boards page and the old count.

Home's copy of the year card (December and January, a year with 10 sends or more) adds no event
name. It sends the existing `Home Section Tapped` with `section: 'yearRecap'` and `target: 'play'`
(the story opens) or `target: 'close'` (its ✕, which also closes the Profile's card for that year).
`Recap Played` has no `source`: a `period = year` play right after a `yearRecap` / `play` tap is a
story opened from Home. The Profile's year card sends no tap event of its own.

## Logbook import funnel (mobile)

Five events from "Bring your logbook", typed in `packages/shared/analytics/src/logbook-import-events.ts`
(`LOGBOOK_IMPORT_EVENTS`) and sent through `packages/mobile/src/lib/logbook-import/logbook-import-analytics.ts`.
They go through the app's consent-gated `track` (a card's `shown` uses the same gate's `capture`, which says
whether it took the event) and fire only while the `logbook-import-onboarding` flag is on. A file import's ending
and a MoonBoard copy request are checked again when they finish: nothing is sent after a sign-out, an account
switch or the flag going off. None carries a name, an account id, a climb or a tick count; `boardType` is the closed list from
`boardTypeProperty`. The server rows stay the primary measure: see
`docs/product/logbook-import-onboarding.md`, "Analytics".

| Event | Properties | When |
| --- | --- | --- |
| `Logbook Import Opened` | `entry` (`offer` / `progress_card` / `profile_card` / `connected_apps` / `link_prompt` / `other`), `boardType` (the board the list opened on, or null) | Once per visit to the import list. A link with no or an unknown `entry` reads `other` |
| `Logbook Import Card Action` | `card` (`progress` / `home`), `action` (`shown` / `tapped` / `hidden`), `boardType`, `state` (`copying` / `done` on the Home card, null on Progress) | `shown` once per card, state and board per signed-in account and app launch, when the card draws, marked sent only once capture took it; `tapped` on each tap; `hidden` is the Progress card's ✕. The Profile's copy of the card sends `Import Hint`; hiding the Home card sends `Setting Changed` (page `homeScreen`, key `logbookImport`) |
| `Logbook Replay Closed` | `boardType`, `source` (`home_card` / `push` / `import_list` / `other`), `pageCount`, `pagesSeen`, `finished` | Once when the arrival replay closes: Done, the close button, a swipe down or Android Back. `pageCount` 0 means it closed before it loaded; `finished` is Done on the last page |
| `Logbook File Import` | `boardType`, `outcome` (`started` / `succeeded` / `failed`), `stage` (`file` / `import` on `failed`, else null), `partial` (on `succeeded`, else null) | `started` on Import; each start ends in one `succeeded` or `failed` (stage `import`) unless the app closes mid-import. A file refused before Import is `failed` with stage `file` and has no `started` |
| `Logbook Import Requested` | `boardType` (`moonboard` today) | Once when a MoonBoard sign-in from the import list linked the account and the server took the copy request. MoonBoard's sign-in sends no `Board Account Linked`, so this is its copy step |

Signing in to an Aurora board or Kilter from the import list sends `Board Account Link Started` /
`Board Account Linked` / `Board Account Link Failed` with `source: 'import_logbook'`, so the funnel has no
sign-in event of its own; MoonBoard's copy step is `Logbook Import Requested`.

## Gym arrival (mobile)

Seven events, typed in `packages/shared/analytics/src/gym-arrival-events.ts` (`GYM_ARRIVAL_EVENTS` and a builder each) and
sent from `packages/mobile/src/lib/gym-arrival/`, `src/components/gym-arrival/` and the board sheet through the app's
consent-gated `track`. None carries a serial, Bluetooth id, position, gym or board. `evidence` has the same values in all
of them, and `surface` is `home_card`, `climbs_card` or `sheet`.

| Event | Properties | When |
| --- | --- | --- |
| `Gym Arrival Found` | `evidence` (`serial` / `known_box` / `box_and_gps` / `wifi` / `gps`), `outcome` (`card` / `switch` / `ask`) | Once per visit and finding when the app opens at a board that isn't the climber's active one. `outcome` is what ignoring the card leads to. Nothing supplies `wifi` yet |
| `Gym Arrival Card Shown` | `evidence`, `outcome`, `surface` (never `sheet`) | The card stood for half a second with its screen in front. Once per app opening and surface |
| `Gym Arrival Switched` | `evidence`, `surface` | The climber took the board: Switch or a board on the card, or a pick among the boards that fit in the sheet |
| `Gym Arrival Dismissed` | `evidence`, `surface` | ✕ on the card, or the sheet closed without a pick |
| `Gym Arrival Auto Switched` | `evidence` | Nobody answered the card, and opening Climbs changed the board |
| `Gym Arrival Asked` | `evidence` | The same where several boards fit: the "Which board?" sheet opened |
| `Gym Arrival Undone` | `evidence`, `automatic` | Undo after a switch. `automatic` is false after Switch on the card. Automatic undos over `Gym Arrival Auto Switched` above 1 in 10 means automatic switching goes off |

## Gym picks (mobile, #8915)

One event from the "New here?" lists a gym's staff pick, typed in `packages/shared/analytics/src/gym-pick-events.ts`
(`GYM_PICK_EVENTS`, `gymPickOpened`) and sent from `packages/mobile/src/lib/gym-picks/use-open-gym-pick.ts` through the
app's consent-gated `track`. It carries no id: not the gym, the board, the list or the climber. The server's
`gym_featured_playlists` rows say what was picked; this says how picks get used.

| Event | Properties | When |
| --- | --- | --- |
| `Gym Pick Opened` | `surface` (`gym_page` / `climbs` / `home`), `bind` (`same` / `switched` / `bound`), `position` (0-based card place as drawn, capped at 49) | On each tap on a pick card. `bind` is what the tap did to the climber's board: already on it, switched from another board, or bound with none before. Sent on the tap; a bind that then fails shows the switch-failed toast |

On Home the same tap also sends `Home Section Tapped` with `section: 'gym'` and `target: 'pick'`, like every other part
of At your gym: `gym` (See gym), `today`, `comp`, `noticeReport` and `noticeRemove`. Never which gym or what a notice says.

Expected volume is small: a climber taps a pick a handful of times while new to a gym. Hiding the shelf and
bringing it back send no event.

## Home (mobile, #9611)

Typed in `packages/shared/analytics/src/home-events.ts` (`Home Section Tapped`, `Home Climb Tapped`) and
`home-board-pill-events.ts` (`Home Board Pill Tapped`), and sent through the app's consent-gated `track`. None carries an
id, a name or a climb.

The pill opens the board picker, so a switch from Home is `Board Picker Selection Completed`. A pick in the row of the
gym's boards on top of it has `pickSource: 'gym_walls'` and `section: 'gym_row'`.

| Event | Properties | When |
| --- | --- | --- |
| `Home Climb Tapped` | `board_name` (the board type), `has_session` | The Climb or Keep climbing tile, once the board is picked |
| `Home Board Pill Tapped` | `action` (`switch` / `find` / `retry`), `board_name` (the board type, null without a board) | The board in Home's bar: to change it, to find a first one, or to read the stored one again |
| `Home Section Tapped` | `section`, `target` (table below) | A tap inside one of Home's sections or its year recap notice |

| `section` | `target` |
| --- | --- |
| `rings` | `video` (with `surface: 'home_rings'` and the ring counts; see below) |
| `jumpBackIn` | `start`, `open`; the import card's `importCheck`, `importWorking`, `importDone`, `post`, `importRetry`, `importHide`; the quick tiles' `topProject`, `climbLater`, `atLevel`, `yourVideos` |
| `projectBeta` | `watch`, `climb` |
| `week` | `record` |
| `boardWeek` | `trendingClimb`, `newClimb`, `trendingAll`, `newAll` |
| `gym` | `gym`, `pick`, `today`, `comp`, `noticeReport`, `noticeRemove` |
| `projects` | `climb`, `all` |
| `climbLater` | `climb`, `all` |
| `newBenchmarks` | `climb`, `all`, `seen` |
| `playlists` | `RECOMMENDED_AT_LEVEL`, `RECOMMENDED_HIDDEN_GEMS`, `RECOMMENDED_FRESH`, `all` |
| `session` | `open` |
| `yearRecap` | `play`, `close` |

Other events Home takes part in: `Start Session Prompt Tapped` (`surface` and `variant` `home_board_card`), `Video Import
Started` with `surface: 'home'` (a new import started from the import card), `Beta Video Opened` with `source`
`home_project_beta`, `home_fresh_beta`, `crew_ring` or `feed_card` (a still on a session card), `Smart Playlist Opened`
with `source: 'home'`, and `Gym Pick Opened` with `surface: 'home'`.

## Crew rings on Home (mobile, #9611)

The crew rings replaced the live sessions rail on Home and add no event name. The comments in
`packages/shared/analytics/src/session-events.ts` and `home-events.ts` describe the events. None carries a name or an id.

| Event | Properties | When |
| --- | --- | --- |
| `Live Sessions Shelf Viewed` | `surface: 'home_rings'`, `count` (rings drawn), `live_count`, `new_count`, `seen_count`, `state` (`loaded` / `empty` / `following_nobody` / `offline` / `error`) | Once per visit to Home with the section on, once it is known how asking went. It also fires with nobody in the row, so visits are the denominator |
| `Live Session Card Tapped` | `surface: 'home_rings'` with the three counts; `reason`, `viewerIsMember`, `participantCount` | A tap on an amber ring. Until the board moved into Home's bar, "N climbing here now" on the board card sent it too, with `surface: 'home_board_card'` and `climbing_count`; the Session tile never joins |
| `Home Section Tapped` | `section: 'rings'`, `target: 'video'`, `surface: 'home_rings'` and the three counts | A tap on a ring that opens the player |

`Live Session Joined` keeps `source: 'home_rail'` for every join that starts on Home, so joins compare across the change.
The old rail sent `surface: 'home_rail'` and counted sessions; the rings count climbers. Don't add the two up.

## Support page clicks (www)

One www-only event from `/support`, built by `supportCtaClicked` in
`packages/shared/analytics/src/support-events.ts` and sent through
`packages/web/app/support/support-analytics.ts`. It goes through www's `track()`, so it is
consent-gated and sends nothing on a dev or preview host. It never carries a button label, a
link or an amount: labels come from runtime env and name amounts.

| Event | Properties | Emit sites | When |
| --- | --- | --- | --- |
| `Support CTA Clicked` | `cadence` (`monthly` / `once` / `sponsors`), `currency` (`aud` / `usd` / `none` for GitHub Sponsors), `src` (the page's sanitised `?src=`, `web-support` by default; `web-home-banner` from the December banner, `app-<surface>` from the app), `option` (1-based position in the monthly list, 1 for a single button), `placement` (`hero` / `options`) | `support-content.tsx`, `support-chooser.tsx` | Every click on a button that opens Stripe or GitHub Sponsors in a new tab |

Reading it:

- **Clicks by source**: `Support CTA Clicked` broken down by `src`. Match a gift to its source in
  Stripe by the Payment's `client_reference_id`, which carries the same value.
- **The homepage banner** (on `/` only, days 1 to 7 of each month UTC) has no event of its own. Its visits
  are `$pageview` on `/support` with `src=web-home-banner` in `$current_url`, and its clicks are
  `Support CTA Clicked` with that `src`.
- **The hero's "Go monthly"** scrolls to the options on the same page and fires nothing.
