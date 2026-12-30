# WebSocket Implementation for Party Sessions

This document describes the WebSocket implementation used for real-time party session synchronization in Boardsesh. Party mode allows multiple climbers to collaborate on a shared queue of climbs, with real-time synchronization across all connected clients.

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Technology Stack](#technology-stack)
3. [Connection Flow](#connection-flow)
4. [Board Presence Wall Feed](#board-presence-wall-feed)
5. [Backend URL Resolution](#backend-url-resolution)
6. [Session Management](#session-management)
7. [Queue State Synchronization](#queue-state-synchronization)
8. [Multi-Instance Support](#multi-instance-support)
9. [Failure States and Recovery](#failure-states-and-recovery)
10. [Client-Side Connection Supervisor](#client-side-connection-supervisor)
11. [Data Persistence Strategy](#data-persistence-strategy)
12. [iOS Live Activity Integration](#ios-live-activity-integration)
13. [Live Activity Push Notifications (APNs)](#live-activity-push-notifications-apns)
14. [Activity Push Token Lifecycle](#activity-push-token-lifecycle)
15. [Widget REST Endpoints](#widget-rest-endpoints)

---

> **Status (W-16, #4435): every web-client section below is historical.**
> Climbing moved to the Expo app, and with it the entire web party-session
> client — `components/persistent-session/`, `components/graphql-queue/`,
> `components/queue-control/`, `app/lib/live-activity/` and the root
> `PersistentSessionWrapper`. Sections that describe those modules ("Context
> Split Pattern", "Shared queue-actions factory", "QueueBridgeProvider", "Web
> Root Event Processor") are kept because they document behaviour the **mobile**
> client still implements against the same protocol; the `packages/web/...`
> paths they cite no longer resolve. The protocol, the backend resolvers and the
> mobile client are unchanged. On www the only surviving `graphql-ws` consumers
> are `components/kiosk/presence/kiosk-presence-hub.tsx`,
> `social/comment-section.tsx` and `hooks/use-notification-subscription.ts`.

---

## Architecture Overview

The party session system uses a GraphQL-over-WebSocket architecture with the following key components:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              Frontend (Next.js)                          │
├─────────────────────────────────────────────────────────────────────────┤
│  ┌─────────────────────┐    ┌─────────────────────────────────────────┐ │
│  │ PersistentSession   │◄───┤ GraphQL Client (graphql-ws)             │ │
│  │ Context (split)     │    │ - Connection management                  │ │
│  │ ├ ActionsContext     │    │ - Subscription handling                  │ │
│  │ └ StateContext       │    │ - Reconnection with exponential backoff  │ │
│  └─────────┬───────────┘    └─────────────────────────────────────────┘ │
│            │                                                             │
│  ┌─────────▼───────────┐                                                 │
│  │ QueueContext (split) │                                                │
│  │ ├ ActionsContext     │                                                │
│  │ │  (stable callbacks)│                                                │
│  │ └ DataContext        │                                                │
│  │   - Local state      │                                                │
│  │   - Optimistic update│                                                │
│  └──────────────────────┘                                                │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                                    │ WebSocket (graphql-ws protocol)
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                           Backend (Node.js)                              │
├─────────────────────────────────────────────────────────────────────────┤
│  ┌─────────────────────┐    ┌─────────────────────┐                     │
│  │ WebSocket Server    │    │ GraphQL Yoga        │                     │
│  │ (graphql-ws)        │◄───┤ - Schema            │                     │
│  │ - Auth validation   │    │ - Resolvers         │                     │
│  │ - Connection mgmt   │    └─────────────────────┘                     │
│  └─────────┬───────────┘                                                 │
│            │                                                             │
│  ┌─────────▼───────────┐    ┌─────────────────────┐                     │
│  │ RoomManager         │◄───┤ PubSub              │                     │
│  │ - Session state     │    │ - Local dispatch    │                     │
│  │ - Client tracking   │    │ - Redis pub/sub     │                     │
│  └─────────┬───────────┘    └─────────────────────┘                     │
│            │                                                             │
│  ┌─────────▼─────────────────────────────────────────────────────────┐  │
│  │ DistributedStateManager (multi-instance support)                   │  │
│  │ - Cross-instance connection tracking                               │  │
│  │ - Distributed leader election (Lua scripts)                        │  │
│  │ - Session membership across instances                              │  │
│  │ - Instance heartbeating & cleanup                                  │  │
│  └─────────┬─────────────────────────────────────────────────────────┘  │
│            │                                                             │
│  ┌─────────▼───────────┐    ┌─────────────────────┐                     │
│  │ RedisSessionStore   │    │ PostgreSQL          │                     │
│  │ - Hot cache (4h TTL)│    │ - Persistent storage│                     │
│  │ - User presence     │    │ - Session history   │                     │
│  │ - Distributed locks │    │ - Queue state       │                     │
│  └─────────────────────┘    └─────────────────────┘                     │
└─────────────────────────────────────────────────────────────────────────┘
```

### Shared GraphQL validation

HTTP Yoga and `graphql-ws` use the same rules from `packages/backend/src/graphql/query-validation.ts`: maximum depth 10 and GraphQL Armor cost 5000, with the existing Armor counting defaults. These rules inspect every operation in a document, including aliased fields and named or inline fragments, alongside GraphQL's standard schema and fragment-cycle validation. WebSocket requests use the validator hook, preserving connection admission, authentication, and context construction. Limit failures return operation errors without closing the socket. The rule about fields that have to merge runs last, on a document that is valid otherwise, so its errors never come together with others. It gets a shorter copy of that document (`merge-rule-document.ts`), in which a repeated selection stands once and an inline fragment that changes no type is opened. The same operations are valid as with graphql-js alone, while the list of conflicts can be different. An answer names at most 10 conflicts, each with its two fields. Any validation error names at most 10 places in the document and has a message of at most 1,000 characters (`validation-errors.ts`). The depth of an introspection is checked by `introspection-depth-rule.ts`, which gives the errors of graphql-js's own rule in a document without fragment cycles. What an introspection asks for is counted by `introspection-cost.ts` when nothing else is wrong. The count goes through the answer in the schema itself and adds up its fields and letters. The introspections of a document may ask for the whole schema and half as much again, so the limit grows with the schema. A type that a variable names (`__type(name: $name)`) counts as every type.

#### Request size and operation length

The numbers are in `packages/backend/src/graphql/request-limits.ts` and hold for both transports.

| Limit                    | Default           | HTTP                                                                   | Socket                                             |
| ------------------------ | ----------------- | ---------------------------------------------------------------------- | -------------------------------------------------- |
| Size of a request        | 16 MiB            | 413 with a GraphQL error, code `PAYLOAD_TOO_LARGE`                     | The socket closes with 1009                        |
| Tokens in an operation   | 1,000             | A GraphQL error, code `GRAPHQL_VALIDATION_FAILED`, like a depth failure | The same error for that operation; the socket stays |
| Characters in its text   | 20,000            | As above                                                               | As above                                           |
| Lines in its text        | 1,000             | As above                                                               | As above                                           |

- **Size** is counted in bytes: the body of an HTTP request (its `Content-Length`, or the bytes as they arrive when it has none), or one socket message with all its parts. Compressed request bodies are not supported. `GRAPHQL_MAX_REQUEST_MIB` raises it, up to 100, and needs a restart.
- **16 MiB** has to stay above the largest request an app sends. That is a session's queue: 500 climbs and the one on the wall, with every text field full. A full spray wall is next. Check both when a cap on either grows.
- **1009 is final for our clients.** The shared `graphql-ws` client does not reconnect after it and ends its operations with the close event. The Live Activity and the wall controllers send small messages only. A write refused with 413 leaves the phone's outbox like any other permanent refusal.
- **Operation text** covers the document only, not its variables. The largest one we ship has fewer than 300 tokens and 4,000 characters, on about 250 lines. `operations-schema-validation.test.ts` reads the operations of the apps (with the queries that fill the phone's offline copy), the website, the scheduler and the wall controllers, and fails when one passes half of a limit.
- A refusal is logged with its size when that is known, the limit and the client, never its content: the first of each kind, then one total for the rest of that minute. Every refused request counts, also when the same text comes again.

Credential sanitization still surrounds validation: board-share request errors are redacted over both transports, and Apple Ads attribution remains HTTP-only with its existing token-privacy plugin. WebSocket parse errors retain their separate sanitization before the protocol library can log them. Compatibility coverage includes shared operations, generated and raw web requests, mobile requests, native iOS and controller documents, and the retained legacy session operations.

### Context Split Pattern

> Removed from web in W-16 (#4435) — the mobile client keeps the split.

Both `PersistentSessionContext` and `QueueContext` are split into separate **Actions** and **Data** contexts to prevent unnecessary re-renders:

- **ActionsContext** — stable callback functions (`addToQueue`, `setCurrentClimb`, etc.). Uses a `latestRef` pattern so callbacks have empty `[]` dependency arrays and never change identity. Components that only call actions (e.g., list item "add to queue" buttons) subscribe here and avoid re-rendering when queue data changes.
- **DataContext** — frequently-changing state (`queue`, `currentClimb`, `playlistSuggestionSource`, `connectionState`, etc.). Only components that display this data subscribe here.
- **Combined Context** — merges both via `useMemo(() => ({ ...dataValue, ...actionsValue }))` for backward compatibility. Existing consumers using `useQueueContext()` or `usePersistentSession()` continue working unchanged.

Targeted hooks: `useQueueActions()`, `useQueueData()`, `usePersistentSessionActions()`, `usePersistentSessionState()`.

### Shared queue-actions factory

> Removed from web in W-16 (#4435); `queue-control/queue-actions-core.ts` no longer exists.

The queue-action surface itself (add/remove/set-current/navigate/mirror/replace/report-wall-disconnect) has a single implementation: `createQueueActionsCore(deps)` in `packages/web/app/components/queue-control/queue-actions-core.ts`. Both `GraphQLQueueProvider` (board routes) and the bridge's `usePersistentSessionQueueAdapter` (off-board) wire it with their own dependencies.

**`applyLocal` (single root reducer, W6).** Queue state (`queue`, `currentClimbQueueItem`, `playlistSuggestionSource`, `pendingCurrentClimbUpdates`) lives in exactly one place now: the root `persistent-session` provider's reducer (`persistent-session/hooks/use-event-processor.ts`), exposed as `dispatch` through `usePersistentSession()`/`usePersistentSessionActions()`. Both surfaces' `applyLocal` dispatch straight to it:

- `GraphQLQueueProvider` dispatches unconditionally, through a type-seam cast (`dispatchToRoot` — see the seam note in `QueueContext.tsx`).
- The bridge's `applyLocal` (`queue-bridge-context.tsx`) also dispatches to the root, for **both solo and party mode**. This is the one behavior change of this consolidation: **off-board party mutations are now optimistic.** Before W6, the bridge's `applyLocal` was a no-op while a party session was active — the UI waited for the server echo. Now it applies immediately, exactly like board-route mutations always have, and the real party mutation (`ps.addQueueItem`, `ps.setCurrentClimb`, ...) still follows. Correlation-id echo suppression (below) applies uniformly as a result — no bridge-specific handling needed.
- The bridge additionally layers two **solo-only** UX quirks on top of the shared dispatch (adding to an un-activated queue also activates the new item; removing the current item promotes the new head instead of clearing to null) — a second, immediate follow-up dispatch against the same reducer. These never applied in party mode, before or after W6: party's actual state has always reflected the server's echo, which has no such auto-activate/promote semantics, and extending the quirks to party would show a locally-fabricated "current climb" the party mutation never requested.

`discoverNext`/`discoverPrev` still differ in strategy: `GraphQLQueueProvider` walks `climbSearchResults` as a discovery fallback; the bridge delegates to the shared `findNextQueueItemWithSuggestions` (mobile parity). Every genuine per-surface behavioral difference is an explicit injected dep on `QueueActionsCoreDeps`, documented at the definition.

### QueueBridgeProvider — root-level QueueContext

> Removed from web in W-16 (#4435); `queue-control/queue-bridge-context.tsx` no longer exists.

`QueueBridgeProvider` (`packages/web/app/components/queue-control/queue-bridge-context.tsx`) is mounted once at the root inside `PersistentSessionWrapper` so a `QueueContext` value is always available, even off board routes (e.g. `/session/[sessionId]`, `/playlists/...`). It has two modes:

- **Injected mode** — when a board route mounts `GraphQLQueueProvider`, it injects its full context (with the GraphQL data fetcher and route-scoped search state) into the bridge. Consumers transparently see the board route's queue context. Since the queue itself is root-owned (W6), there's no queue data to copy back on injection/eject anymore — only board-context bookkeeping (`ps.setBoardContext(boardPath, boardDetails)`, on inject AND on eject) needs syncing.
- **Adapter mode** — off board routes, `usePersistentSessionQueueAdapter` reads `queue`/`currentClimbQueueItem`/`playlistSuggestionSource` straight from the root `persistent-session` provider, unconditionally (party or solo, no branching). Mutations still branch on `ps.activeSession` for where the _network_ call goes:
  - **Solo / no party**: the optimistic dispatch above is the only effect — no server round trip.
  - **Active party session**: mutations delegate to `ps.addQueueItem`, `ps.setCurrentClimb`, `ps.removeQueueItem`, `ps.setQueue`, `ps.mirrorCurrentClimb`, `ps.replaceQueueItem` — the same WebSocket-backed mutators `GraphQLQueueProvider` uses on board routes.
  - `setCurrentClimb` checks for an existing queue entry by `climb.uuid` first; if found it reuses that queue item via `ps.setCurrentClimb` without adding a duplicate.
  - When a playlist route activates a climb with a `playlistSuggestionSource`, the bridge dispatches `SET_PLAYLIST_SUGGESTION_SOURCE` so "next" can draw suggested climbs from the same playlist after the activated climb — reducer-owned now (see below), so `INITIAL_QUEUE_DATA`/`UPDATE_QUEUE` clear it for free on a full sync instead of needing a manual clear call at every full-queue-replacement path. In party mode this path uses `ps.setQueue` when it needs to insert the activated climb and remove stale future suggested items in one shared update.
  - Items created by the adapter populate `addedBy` / `addedByUser` from `usePartyProfile` so peers see consistent attribution regardless of which surface added the climb.

`playlistSuggestionSource` is client-side queue UI state, not a backend room field — but it's reducer-owned (root state) like the rest of the queue now, not a separate `useState` on the bridge. The backend still stores only queue items and the active queue item. The source is refreshed on the activating client from playlist data, and stale refreshes are dropped by matching playlist uuid, activated climb uuid, and board key before replacing the local source.

### Play-drawer swipe order (mobile)

When the current climb belongs to the active `playlistSuggestionSource`, swiping next/previous in the play drawer walks that list instead of the queue: the dedupe is symmetric, matching onto the adjacent queue item that already holds the same climb, so swiping back and then forward never inserts a duplicate. Swiping past either end of the list falls back to the queue's own neighbour item.

The source is dropped — swipes fall back to plain queue order — whenever a climb is opened from somewhere that means "walk the queue instead": the queue sheet, session history, or the board sheet all pass `{ playlistSuggestionSource: null }` to `setCurrentClimb` for exactly this reason. It's also dropped whenever the wall itself moves onto a climb outside the list — a peer's activation, a widget open, or joining a session already showing something else.

Climbs tapped from a list (search results, own climbs, a playlist) are queued with `suggested: true`, the same flag used for suggestion-driven adds. That's what lets the reducer's suggested-after-current prune (`pruneSuggestedQueueItemsAfterCurrent`, `packages/shared/queue/src/playlist-suggestions.ts`) clear out leftovers from an earlier list or board the next time a list activates a climb — without it, taps from two different lists (or the same list on two different boards) pile up in the queue instead of replacing each other. The prune never reaches the server, so the mobile provider runs it solo-only (`pruneSuggestedAfterCurrent: false` inside a session); a pruned party queue would only disagree with the room's and be pulled back by the ordered-hash watchdog. In a session the crew's queue stays as the server holds it and list-first swipes carry the fix on their own.

### Board-context bookkeeping (solo mode)

`persistent-session/hooks/use-queue-storage.ts` tracks which board the current (root-owned) solo queue belongs to: `soloBoardPath`, `soloBoardDetails`, `isSessionRestoreComplete` (the last of which flags whether mount-time session restore has been decided; `soloBoard*` were renamed from `localBoardPath`/`localBoardDetails` — `local*` implied a separate queue copy that no longer exists). `setBoardContext(boardPath, boardDetails)` replaces the old `setLocalQueueState`/`clearLocalQueue` pair and absorbs the board-config-change clear effect that used to live in the board route's (now-deleted) `use-queue-restoration.ts`: if the incoming `boardPath` differs from the previously-recorded `soloBoardPath`, it dispatches `CLEAR_QUEUE` before recording the new context — otherwise a solo queue built on board A would silently keep accepting adds meant for board B after navigating directly from A's route to B's. `QueueBridgeInjector` calls it on every injection (mount, and whenever the board route's own `boardDetails`/`angle` change) as well as on eject, so it's always current while a board route is mounted, not just at eject time.

**Solo queue persistence is unchanged** (root-owned, in-memory only): it survives SPA navigation because the root provider is mounted once and never unmounted across route changes, and does **not** survive a full page reload — the same behavior since IndexedDB persistence for the queue itself was deliberately removed (not part of this workstream; see the "Local queue management" comment in `persistent-session/types.ts`). Only `ActiveSessionInfo` (the party-session pointer) persists to IndexedDB via `user-preferences-db`.

### Cross-board ("spill") climbs and the BLE auto-sender

Party mode deliberately does **not** clear the queue on navigation (`setBoardContext` early-returns while a session is active), and the reducer applies peer `CurrentClimbChanged` broadcasts unconditionally — so a member connected to a different wall can legitimately receive a current climb their board can't light. Since issue #3193, both platforms' BLE auto-senders classify the current climb against the active board (`classifyClimbBoardCompatibility` in `@boardsesh/board-config`, boardType + layoutId only; missing metadata never blocks) and skip a known mismatch instead of dark-firing the wall. The invariant: **solo** advances the local queue to the next compatible item (or clears the wall); **party** only clears its own wall and never advances the shared current climb — the session state every peer sees is untouched, and members on the right wall keep climbing. On mobile each of these clears also reports `reportBoardClear` to board presence (#7047), so phones watching that board stop showing the previous climb as lit. A virtual hold (a wall taken with no Bluetooth) has no write to make and reports no clear, so its feed keeps the previous climb; see `docs/boards/board-connection-holder.md`. Climb identity rides the wire via `boardType`/`layoutId` on `ClimbInput` (`toClimbQueueItemInput` on web, `toClimbInput` on mobile).

### Queue climb field contract (why fields "flap")

A queue climb crosses several independently-maintained field lists: the write paths (`toClimbInput` on mobile, `toClimbQueueItemInput` on web), the backend's Zod `ClimbInputSchema`, and the read paths (`CLIMB_FIELDS` in `@boardsesh/graphql`, `SUBSCRIPTION_CLIMB_FIELDS` on mobile, plus mobile's `toClimbQueueItem` rebuild). When one drifts, the field does not simply go missing — it **flaps**: a peer whose read path omits it rebuilds the item without it, and that peer's next full-queue write (`setQueue` / `joinSession`) pushes the gap back to everyone, so the originator loses it on the following FullSync. A flapping field is worse than a consistently absent one.

Two non-obvious narrowing points bit us in #3927: `climbToQueueItem` hand-picked a narrower set than `toClimbInput` sent, and `setQueue` / `joinSession` persist the **parsed** Zod output (the single-item mutations keep the GraphQL-coerced input instead), so any field missing from `ClimbInputSchema` is silently stripped server-side on a full-queue sync.

The contract is enforced by `packages/backend/src/__tests__/queue-climb-field-contract.test.ts`, which reads every list from its live source and compares by set equality against the GraphQL `ClimbInput` type. `userAscents` / `userAttempts` are the only deliberate exception — they are per-user tick counts and must never be broadcast, at the cost of behaving exactly like the bug the test guards against.

### Hold-set metadata rollout (#5428)

Postgres `board_climbs.required_set_ids` derives from frame placements and already syncs to
SQLite. The server exposes it as nullable `requiredSetIds` on `Climb`, `SimilarClimb` and
`ClimbInput`, preserves it through queue validation and persistence, and hydrates it beside
`compatibleSizeIds` on search, detail, playlist, favorites and setter reads. Null or an absent
legacy field means unknown; an empty array means no hold sets are required. No migration or
backfill is part of this rollout.

Deploy this additive server contract to **every backend replica before releasing clients** that
select or emit the field. GraphQL validates selections even behind `@skip`, and an unknown input
key is rejected even when its value is null, so neither is safe against an older server. Phase A
keeps client documents and input mappers unchanged, using the queue contract test's existing
`SERVER_READY_NOT_YET_ON_CLIENTS` staging list. Phase B must remove that entry when it adds the
client read/write paths and compatibility behavior. Until Phase B ships, this server preparation
alone does not prevent partial climbs on a board missing a required set.

After Phase B ships, a server rollback must retain these additive fields and their input acceptance.
Removing them would reject the newer clients' operations; roll back behavior while keeping the
contract. Existing per-user queue field exclusions and climb visibility filters remain in force.

### Queue item field contract

The **item** wrapping that climb flaps for the same reason (#3995). `ClimbQueueItemInput` carries `addedBy`, `addedByUser`, `tickedBy` and `suggested` alongside `uuid`/`climb`, and each crosses its own write list (`toQueueItemInput` in `@boardsesh/queue-react`), the backend's Zod item schema, and each client's read selection (`QUEUE_ITEM_FIELDS` in `@boardsesh/graphql`, `SUBSCRIPTION_QUEUE_ITEM_FIELDS` on mobile, plus mobile's `toClimbQueueItem` rebuild). Item drift is louder than climb drift because attribution is rendered: the queue row's trailing avatar blinks in and out depending on who wrote last. Before #3995 mobile neither sent nor selected the four, so a phone in the session stripped attribution from climbs the crew had queued on web. The same contract test guards the item lists, by set equality against `ClimbQueueItemInput`.

The note above about the adapter populating `addedBy`/`addedByUser` from `usePartyProfile` describes **web**. Mobile stamps its own identity in `attributeNewItem` (`queue-provider.tsx`), which deliberately skips an item that already carries attribution and anything already sitting in this device's queue — a blanket wire-level fallback would let a phone claim authorship of a peer's item on its next full-queue write. Mobile uses the authenticated account UUID for `addedByUser.id`, because backend profile privacy checks resolve that field against `users.id`; the locally generated party-profile UUID is not an account identifier. Stamping waits for authentication, an account ID, and a non-blank display name. Queue rows exclude the viewer by the same account UUID and hold avatars while a signed-in account identity is unresolved.

## Technology Stack

| Component          | Technology                        | Purpose                                                       |
| ------------------ | --------------------------------- | ------------------------------------------------------------- |
| WebSocket Protocol | `graphql-ws`                      | GraphQL subscriptions over WebSocket                          |
| Backend Framework  | GraphQL Yoga                      | HTTP + WS GraphQL server                                      |
| Frontend Client    | `graphql-ws` client               | Connection management                                         |
| Pub/Sub            | Redis (subscriber connection)     | Multi-instance event distribution                             |
| Hot Cache          | Redis (publisher connection)      | Real-time session state (4h TTL)                              |
| Stream Consumer    | Redis (streamConsumer connection) | Dedicated connection for blocking `XREADGROUP` in EventBroker |
| Persistent Storage | PostgreSQL                        | Durable session & queue history                               |

### Shared client primitives

The web and mobile queue providers are thin wrappers around a small stack of shared packages. The lower two are pure TS (no React, DOM, or React Native); the third is the renderer-agnostic React layer both platforms delegate to:

- **`@boardsesh/queue`** — the state machine: `queueReducer`, `mapQueueEventToAction`, `createQueueSyncCoordinator` (correlation-ID tracking + echo suppression), playlist suggestion helpers.
- **`@boardsesh/queue-runtime`** — transport-wiring helpers (pure TS):
  - **`mapSubscriptionEnvelopeToAction`** — wire-envelope normaliser, called directly by the subscription hooks (web `persistent-session/hooks/use-event-processor.ts` — the ONLY web queue-event consumer now, W6; mobile `queue-provider.tsx`). Each platform's subscription returns its own `ClimbQueueItem` shape (web: full `@boardsesh/shared-schema` type; mobile: slim `SubscriptionQueueItem`) and aliases (`addedItem`/`item`, `currentItem`/`item`, `mirroredUuid`/`uuid`); this helper takes an optional per-platform item lifter and emits a single `EventMappingResult`.
  - **`createSetCurrentClimbCoalescer`** — serialize-and-supersede. At most one `SET_CURRENT_CLIMB` in flight at a time; a newer call while one is pending overwrites the queued args. A superseded args that carried `shouldAddToQueue:true` still fires its `ADD_QUEUE_ITEM` (so the queue mutation reaches the server even when the setCurrent gets dropped). Prevents rapid swipes from stacking requests. Generic over the item type; consumed by `@boardsesh/queue-react` (below), not by the platform hooks directly.
  - **`createJoinSessionTracker`** — `(sessionId, epoch)`-keyed `JOIN_SESSION` promise cache. Callers bump the epoch from the socket's `closed` handler so a mutation racing between `closed` and `connected` doesn't await a stale-resolved promise from the dead connection and fire over the new socket before its own `JOIN_SESSION` lands. Mobile uses the tracker directly in `queue-provider.tsx`; web uses it via `session-connection.ts`'s `createSessionConnectionController` (below), which bumps the epoch at the top of its reconnect handler (web has no direct socket `closed` event to hook — see that module's "join-epoch mapping" doc comment).
  - **`createSessionConnectionController`** (`session-connection.ts`) — pure-TS connect → join → subscribe → reconnect (delta-replay vs. full-sync, picked by `createQueueSyncGate`) → subscription-error recovery with backoff → retry exhaustion state machine. Extracted from web's `use-session-lifecycle.ts` (Workstream W4), which used to own this whole orchestration inline across ~900 lines and a pile of `MutableRefObject`s that existed only to guard stale-async continuations. Ownership split: the controller owns client lifecycle, joining, delta-replay/full-sync selection, and subscription/retry bookkeeping; the hook (via `session-connection-ports.ts`) owns React state, session-event application (`applySessionEvent`/roster), IndexedDB persistence, and resetting the shared sync gate on teardown (the gate is shared with `use-event-processor.ts`/`use-session-subscriptions.ts`, so only its owner resets it). Mobile's `queue-provider.tsx` hasn't adopted the controller — it drives its own `wsClient.on('closed'/'connected', ...)` wiring — but shares the same `createJoinSessionTracker` and `createQueueSyncGate` primitives.
- **Transport-close errors** — `subscribe()` in `@boardsesh/graphql-client` forwards a socket close to the sink as a `GraphQLTransportClosedError` carrying the close code (never `[object Object]`), and calls `sink.error` exactly once per failure. Retryable codes report as a `network` breadcrumb on mobile; 4403 and other unexpected codes report at `warning` with the code.
- **`@boardsesh/queue-react`** — the renderer-agnostic React layer (the first `@boardsesh/*-react` package; see the shared-packages rule in CLAUDE.md). It holds `useQueueMutations`, a thin hook over the pure `createQueueMutations` factory that owns the coalescer and issues every queue-session mutation (`ADD_QUEUE_ITEM`, `SET_CURRENT_CLIMB`, …). It lists `react` as a `peerDependency` and imports no DOM, `next`, MUI, React Native, or Expo — every platform input (GraphQL client, session id, item→wire mapper, error sink) is injected via a `QueueMutationsDeps` object. Web (`persistent-session/hooks/use-queue-mutations.ts`) and mobile (`queue-provider.tsx`) each wrap it: web injects a synchronous client + session and omits `ensureReady` (already-joined → throw on disconnect); mobile injects `getWsClient()` plus an `ensureReady` that joins an existing session and returns null otherwise (no-op on disconnect). Neither platform creates sessions lazily — on mobile the solo queue is purely local (persisted via `queue-snapshot-store`) and a session exists only after the explicit Start button or an explicit join, which seeds the new session with the locally-built queue via `SET_QUEUE` before the `queueUpdates` subscription mounts. New shared React for this layer belongs here, kept platform-neutral by injecting all I/O.

**Redis Connection Architecture:** The backend maintains 3 Redis connections:

1. **Publisher** — shared by RoomManager, RedisSessionStore, DistributedState, EventBroker (non-blocking ops like `xadd`, `xack`)
2. **Subscriber** — dedicated to ioredis pub/sub mode (enters special subscribe-only mode)
3. **Stream Consumer** — dedicated to EventBroker's blocking `XREADGROUP BLOCK 5000` loop, preventing it from starving the publisher connection

The pub/sub adapter shares its subscriber connection with Kilter live sync. It only parses its eight event-channel prefixes; Kilter live control messages use a different channel and payload format. Invalid event-channel envelopes are dropped and counted under `subscriptions.redisMessageRejects` in the backend runtime sample. An event with no `instanceId` is delivered, while an event from this instance is skipped.

`RedisClientManager.onRedisReady` runs registered recovery handlers after all three connections are ready and before request handlers see Redis as connected. A handler registered during an in-flight readiness pass joins that same barrier; one registered after Redis is connected runs immediately. Failures are isolated so Redis can still become available. Duplicate-gym report claims drain generation-stamped snapshots through the end of readiness recovery, including claims accepted while an earlier Redis write is awaiting a response. Request-path retries remain opportunistic and back off to once per minute during a persistent partition.

### Live climb-stat stream

The Expo native/browser climbing surface holds one authenticated
`climbStatsUpdated(boardType, layoutId)` subscription for the active layout on
the existing mobile `graphql-ws` singleton. The backend caps this at eight
layout subscriptions per connection and validates both inputs before joining
the `boardsesh:climb-stats-layout:{boardType}:{layoutId}` Redis channel.

After a tick recompute commits, the publisher reads the complete canonical
`board_climb_stats` row and layout from the primary database, then publishes a
full snapshot. `syncSeq` is decimal text rather than a JavaScript number;
clients compare it with `BigInt` and discard duplicate/stale revisions. Redis
fan-out is multi-instance, while the existing fail-open recompute behavior is
preserved: if Redis coordination fails, duplicate recomputes/events are safe
because the revision gate makes them idempotent.

`@boardsesh/board-react` stores only exact keys retained by mounted selectors or
optimistic mutations, so a layout-wide stream cannot grow an unbounded client
map. Mobile microtask-coalesces mount/reconnect/error and post-ack repair work
into `climbStatsForClimbs` primary reads, with one physical batch in flight and
at most 50 deduplicated UUIDs per query. Forced post-ack work runs before normal
catch-up work. Rate limiting pauses the whole adapter-and-board lane behind one
server-directed timer, including chunks queued after the rejected batch. The
affected UUIDs retry in one coalesced batch exactly once; other boards and
adapter instances may use the global single-flight slot while that lane waits.
The retry is fenced by the auth generation, and a second rejection ends the
lane attempt instead of amplifying timers or immediately draining later chunks.
Same-auth reads that arrive during that retry end with the exhausted attempt;
reads from a newer auth generation wait for the old physical retry to settle,
then start independently without inheriting its terminal backoff.

The server-rendered base is bootstrap-only. Once a revision-gated canonical row
exists, the visible send count is `max(canonical, outstanding optimistic floor)`
even when canonical decreased to zero. Acknowledged optimistic mutations are
the durable repair obligations: cancellation or a failed post-ack request leaves
them discoverable by the next primary read. Each physical request snapshots the
exact acknowledged tokens immediately before dispatch, and only a successful
response retires that snapshot. A stale absolute floor therefore cannot stick
forever, while a later mutation cannot be cleared by an earlier response.
Canonical quality and community
difficulty update in memoized row/header children without re-rendering the
board art or gesture shell. Boardsesh-grade fields still win when that display
preference is active.

---

## Connection Flow

### Initial Connection Sequence

```mermaid
sequenceDiagram
    participant C as Client
    participant WS as WebSocket Server
    participant A as Auth Middleware
    participant RM as RoomManager
    participant R as Redis
    participant PG as PostgreSQL

    C->>WS: WebSocket Connect (origin check)
    WS->>WS: Verify origin
    WS->>C: Connection Accepted

    C->>WS: ConnectionInit (with authToken)
    WS->>A: validateNextAuthToken(token)
    A-->>WS: userId (or null)
    WS->>RM: registerClient(connectionId)
    RM-->>WS: Client registered
    WS->>C: ConnectionAck

    C->>WS: Execute joinSession mutation
    Note over C,WS: With stable participantId and optional initialQueue/current climb
    WS->>RM: joinSession(connectionId, sessionId, boardPath, participantId, initialQueue?)

    alt Session exists in memory
        RM->>RM: Add client to session
        Note over RM: initialQueue ignored (session has state)
    else Session exists in Redis (warm cache)
        RM->>R: getSession(sessionId)
        R-->>RM: Session data
        RM->>RM: Restore to memory
        Note over RM: initialQueue ignored (restored state)
    else Session exists in Postgres (dormant)
        RM->>PG: SELECT session, queue
        PG-->>RM: Session data
        RM->>R: saveSession()
        RM->>RM: Restore to memory
        Note over RM: initialQueue ignored (restored state)
    else New session
        RM->>PG: INSERT session
        RM->>R: saveSession()
        RM->>RM: Create in memory
        alt Has initialQueue
            RM->>RM: Initialize queue with provided items
            RM->>PG: INSERT queue state (immediate)
            RM->>R: Save queue state
        end
    end

    RM-->>WS: {clientId, users, queueState, isLeader}
    WS-->>C: joinSession response

    alt Web client
        C->>WS: Subscribe queueUpdates
        WS->>WS: Subscribe FIRST (eager)
        WS->>R: Subscribe to Redis channel
        WS->>RM: getQueueState()
        WS->>C: FullSync event
        WS->>C: Stream incremental events

        C->>WS: Subscribe sessionUpdates
        WS->>C: Stream session events
    else Mobile client
        Note over C: startJoinedSubscriptions waits for JOIN_SESSION
        C->>WS: Subscribe queueUpdates
        WS->>R: Subscribe to Redis channel
        WS->>C: Stream queue events
        C->>WS: Subscribe sessionUpdates
        WS->>C: Stream session events
    end
```

### Key Points

1. **Origin Validation**: WebSocket upgrades are validated against the allowed-origins list (`BOARDSESH_URL` + `www.` variant, Vercel/homelab preview patterns, dev origins). Two additional paths are accepted: connections with **no** `Origin` header (native/direct clients), and genuine **same-origin** upgrades where the `Origin`'s hostname equals the request's `Host` header (`isSameOriginUpgrade` in `handlers/cors.ts`). The same-origin path is why the React Native **Android** app connects — RN derives `Origin` from the `wss://` URL (`https://ws.boardsesh.com`, the backend's own host, never on the website allow-list) — and why preview WS hosts (`{N}.ws.preview.boardsesh.com`) work without per-PR config. It's safe against cross-site WebSocket hijacking because a cross-site attacker's `Origin` is its own domain, and WS auth is token-based (`connectionParams`), not cookie-based. Rejected upgrades log `{ origin, host, userAgent, forwardedFor, remoteAddress }` for attribution.
2. **Authentication**: Auth token passed in `connectionParams` — web supplies a static `authToken` string; mobile supplies an async `connectionParams` provider that **refreshes a soon-to-expire token (`ensureFreshToken`) before reading it from secure storage on every reconnect**, mirroring the HTTP path's up-front refresh in `authenticatedFetch`. Both paths and the `shouldRetry` predicate are handled by the shared `createGraphQLClient` factory in `@boardsesh/graphql-client`. On a **4401 auth-error close**, the mobile / Expo-web transport (`ws-client-core.ts`) does **not** tear the client down. It remaps the close to a retryable **4403** at the socket boundary, so graphql-ws keeps the singleton client and reconnects its active operations once a single-flight credential recovery settles. The recovery force-refreshes (not the expiry-gated `ensureFreshToken`, since a server-revoked token may still be unexpired) and shares its in-flight promise with the HTTP 401 path so a simultaneous 401 + 4401 hits the refresh endpoint once; a burst of 4401 closes (one per active subscription) collapses into that single recovery. See **[Failure States and Recovery](#failure-states-and-recovery) → #8** for the full mechanism, including the credential-generation guard, the `connection_init` gate, and the `authTransportRevision` restart.
3. **Joined Subscription Gate**: Mobile waits for `JOIN_SESSION` to resolve before opening queue/session subscriptions. On socket close it tears down subscription refs, bumps the join epoch, and requires the next connection to rejoin before `startJoinedSubscriptions` subscribes again. Web still uses the eager queue subscription flow documented in the sequence above.
4. **Session Restoration**: Sessions can be restored from Redis (warm cache) or PostgreSQL (dormant durable state)
5. **Stable Participant Identity (authenticated only)**: Authenticated clients derive `participantId` using a server-secret HMAC of the session ID and verified `userId`, so reconnects across socket drops update the same participant row (peers see `UserPresenceChanged`, not `UserLeft` + `UserJoined`). Anonymous clients bind `participantId` to their `connectionId` instead — a client-supplied participantId is intentionally rejected on the server (it would let any session member impersonate any other participant, since `SessionUser.id` is broadcast to peers). Each anonymous WebSocket drop therefore appears as a fresh participant. Every connection of one account shares that participant row, so its name and avatar are whatever the latest join wrote. A signed-in join that sends no `username` therefore takes the account's profile instead (display name else account name, profile avatar else account image; `room-manager/account-identity.ts`); before #7018 it wrote the per-connection `User-xxxxxx` placeholder over the profile the app had sent. An explicit name or avatar from the client still wins.
6. **Initial Queue Seeding**: When creating a new session, clients can provide `initialQueue` and `initialCurrentClimb` to seed the session with an existing local queue (e.g., when starting party mode with climbs already queued)
7. **Atomic Join**: `JOIN_SESSION_SCRIPT` is a single Lua call that writes the connection hash, session-members set, participant hash, `sessionParticipants` set, `participantConnections` set, and leader election in one round-trip. Earlier code split this across a Lua script plus a follow-up `multi.exec()`, leaving a brief window where `getSessionMembers` returned `id: connectionId` (the connection-key fallback) before the multi populated `sessionParticipants` and the user reappeared as `id: participantId`.
8. **Grace Window**: When a WebSocket drops, an **authenticated** participant (stable session-scoped `participantId`) is kept in `RECONNECTING` state with a 60s grace timer. A new connection authenticated as the same `userId` before the timer fires resumes the existing participant. The timer's "spare" check is **any present participant** — `getSessionParticipants` already prunes truly-absent entries before returning, so anything we still see has at least one live connection or a reconnect in flight. The check used to be `connectionState === 'CONNECTED'` only, which expelled mid-reconnect participants under their in-flight rejoin. **Anonymous** participants get **no** grace: their identity is the per-connection `connectionId`, so a reconnect always arrives as a brand-new participant that can never resume the old one. On disconnect they are removed immediately (`UserLeft`, not `RECONNECTING`) — otherwise each reconnect would stack a ghost that lingers for the full 60s, inflating the roster and `peerCount`/`partyMode` into a false "party" (see `disconnectClient` in `room-manager/client-lifecycle.ts`).
9. **TTL Refresh**: `REFRESH_TTL_SCRIPT` runs on every connection-level refresh and bumps the TTL on the connection hash, the session-members set, the `sessionParticipants` set, the participant hash, the participant-connections set, **and the session-leader key**. The connection TTL is now aligned with the session-membership TTL (4h) so a long-idle leader's connection hash can't expire while the session keys still point at it. Without the leader-key refresh, a long-running session that's been quiet but never lost its leader would drop the leader key when the original election TTL expires and clients would see a surprise `LeaderChanged` mid-session.
10. **Authoritative Leader Check**: Authorization for destructive operations (e.g. `endSession`) compares the caller's `connectionId` against the leader-key value from Redis (`distributedState.getSessionLeader`). `SessionUser.isLeader` derived from `getSessionMembers` can be momentarily stale during handoff — a participant whose local entry still says `isLeader=true` would otherwise authorize the action after the leader has already moved on.

11. **Anonymous Rate-Limit Identity**: `onConnect` resolves a `clientIp` from the upgrade request (`websocket/client-ip.ts`) and stores it on the connection context, so `applyRateLimit` keys anonymous WebSocket callers on `ip:<clientIp>:<operation>` instead of the per-connection `connectionId`. Before this, every reconnect minted a fresh `uuidv4` connectionId and therefore a fresh bucket, which defeated the limiter for anonymous clients (issue #2863). The trusted-hop order is **`cf-connecting-ip` → the LAST `x-forwarded-for` hop → `req.socket.remoteAddress` → undefined** — the same order `handlers/og-climb.ts` uses, and deliberately **not** the first-hop derivation in `graphql/yoga.ts`: earlier `x-forwarded-for` entries are client-authored, so trusting them would let a scripted client mint a fresh bucket per upgrade (or pin a victim's IP to exhaust theirs). Candidates are normalized (brackets and `%zone` stripped, `::ffff:` unwrapped, validated with `node:net`'s `isIP`, IPv6 truncated to its `/64` prefix) so one client can't split into several buckets or, with a routed `/64`, mint unlimited ones. Consequences: every anonymous WS operation — and API-key controller connections, which never set `isAuthenticated` — now shares both a fast per-instance bucket and a Redis-backed per-IP bucket across rolling-deploy instances (#4037), so a whole gym behind one NAT shares it; `reportBoardClimb` / `reportBoardDisconnect` carry extra anon headroom for that reason. `onConnect` also records the normalized TCP peer independently of all headers. Anonymous WS operations spend a second Redis bucket keyed on that peer with at least 600 requests/minute (or five times the normal operation limit). This deliberately coarse ceiling is high enough for hosted proxy fan-in, but a client reaching Railway directly cannot evade it by rotating a forged `cf-connecting-ip` header (#4038). Redis failure leaves the already-applied per-client tier in place and falls the peer ceiling back to its own in-memory key. These limits bound the _rate_ of anonymous operations; the _count_ of concurrent anonymous sockets is bounded separately — see the next point.

12. **Anonymous Concurrency Cap**: `onConnect` also caps how many anonymous sockets one IP may hold open at once (`websocket/connection-cap.ts`, issue #4035), because each accepted connection costs a room-manager registration plus subscription bookkeeping that no operation-rate limit ever touches. Two tiers, reusing the `client-ip.ts` normalization so an IPv6 client can't rotate inside its `/64`: a **per-client-IP** cap (default 200, `WS_ANON_CONNECTIONS_PER_CLIENT_IP`) that enforces, and a **per-TCP-peer** backstop (default 1000, `WS_ANON_CONNECTIONS_PER_SOCKET_PEER`) that is **warn-only** unless `WS_ANON_CONNECTIONS_PER_SOCKET_PEER_ENFORCE=1` — in the hosted topology the TCP peer can be a shared Cloudflare/Railway edge address, which would turn that tier into an instance-global anonymous ceiling, so its overflow is logged and measured before it is allowed to reject. The rejection log line names the tier that tripped. Enforcement lives in `onConnect`, **not** `verifyClient` as the issue title suggests: anonymity is only knowable once `connectionParams` arrive with the ConnectionInit, which is after the upgrade. Authenticated users and validated API-key controllers are exempt — controllers never set `isAuthenticated`, so without the exemption a gym's wall controller could be evicted by phones browsing on the same NAT. A rejected connection is closed with **4429** rather than the 4403 that `return false` alone would emit: graphql-ws excludes 4403 from its client-side fatal list, our shared client retries 10 times with `shouldRetry: () => true`, and mobile overloads 4403 as its auth-refresh retry signal, so 4403 would produce a reconnect storm; 4429 is fatal client-side, at the cost that a legitimately capped client stays down until it reconnects deliberately. Slots are released from the **raw socket's `close` event**, not `onDisconnect`, which graphql-ws skips for any connection that never reached `acknowledged` (a socket that dies mid-handshake, or an `onConnect` that throws in `registerClient`) — stranding a slot would permanently shrink that IP's budget on the instance. The mirror image of that race is handled right after `roomManager.registerClient` resolves: `onConnect` re-checks the socket and unregisters the client it just registered if the socket died mid-handshake. Nothing else would — the connection was never acknowledged, so `onDisconnect` never runs, and the in-memory client map has no sweeper — so without it a caller could churn abandoned handshakes into unbounded room-manager state despite the cap, since the slot itself is freed the moment the socket closes. The registry is in-process like the tier-1 rate limiter, so the global ceiling is `cap × instance count`; a Redis-backed counter is deliberately avoided because crashed instances would leave counts that never self-heal. Residuals: an authenticated account can still hold unlimited sockets (consistent with rate limits keying authenticated traffic on `userId`), and a socket that never sends ConnectionInit never reaches `onConnect` at all — it is bounded only by graphql-ws's 3s `connectionInitWaitTimeout`, and costs no room-manager state.

### Expo web token path (`/app`)

The Expo app running on web can't use the mobile secure-store token path — the backend JWE lives in an HttpOnly NextAuth cookie that browser JS can't read. The web fork bridges it through three steps (all in `packages/mobile/src/lib`):

1. **Poll `/api/internal/ws-auth`.** `synchronizeWebSession` (`auth-store.web.ts`) reads `/api/auth/session` then `/api/internal/ws-auth`, which returns the same encrypted JWE the WebSocket backend expects plus the decoded `userId`/`authSessionId`. The token is held in **process memory only** (never web storage); `getAuthToken()` returns it and `ensureFreshToken` re-syncs when it's missing/stale. One request pair is shared across concurrent HTTP 401s and WS 4401s so they can't storm the endpoint.
2. **BroadcastChannel propagation.** Credential changes publish on the `boardsesh-expo-web-auth-v1` channel (shared with the Next.js `ExpoAuthSessionBridge`), so a sign-in/out or account switch in one tab invalidates the in-memory token in every other tab. A per-tab `sessionGeneration` fences stale reconnects against a newer login.
3. **`BrowserAuthWebSocket`** (`ws-client.web.ts`) is the `webSocketImpl` passed to `createGraphQLClient`. Its `connectionParams` awaits any in-flight recovery, checks the credential generation, calls `ensureFreshToken`, then supplies the in-memory JWE. On a **4401** fatal close it runs `recoverRejectedAuthentication` (re-sync) and, only if recovery succeeds under the same generation, remaps the close to a retryable **4403** so graphql-ws reconnects with a fresh token — the browser analogue of mobile's `refreshAuthAndRecreateClient`. Both close codes live in `ws-close-codes.ts`, shared by the native and web ws-client transports and the session-realtime consumer so the emit and compare sides can't drift.
4. **One socket per credential generation, none on a retired page (#7596).** The legacy socket belongs to the generation it was opened under. A generation change disposes it, so the next operation reconnects with the new token, and an event that arrives for an operation opened under the old generation ends that operation with `SessionSupersededError` (`name: 'AbortError'`, `code: 'superseded'`) instead of reaching the caller. When the page retires because its account changed or signed out (see "Browser authentication" in `docs/operations/expo-web-deployment.md`), the socket is disposed and the page opens no new one: every `subscribe` or `iterate` ends superseded until the auth provider reloads the page.

`ws-auth` decrypts the cookie exactly once per request: `getToken({ raw: true })` reads the raw cookie bytes (no decrypt), then a single `decode()` validates it (a malformed/expired cookie decodes to `null` → anonymous, not a 500).

### Initial Queue Seeding

When a user starts party mode while they already have climbs in their local queue, the client sends the existing queue along with the `joinSession` mutation. This ensures users don't lose their queued climbs when transitioning to party mode.

**GraphQL Mutation Parameters:**

```graphql
mutation JoinSession(
  $sessionId: ID!
  $boardPath: String!
  $username: String
  $avatarUrl: String
  $participantId: ID                       # Optional: stable anonymous participant identity
  $initialQueue: [ClimbQueueItemInput!]    # Optional: existing queue items
  $initialCurrentClimb: ClimbQueueItemInput # Optional: current climb
  $sessionName: String                      # Optional: display name for the session
) {
  joinSession(
    sessionId: $sessionId
    boardPath: $boardPath
    username: $username
    avatarUrl: $avatarUrl
    participantId: $participantId
    initialQueue: $initialQueue
    initialCurrentClimb: $initialCurrentClimb
    sessionName: $sessionName
  ) { ... }
}
```

**Behavior:**

- `initialQueue`, `initialCurrentClimb`, and `sessionName` are **only applied when creating a new session**
- If joining an existing session (active, warm, or dormant), these values are ignored and the existing session state is used
- `participantId` is optional for backward compatibility, but current clients always send it for anonymous sessions so reconnects preserve identity
- The queue is persisted immediately to Postgres (not debounced) to ensure durability for new sessions
- All users who join after the initial seed will receive the seeded queue state

**Client Flow (PersistentSessionContext):**

1. User calls `startSession()` which generates a new session ID
2. Client stores current queue in `pendingInitialQueue` via `setInitialQueueForSession()`
3. On WebSocket connection, the `joinSession` mutation includes the initial queue data
4. Server initializes the new session with the provided queue items
5. Client clears `pendingInitialQueue` after successful join

### Session Path Continuity

The WebSocket connection should remain stable when users navigate within the same board configuration. This is controlled by the **base board path** concept.

**URL Structure:**

```
/{board}/{layout}/{size}/{sets}/{angle}/{view}/{climb}
  │       │        │      │      │       │       │
  └───────┴────────┴──────┴──────┴───────┴───────┴──── Dynamic segments
  │       │        │      │      │
  └───────┴────────┴──────┴──────┴──────────────────── Base board path (session identity)
```

**What triggers session reconnection:**
| Change Type | Reconnects? | Reason |
|-------------|-------------|--------|
| Different board (kilter vs tension) | ✅ Yes | Different physical board |
| Different layout | ✅ Yes | Different hold arrangement |
| Different size | ✅ Yes | Different board dimensions |
| Different sets | ✅ Yes | Different hold selection |
| Different angle | ❌ No | Board angle is adjustable during session |
| Different view (/list, /play, /create) | ❌ No | Just navigation state |
| Different climb (in /play view) | ❌ No | Just viewing different climb |

**Implementation:**
The `getBaseBoardPath()` utility in `url-utils.ts` extracts the stable board configuration path by stripping:

- `/play/[climb_uuid]` - climb being viewed
- `/view/[climb_slug]` - climbs list with the play drawer pre-opened on a specific climb
- `/list`, `/create` - view type
- `/{angle}` - board angle (numeric segment at end)

This ensures `BoardSessionBridge` only calls `activateSession()` when the actual board configuration changes, not when users swipe between climbs or adjust the board angle.

---

## Board Presence Wall Feed

Board presence powers the mobile "now on the wall" feed, board sheet history, and board sheet stats. It is independent of party-session join: the mobile app resolves a board id for the wall feed before subscribing to `boardNowPlaying` or fetching board-presence history/stats.

The web gym kiosk (`/kiosk/{gym-slug}`, `packages/web/app/components/kiosk/presence/kiosk-presence-hub.tsx`) is a second consumer of the same feed: one graphql-ws client per TV (`connectionName: 'kiosk'`) multiplexes one `boardNowPlaying` subscription per kiosk board through one `BoardPresenceProvider` each. It never resolves board ids itself — the `gymKiosk` query returns each board's presence-channel `boardId` pre-resolved (public boards only for anonymous viewers). Since #4408 that client is **login-less**: the default `KioskPresenceHub` the display routes mount connects with `authToken: null` and never touches `/api/internal/ws-auth` at all, and its presence client is read-only (writes reject with `KioskReadOnlyPresenceError`). The one authenticated consumer of the same hub is the gym-manage kiosk preview, which mounts `ViewerKioskPresenceHub` (`kiosk/presence/viewer-kiosk-presence-hub.tsx`) because `gymKiosk`'s edit branch hands it private gym boards that an anonymous read masks as `NOT_FOUND`. Kiosk reliability (5-minute manual catch-ups, config-poll reload) sits on top of the same reconnect/catch-up machinery described below. Since W-16 (#4435) the kiosk client is the only web graphql-ws consumer besides `social/comment-section.tsx` and `hooks/use-notification-subscription.ts` — the root `'session'` client that used to open a second socket on every route, kiosk TVs included, came out with `PersistentSessionWrapper`, so an anonymous kiosk TV now holds exactly one socket and an `/embed/…` page holds none. A _signed-in_ viewer additionally holds the notification socket: `NotificationSubscriptionManager` is mounted at the root on every route (`app/layout.tsx`) and `use-notification-subscription.ts` opens its own client whenever there is an auth token — unchanged by W-16, and irrelevant to the kiosk/embed case, which is anonymous.

External wall devices (laser projectors, custom LED rigs) are a third consumer: they subscribe with an ESP32 controller API key in `connectionParams.controllerApiKey`. The key's owner rides in the read-only `controllerOwnerUserId` context field, which only `readViewerIdForBoard` honours, and only on a board that owner owns while the controller registration still exists (re-read at most every 30 s, so deleting a controller cuts an open socket within that window). It feeds the access gates and the climb-content half of the redaction of `boardNowPlaying` (re-judged per event) and the `boardRecentClimbs` / `boardRecentHistory` backfill, and the visibility check of `sprayWall` / `sprayWallRenderData`. Sender names, owner-only wall fields, rate-limit buckets and the Kilter live-sync lease stay on the signed-out reading. `controllerBoards` lists the owner's own boards for a device's setup screen. The socket keeps no `userId`, so the key cannot write or read account data. The developer guide is the public help page [help/wall-devices](https://docs.boardsesh.com/en/help/wall-devices); maintainer notes are in `docs/boards/wall-devices.md`.

Mobile resolves the feed board id in this order:

1. `resolveBoardForUuid(boardUuid)` for the selected named board. This is the default board-sheet path and binds to the actual `user_boards` row, so stats/history are available before Bluetooth connects and stay aligned with board-scoped ticks.
2. `resolveBoardForSerial` / `resolveBoardCandidatesForSerial` after a BLE connection when the controller exposes a serial. This keeps everyone at the same physical wall converged on the same board id. See the precedence below — the connect also passes the board the user already had selected.
3. `resolveBoardForConfig(boardType, layoutId, sizeId, setIds)` only when no serial is available, giving serial-less boards a per-config fallback feed.

#### Which board a serial routes to

The BLE connect sends `selectedBoardUuid` — the board the climber already had picked — alongside the serial. `resolveSerialForUser` decides:

1. **A gym's own listing that carries the serial outranks a personal selection**, and it is checked first. That listing _is_ the wall; a selection is only a hint about it, and most personal boards are the auto-named onboarding template (`Kilter Original 12×12 with kickboard`) that travels with a climber between gyms. The listing has to describe the connected wall to outrank anything — same board type / layout / size / normalized set ids — because the supplier reuses serials across unrelated gyms and a differently-configured wall 7,000 km away says nothing about which board this climber is on. The one selection it does not outrank is **itself**: a climber who picked that gym's listing on the map and plugged into a controller carrying its serial goes straight there, no prompt.
2. Otherwise **the selection decides**, but only when its board type / layout / size / normalized set ids match the controller that connected — a selection describing a different wall is stale and ignored. If that board carries no serial, the connect **claims** this one for it, which is what makes a gym listing discoverable by serial for everyone afterwards. Claims are limited to the caller's own boards and the system-owned synced catalog, guarded by `WHERE serial_number IS NULL` so a concurrent claim is fail-safe, and never overwrite a board that already carries a different serial.
3. Otherwise a **previously remembered choice** (`user_board_serials.board_uuid`) wins, so the disambiguation prompt appears once per wall rather than every connect. Except when rule 1's gym listing exists and the remembered board doesn't carry the serial: those links are the wreckage of the old connect path, which wrote whatever board the route was showing, and trusting one would pin a climber to a template forever. Then the remembered link is skipped and the serial's own matches decide.
4. Otherwise the serial's own matches decide: none → bind/create the caller's own board; exactly one → route there and remember; **several → return `candidates` and let the client prompt.**

Selected-board resolution first looks up the board and checks its configuration and access before opening a transaction. A valid selection repeats that lookup and those checks after acquiring the board-row and serial locks, so changes while waiting cannot bypass validation. These repeated reads, including the queries needed for access checks, intentionally add work to valid connects so invalid selections can be rejected without holding locks.

Rule 4's prompt is load-bearing. Serials are not unique — the supplier reuses them across unrelated gyms (production has 15 shared by two gym listings, up to 7,400 km apart), so guessing silently is exactly what made a Bluetooth connect land climbers on the wrong board. `recordBoardSerial` writes the same `board_uuid` column on the same connect, so it defers to the resolver twice over: it omits the column from its conflict `SET` when the connect resolved no board, and fills it only when the stored value is null (`coalesce`) otherwise. The resolver, which is the writer that actually knows which wall the climber is on, always wins.

Fresh board rows are created only for configurations in the hardware catalog. MoonBoard uses the static layout/size/set catalog shipped in `@boardsesh/board-config`; Aurora-family boards require every requested set to have an exact `board_product_sizes_layouts_sets` association for the submitted board type, layout, and product size. The create gate runs after an existing board lookup: a legacy row whose old configuration is no longer recognized can still be resolved, and an owner can still bind a newly seen serial to their existing legacy row, but a catalog miss cannot mint another user or system board. Anonymous `resolveBoardForConfig` remains bind-only and returns `NOT_FOUND` on a miss without consulting or mutating the catalog-backed create path.

Read-only surfaces (gym kiosk, embeds) do not use the resolve mutations. A readable `UserBoard` carries `boardId`, its numeric presence channel. Listing and serial reads use current access without an Unlisted link; a direct UUID read may expose the channel to a link holder. Numeric-channel reads independently require current owner/grant/follower standing or a matching presented `boardUuid`; knowing the ID alone never grants Unlisted access. Anonymous gym kiosks contain only public boards.

Each resolver stamps short-lived proof-of-presence for the authenticated user before `reportBoardClimb` will accept a wall-feed report. On the mobile client, starting a newer UUID/config/serial resolve clears the previous board id and stale async results are ignored by a resolve-generation guard, so the sheet does not temporarily show another selected board's feed.

Every board-presence event carries the board's shared `seq`. The client subscribes before its initial hot-feed backfill, then uses that backfill to establish the first sequence baseline. After that, any live event with `seq > lastObservedSeq + 1` is treated as a missed event: the client applies the live event immediately, then runs a coalesced hot-feed catch-up (`boardRecentClimbs`, `boardPresenceStats`, and `boardConnection`) for the active board. This intentionally uses the Redis-backed recent feed rather than durable `boardHistory`, because `boardHistory` is dwell-gated on the write side while the board sheet must repair anonymous and short-dwell sends too.

All board-presence reads (`boardNowPlaying`, history, stats, recent senders, connection and queue preview) are auth-optional and apply current board policy. Public boards are readable without a link; Unlisted boards additionally accept their matching `boardUuid`, which first-party clients forward only with its verified numeric target. Owners and approved viewers retain ordinary current access. Gym edit authority adds nothing: a gym editor or covering community role reads a linked board by that board's own policy. A refused board is masked as NOT_FOUND, like a missing board, and the shared client retires its reader only on that NOT_FOUND or a stream the server ended; a transport failure only turns the live flag off. Spray walls additionally apply current wall policy with that same UUID: admin-hidden walls remain owner-only, and stream checks retain the capability while rechecking hiding, deletion and revocation. UUID binding checks the primary wall state before stamping membership, and `reportBoardClimb` rechecks current spray access before report effects even for an existing member. Durable history still requires an authenticated sender with >= 60s of proven presence (the dwell gate). Identity on these reads is projected per viewer at read time: a sender's account privacy decides it, and a climber who chose "Stay anonymous on boards I don't own" shows as the anonymous climber on any board they don't own (see `docs/product/privacy.md`, "Anonymous on boards they don't own"). These are board reads: a fellow member of the climber's session sees them by name on that session's own surfaces, never here (`docs/product/privacy.md`, "Session members see each other").

`boardClimbRecentSenders(boardId, climbUuid, angle)` backs the wall's "Sent by" byline: the five most recent distinct climbers who flashed or sent the displayed climb on this exact board and angle. It resolves the canonical climb id and fans out to its aliases in one subquery, so a merged climb still matches ticks logged under either uuid, and it reads through `boardsesh_ticks_board_climbed_at_idx` — there is no dedicated covering index. Rate-limited at 60/min like the other hot-feed reads, and the client throttles its own stats-driven refreshes to one per 2s so a busy wall cannot spend that budget on a single kiosk.

**Offline mode contract for WebSocket consumers (#4862).** When the climber's Offline mode is on, the
connectivity store reports `effectiveOffline` with reason `offline_mode` and `ConnectivityBridge`
disposes the cached graphql-ws client once. **The dispose is the cut; the gate is the factory.** A
dispose alone only drops the cached client, and the next `getWsClient()` would open a fresh socket —
which is exactly what a cold launch with the mode restored does through `DrawerHostProvider`'s
active-board restore, a BLE auto-connect bind, or a party-queue mutation. So `ws-client-core`'s
`createWsClientModule` takes an injected `isOfflineModeOn()` (native reads the connectivity store; Expo
web passes `() => false`) and, while it returns true, `getWsClient()` hands back a module-level **inert
client**: `Client`-shaped, opens no socket, and answers `subscribe`/`iterate` with a fresh
`BackendUnavailableError('offline_mode')` — the same transport-classified rejection PR-A's HTTP
chokepoint throws, so the drainer takes no `retry_count` strike, `reportHandledError` drops it and React
Query will not retry it. The stub is never cached as the client, so the first call after the switch goes
off builds a real one.

The gate reads `offlineMode` **only**, never `effectiveOffline`: a tunnel or a backend blip must keep
graphql-ws's own retry ladder, which recovers a live subscription with nobody re-subscribing. Swapping
in the inert client there would kill the party session on every lift.

New consumers get the gate for free, but **parking is still the polite behaviour** and the live
consumers do it — `use-session-realtime` defers its join, `board-presence-provider` hands the shared
provider `client={null}` (its documented inert state) — because a parked consumer produces no rejection
noise and resumes with a catch-up instead of a retry storm.

**A long-lived consumer must not keep the client it got once.** The dispose replaces the client:
graphql-ws never reconnects a disposed one, and every later `getWsClient()` call talks to its
replacement. `disposeWsClient()` therefore announces the client it dropped through
`subscribeWsClientDisposed` (`lib/graphql/ws-client-lifecycle.ts`), synchronously and after the cache is
cleared. `use-session-realtime` binds its JOIN_SESSION, both streams and its `closed`/`connected`
listeners to `getWsClient()` at each join attempt, past the offline gates. On the notice it releases
that client, bumps the join tracker's epoch so no mutation trusts the old connection's join, and parks
for the connectivity edge. Until that change the engine held the client it read when the effect ran.
After Offline mode on → off its streams and listeners sat on the dead client, nothing re-joined, and
every session mutation (`getWsClient()` at send time) went out on a fresh connection that had never
joined: "Must be in a session to perform this operation", with a new `connectionId` each time.

The two other long-lived streams follow the same rule (#6766). The spray-wall notification stream
(`notifications/use-spray-completion-updates.ts`) parks while Offline mode is on and subscribes on the
current client when it goes off, including on a launch that starts with it on. Only Offline mode parks
it: during a backend outage graphql-ws keeps its own reconnect ladder. The climb-stats stream
(`lib/climb-stats/subscribe-climb-stats-stream.ts`) reads `getWsClient()` on every (re)subscribe and
moves its `connected` listener with it. A disposed client still opens a new socket for a new
operation, and no later dispose closes it, so the old stream left a socket open through the next
Offline mode on. One-shot operations are covered too: `execute` takes a client getter and reads it for
every attempt, so a rate-limit retry that waits across a dispose sends on the replacement (or fails at
once on the inert Offline mode client) instead of the dead one. A queue mutation retried on a client that
has never joined, after an on → off inside the wait, can still get "Must be in a session".

**The socket outlives its last operation by 3 s** (`WS_LAZY_CLOSE_TIMEOUT_MS`, graphql-ws
`lazyCloseTimeout`). The lazy default closes the socket as soon as the last operation completes, and
before that operation's result reaches its caller. JOIN_SESSION is followed by the session streams, and
`ensureJoined` is followed by the session mutation, both started from the join's result. With nothing
else holding the socket, that follow-up landed on a closing connection and then on a fresh one that had
never joined. On a normal launch a signed-in climber's notification stream usually held the socket,
which hid the race.

graphql-ws 6 has a bug once that timeout is non-zero. It arms one timer per released operation but
stores only the last handle, so releasing two operations in one tick and subscribing again leaves a
timer that closes the socket under the new operation 3 s later. A session restart or an A→B switch does
exactly that with its two streams. `createGraphQLClient` therefore counts live operations whenever
`lazyCloseTimeoutMs` is set, and its socket subclass refuses a 1000 close while any is live.
A dispose still goes through.

**A cached join is retired whenever the shared connection ends.** `ws-client-core` reports every
`closed` of the cached client, and its dispose, through `subscribeWsConnectionEnded`, and the queue
provider bumps the join tracker's epoch on each. The engine only hears closes of the client it is
bound to. A queue mutation's `ensureJoined` can join while the engine is parked and bound to nothing,
during a backend outage for example, and that join would otherwise stay cached after its socket idled
out. Mobile `@boardsesh/queue-react` sends also read the client again after `ensureReady`, so a
mutation never goes out on a client that was disposed while its join ran.

### Board Queue Preview ("Up next" for gym kiosks)

Party queues live in membership-gated sessions keyed by session UUID; a public gym kiosk is anonymous and only knows a boardId. The bridge is a **redacted, board-keyed queue preview**: `boardQueuePreview(boardId)` (query + subscription), implemented in `packages/backend/src/services/board-queue-preview.ts` and `graphql/resolvers/board-presence/queue-preview.ts`.

- **Double privacy gate** (applied identically by the query, the subscription seed, and the live producer): (1) the board must be anonymously readable — public or a system-owned shared per-config board, same `requireAnonReadableBoard` set as `boardNowPlaying`; (2) the bound session must be `board_sessions.is_public = true` and `status = 'active'`. Gate 2 deliberately widens `is_public`'s meaning from "appears in discovery" to "queue observable on public displays" (user-approved; documented in the SDL). Both gates are viewer-independent — a logged-in viewer of a private board also gets `null`.
- **Redaction is total**: preview items carry only climb-catalog display fields (`queueItemUuid, climbUuid, name, grade, gradeColor, frames, angle, setter`), constructed field-by-field (never spread) so new `ClimbQueueItem` fields can't leak. `addedBy`/`addedByUser`/`tickedBy` never leave the session boundary. `upNext` is capped at 10; `queueLength` is the uncapped total.
- **Board→session binding**: `commitBoardClimb` (the `reportBoardClimb` pipeline) writes the reverse key `board:{boardId}:session` alongside the existing `session:{id}:board`, same 12h proof-of-presence TTL, read via `pubsub.getBoardSession(boardId)`. When no live binding exists the resolvers fall back to the newest active public `board_sessions` row for the board (`board_id`, `last_activity DESC`). A live binding pointing at an **active** session decides the preview outright: public → its queue, private → null (it never falls through past an active private session — that would surface a different session's queue while a private one holds the wall). A binding pointing at an **ended/deleted** session is treated as stale (bindings are TTL'd, never cleared on session end) and falls through to the DB fallback, so a wall hand-off to a new session doesn't blank kiosks until the new session's first send. Redis-less single-instance deployments use an in-memory binding fallback in `BoardPresenceStore`.
- **Live channel**: new pub/sub domain on prefix `boardsesh:board-queue:` (no overlap with `boardsesh:board:`). Each event is a full snapshot (latest wins — no deltas, no replay); the subscription eagerly subscribes, then yields the query-path snapshot as a seed.
- **Producer**: `registerBoardQueuePreviewHook()` (wired in `server.ts`, unregistered in `shutdownServices` so pending debounce timers can't fire during teardown) listens on the queue-event hook registry — `pubsub.setQueueEventHook` was converted to a multi-hook `addQueueEventHook(hook): unregister`, so the APNs Live Activity hook and this producer coexist. On each queue event (skipping `PlaybackStateChanged`) it debounces ~250 ms per session (trailing), re-verifies the reverse binding still points at the emitting session (a superseded session must not clobber the wall's preview), applies both gates, and publishes the redacted snapshot. Publisher-side hook semantics are correct here because the board-queue channel itself Redis-fans-out to every instance's subscribers.
- **Seed on first bind**: the producer only fires on queue events, but the binding itself is created by `reportBoardClimb` — so after the first wall report of a session, kiosks would otherwise see nothing until the next queue mutation. `commitBoardClimb` therefore reports `sessionBindingChanged` (SET..GET on the reverse key; in-memory diff in the Redis-less fallback), and `reportBoardClimb` fires a one-off `publishBoardQueuePreviewForSession` when a send just bound a new session to the wall (first bind or a session hand-off). Same gates + superseded-binding re-check as every producer publish; fire-and-forget; publisher-instance-only.
- **Tombstone on session end**: the producer only re-gates on queue events, so a session that stops being previewable without a queue mutation would leave its last snapshot on kiosks indefinitely. Every session-end path (`RoomManager.endSession` behind the explicit `endSession` mutation, and the inactivity sweep) therefore calls `publishBoardQueuePreviewTombstoneForSession(sessionId)`, which publishes an **empty** preview (`current: null, upNext: [], queueLength: 0`) — but only while the board's reverse binding still points at that session (a superseded session must not clobber the new session's preview), only for anon-readable boards, and only when the session genuinely is no longer publicly previewable. There is currently no mutation that flips `board_sessions.is_public` after creation; if one is added it must call the same tombstone when flipping to private.

### Live comp snapshot (gym comps)

A gym comp's kiosk and phones follow one board, like the queue preview, but on their own channels and resolvers so nothing joins the `BoardPresenceEvent` union. Product rules (what a snapshot holds, who may read it, which comp a board shows) are in `docs/product/gym-comps.md`, "Live snapshot". Code: `packages/backend/src/graphql/resolvers/comps/live-*.ts` and `packages/backend/src/pubsub/comp-live-channel.ts`.

- **Two streams.** `boardComp(boardUuid)` (query and subscription, auth-optional) carries the public snapshot. `compLive(compUuid)` (subscription) carries the same snapshot with every screen name, for the comp's hosts and judges only. Each has its own pub/sub prefix: `boardsesh:board-comp:{boardUuid}` and `boardsesh:comp-staff:{compUuid}`, so a staff copy never travels on a board channel.
- **Full snapshot per event.** Latest wins: no deltas, no replay. Each subscription eagerly subscribes, then yields a seed snapshot it reads itself, so a publish during setup queues instead of being lost.
- **Producer.** There is no hook: the comp resolvers publish after their own commit. `notifyCompChanged(compId)` (`live-publish.ts`) runs after every control move, accepted score batch, setup write (check-ins, no-shows and late entries included) and every category the stale sweep ends. It reads the comp once, publishes the staff snapshot, drops the board's cached `boardUpcomingComp` entry, and publishes the public snapshot of whatever comp the board now shows, or null when it shows none. Inside a delegated transaction it waits for the commit (`deferDatabaseEffect`). A failed publish is logged and never fails the write.
- **Per-event recheck.** Before yielding each event, `boardComp` checks the flag, the board's no-link readability and the comp's gym for this viewer; `compLive` checks the flag and the viewer's comp role. Losing access yields null and ends the stream. A comp at a gym the viewer cannot see reads as null without ending it. `serverTime` is stamped again as each copy leaves, for the screen's clock offset.
- **Cross-instance.** One `subscriber.on('message')` listener per Redis subscriber routes both prefixes; the envelope carries the publishing instance's id so an instance never delivers its own publish twice. Redis is required when the main pubsub's `initialize()` connected it at startup (`pubsub.isRedisRequired()`); subscribing during an outage then throws "Redis is required but not connected", exactly as `boardQueuePreview` does, while publishing still reaches local subscribers. Tests bring it up with `pubsub.initialize()` in `beforeAll`, like the queue-preview tests.
- **Kiosk consumer.** The web kiosk opens one `boardComp` subscription per distinct board on the presence hub's anonymous client (`kiosk/comp/kiosk-comp-subscription.ts`), so a TV still holds one socket. Because publishes follow writes only, it subscribes again every 15 minutes while its board shows no running comp, to pick up the server's 24-hour and 12-hour windows. Retry and display rules: `docs/product/gym-comps.md`, "On the kiosk".

---

## Backend URL Resolution

The WebSocket backend URL is resolved at runtime by `packages/web/app/lib/backend-url.ts` rather than relying solely on the build-time `NEXT_PUBLIC_WS_URL` environment variable. This is necessary because production and branch deploy previews can serve a build whose baked fallback is missing or points at local development.

### Preview Domain Pattern

Branch deploy previews use per-PR subdomains:

| Service      | Domain pattern                 | Example (PR #42)              |
| ------------ | ------------------------------ | ----------------------------- |
| Web frontend | `{N}.preview.boardsesh.com`    | `42.preview.boardsesh.com`    |
| WS backend   | `{N}.ws.preview.boardsesh.com` | `42.ws.preview.boardsesh.com` |

The runtime resolver maps the frontend hostname to the backend:

```
42.preview.boardsesh.com  →  wss://42.ws.preview.boardsesh.com/graphql
```

### Client-Side Resolution Order

`getBackendWsUrl()` checks these sources in order and returns the first match:

1. **Host-derived URL** -- if the page hostname is `boardsesh.com` / `www.boardsesh.com` or matches `{N}.preview.boardsesh.com`, the backend URL is derived automatically. No build-time config needed.
2. **`NEXT_PUBLIC_WS_URL` build-time fallback** -- the standard env var baked into the Next.js client bundle at build time. Used for any hostname that doesn't match a known pattern.

On the server side (SSR), only the build-time env var is used.

### Preview Deploy Infrastructure

Branch deploys are dormant until #5012 and #5132 restore them. The routing to
the per-PR containers and the restoration plan live in
[branch-deploys.md](../operations/branch-deploys.md).

### Local dev: WSS via Tailscale cert

`vp run dev` will provision a TLS cert for your Tailscale hostname (one-time, via `tailscale cert`) and start both the Next.js web server and the backend over HTTPS/WSS. That lets real phones on your tailnet hit the dev backend in a secure context — required for shake-to-feedback (DeviceMotion), Web Bluetooth, clipboard, etc.

- Cert cache: `$XDG_CACHE_HOME/boardsesh-dev-certs/<host>.{crt,key}` (fallback `~/.cache/...`), refreshed after 24h.
- Backend flip: `packages/backend/src/server.ts` reads `DEV_HTTPS_CERT_FILE` / `DEV_HTTPS_KEY_FILE` and, when both are present, uses `https.createServer(...)` so WS upgrades ride `wss://` on the same server.
- Web flip: the orchestrator sets the same env vars + `TAILSCALE_HOSTNAME` for the web dev script, which switches `NEXT_PUBLIC_WS_URL` / `NEXTAUTH_URL` / `BASE_URL` to `https://` / `wss://` and passes `--experimental-https --experimental-https-cert --experimental-https-key` to `next dev`.
- Fallback: any failure (Tailscale not installed, not logged in, tailnet missing the HTTPS Certificates feature, operator-permission denied) prints a targeted hint and continues on plain HTTP, so non-Tailscale devs are unaffected. Prod/branch-preview flow above is unchanged.

---

## Session Management

### Session Lifecycle States

```
                    ┌─────────────────────────────────────┐
                    │              Created                │
                    │  - Optional: goal, color, boardIds │
                    │  - Optional: isPermanent flag      │
                    │  - startedAt set on creation       │
                    └──────────────┬──────────────────────┘
                                   │ First user joins
                                   ▼
    ┌──────────────────────────────────────────────┐
    │                   ACTIVE                     │
    │  - Users connected                           │
    │  - Real-time sync enabled                    │
    │  - Redis cache hot                           │
    │  - In-memory session state                   │
    └──────┬───────────────────────┬───────────────┘
           │ Last participant      │ Participant calls endSession
           │ leaves/expires        │
           ▼                       ▼
    ┌──────────────────────────┐   ┌──────────────────────────────┐
    │   GRACE PERIOD (60s)     │   │     ENDED (explicit)         │
    │  - No connected users    │   │  - endedAt set               │
    │  - In-memory state       │   │  - Summary generated         │
    │    retained              │   │  - SessionEnded event sent   │
    │  - Redis session kept    │   │  - Removed from Redis        │
    │  - Postgres row not ended│   │  - Postgres record kept      │
    └────────┬──────┬──────────┘   └──────────────────────────────┘
             │      │ 60s expires
             │      ▼
             │   ┌──────────────────────────────┐
             │   │      WARM (Redis only)       │
             │   │  - In-memory state deleted   │
             │   │  - Redis cache retained (4h) │
             │   │  - Rejoin restores from      │
             │   │    Redis back into memory    │
             │   └──────────┬───────────────────┘
             │              │ Redis TTL expires
             │              ▼
             │   ┌──────────────────────────────┐
             │   │    DORMANT (Postgres only)   │
             │   │  - Redis entry expired       │
             │   │  - Postgres row still active │
             │   │  - Rejoin restores from      │
             │   │    Postgres while status     │
             │   │    is not 'ended'            │
             │   └──────────────────────────────┘
             │
             │ User rejoins within grace
             ▼
    ┌────────────────────┐
    │  Back to ACTIVE    │
    │  (no restoration   │
    │   needed)          │
    └────────────────────┘
```

**Grace Period:** When the last socket on a backend instance drops unexpectedly, the instance enters a 60-second grace period where in-memory state and pending queue writes are preserved. An **authenticated** participant is marked `RECONNECTING`, not removed; if a client reconnects within this window (common during network flaps or page refreshes) the same session-scoped `participantId` is marked `CONNECTED` and the session is instantly available without the expensive lock + Redis/Postgres restoration cycle. An **anonymous** participant (`participantId = connectionId`) can't be resumed on reconnect, so it is removed immediately on disconnect rather than parked — see the Grace Window note above. The grace period duration is controlled by `SESSION_GRACE_PERIOD_MS` in `RoomManager`.

Explicit UI actions still leave or end sessions immediately: `leaveSession` removes the participant and emits `UserLeft`; `endSession` is restricted to the session creator or current leader. Passive WebSocket disconnects emit `UserPresenceChanged` first and only emit `UserLeft` if the reconnect timer expires.

#### Leave vs. end on the client (#3502)

Both platforms expose leave and end as distinct actions. Which one a surface _leads with_ is a client concern — the server authorizes each independently.

The subtlety: **one signed-in climber on two devices is a single participant.** `joinSession` resolves `participantId = HMAC(sessionId, userId)` for signed-in users, otherwise `connectionId` (`room-manager/client-lifecycle.ts`), so two phones share one participant entry and one roster row. Every roster-derived signal is therefore participant-scoped and structurally cannot see the second device:

- `SessionUser.isLeader` is the OR of leadership across a participant's connections (`upsertLocalParticipant` keeps it sticky-true) — that roster row stays participant-scoped by design, so it still can't tell a second device apart from the leader's device. The top-level, connection-scoped `isLeader` the `SessionRosterSnapshot` branch in `@boardsesh/queue-runtime` hands back is no longer overwritten from that row for signed-in users (#3952) — it only re-derives from the snapshot when the connection is anonymous (`participantId === clientId`); authenticated connections keep relying on the JOIN response and `LeaderChanged`. **Still do not build device-level UI on the roster's `SessionUser.isLeader`** — use device provenance / the JOIN response instead.
- `LocalSessionParticipant.connectionIds` (and its Redis equivalent) does distinguish connections, but is deliberately not exposed over GraphQL. It answers "how many sockets does this human hold right now", which flaps with screen locks and reconnects — and a stale value degrades toward offering the _destructive_ action.

Mobile instead keys the **emphasis** on device provenance (`session-store.ts` records the id of the session this device created) and the **availability** of End on `Session.createdByUserId` (member-only; redacted for the non-member preview). Provenance decides which action leads, never which actions exist — so losing it to a reinstall costs a creator the End-first default and nothing else.

Mobile reads `createdByUserId` through its own `GET_SESSION_OWNER` document rather than as another field on `GET_SESSION`: that query also backs the join-by-link screen, and GraphQL validates whole documents, so a new-bundle/old-backend skew would otherwise break joining outright instead of just leaving ownership unknown.

If the grace period expires, the session is evicted from memory but remains restorable from Redis until the 4-hour TTL expires. After Redis TTL expiry, the session is still not ended; the next join restores it from Postgres as long as the durable row has not been explicitly marked `ended`.

**Multi-instance grace handling:** Because each instance tracks its own local clients, "the last user disconnected" is a per-instance event — another instance may still host active members. Before tearing down session state (cancelling pending Postgres writes, marking the session inactive in Redis), `leaveSession` in `room-manager/client-lifecycle.ts` queries `distributedState.getSessionMembers(sessionId)` and filters out the leaving connection. The dangerous side-effects (`writeScheduler.cancelPendingWrites`, `redisStore.markInactive`) only fire when no other instance has members. The local grace timer (memory cleanup for this instance's `sessionsMap`) still runs regardless. The filter relies on the invariant that `SessionUser.id` returned by `getSessionMembers` is the connection ID (see `distributed-state/session-ops.ts:181`); the regression test `leave-session-multi-instance.test.ts` pins this.

### Session Properties

Sessions support the following configurable properties set at creation time:

| Property      | Type      | Description                                                                            |
| ------------- | --------- | -------------------------------------------------------------------------------------- |
| `goal`        | `String?` | Free-text session goal (max 500 chars), displayed in the session header                |
| `color`       | `String?` | Hex color code for multi-session display (e.g., `#FF5722`)                             |
| `isPermanent` | `Boolean` | Optional flag for long-lived kiosk-style sessions, persisted with the session metadata |
| `isPublic`    | `Boolean` | Whether strangers see it in live listings and kiosk previews (default: true; see below) |
| `boardIds`    | `[Int]?`  | Multi-board support — links session to specific boards within a gym                    |

### Session Ending and Summaries

Sessions end one of two ways: an explicit `endSession` call from a client, or the backend's inactivity sweep (see below). Last-user disconnects, grace-period expiry, and Redis TTL expiry do not mark a session as ended; they only evict hot state and force later restoration from Redis or Postgres.

When a session ends via `endSession`:

- `endedAt` timestamp is recorded in Postgres
- A `SessionEnded` event is broadcast to all connected clients
- A `SessionSummary` is generated and returned to the caller

#### Inactivity sweep (auto-finish)

`RoomManager.initialize()` starts a background interval (`INACTIVITY_SWEEP_INTERVAL_MS`, currently 1 minute) that calls `endStaleInactiveSessions(INACTIVITY_THRESHOLD_MS)` from `session-discovery.ts`. The sweep marks every session where `status='active' AND isPermanent=false AND lastActivity < NOW() - 1 hour` as `status='ended'` and stamps `endedAt`. Permanent sessions are exempt. The sweep does no Redis or `WriteScheduler` cleanup — by definition no clients are connected (otherwise `lastActivity` would have been refreshed via the debounced queue-write path), so there's no hot state to evict.

In multi-instance deploys the sweep wraps its `UPDATE` in a Postgres transaction-scoped advisory lock (`pg_try_advisory_xact_lock`) so only one instance runs the work per tick — losers see `locked=false` and return 0. The lock is a fan-out optimisation, not a correctness requirement (the `UPDATE` predicate is idempotent). Lock-key numbering convention: app-level advisory locks in the backend live in the reserved range `19550000–19559999` (seeded from issue #1955); `INACTIVITY_SWEEP_LOCK_KEY = 19551850` is the only slot in use today. New advisory locks should pick another unused integer in that range and document what they're for next to the constant.

Because the sweep mutates rows asynchronously to any connected clients, no `SessionEnded` broadcast is emitted. Instead, the client surfaces it lazily on the next app open:

1. `useQueueStorage.restoreState` waits for `useWsAuthToken` to resolve, then runs a pre-flight `GET_SESSION_SUMMARY` query against the persisted session.
2. If the response's `summary.endedAt` is truthy, `ACTIVE_SESSION_KEY` is cleared from IndexedDB and `setAutoFinishedSummary` opens the root `SessionSummaryDialog` in `autoFinished` mode.
3. The dialog title becomes "Session Finished"; HealthKit auto-sync and the save button behave the same as a manually-ended session — the workout happened regardless of how it was closed.

**Session Summary** includes:

- Total sends and attempts across all participants
- Grade distribution (sends grouped by difficulty grade)
- Hardest climb sent (with climb name and grade)
- Per-participant stats (sends, attempts, display name, avatar)
- Session duration (calculated from `startedAt` to `endedAt`)
- Session goal (if set)

The frontend displays the summary in a dialog when the session ends, and optionally as a feed item in the activity feed.

### Cold-Start Status Check (`sessionStatus`)

The mobile app persists the active session id (expo-secure-store) and tries to restore it on cold start. Before rejoining it must tell two states apart that look identical to the presence-gated `session` query: an **ended** session (drop the stored id) and a **dormant-but-active** one in the WARM or DORMANT lifecycle states above (restore it). `session` returns null for any empty roster, so it can't make that call — and blindly sending `JOIN_SESSION` against an ended id recreates the room as an empty zombie (#2683).

The `sessionStatus(sessionId)` query exists solely for this disambiguation:

- It is a plain SELECT of the durable `board_sessions` row on the primary — no Redis, no room-manager involvement, so it can never resurrect hot state. Not the read replica: mobile reads it before the first join, one round trip after `createSession` commits, and a `null` there ends the session. It returns the two-value `SessionStatus` enum directly (`active` | `ended`), or `null` for an unknown id.
- The resolver owns the ended-ness reading: a row is `ended` when `status = 'ended'` **or** `endedAt` is set (insurance against a manually skewed row — both writers set the two together). Everything else reads as `active`, including the `'inactive'` value the legacy DB CHECK from backend migration `0005_session_status_tracking.sql` still permits but nothing has ever written (presence moved to Redis) — a dormant row is the restore-safe case this query exists to preserve.
- It requires no auth by design: it exposes only existence + ended-state, and auth may not be restored yet at cold start. This is also why mobile can't reuse the web flow described above — the `GET_SESSION_SUMMARY` pre-flight requires an authenticated caller.
- Client behaviour (`packages/mobile/src/lib/boards/session-restore-board.ts`, read on cold start by `use-queue-persistence.ts` and before every ordinary join by `queue-provider.tsx`): mobile sends it beside `sessionRestoreBoardPath`. `ended` or `null` → clear the stored id. `active` with a board this account may see → rejoin with that board as `expectedBoardPath`. On cold start, `active` with no visible board, or a server error → keep the stored id, bring the solo queue back and keep saving it; before a join, either one refuses the join. No answer (offline) → keep both and retry on reconnect.

### Invite Preview (`sessionInvitePreview`)

A session invite is a link, `https://www.boardsesh.com/join/{sessionId}`. A phone with the app opens the app's join screen for it. Everyone else lands on the www page, which has to say whose session it is and where to someone with no account. Neither existing query can do that: `session` returns null whenever the live roster is empty and knows nothing about the gym, and `sessionStatus` carries no detail.

`sessionInvitePreview(sessionId)` (`resolvers/sessions/invite-preview.ts`, #6004) answers both callers:

- **No auth, rate limited** (60 a minute under its own operation name). The app is limited per caller. www renders the invite page on the server, so every page view there shares the web server's address and one bucket; the page treats a refusal as "could not load" and still shows the store buttons.
- **State**, a four-value enum: `live` (running, someone connected), `dormant` (running, nobody connected: the host's phone is asleep or offline, and the session is still joinable), `ended`, and `not_found`. The preview reads lifecycle fields from the primary database, just like `sessionStatus`. For active sessions, `isPermanent` tells the app whether to show its temporary session privacy notice. Presence is read only as a count. An inferred session (rebuilt from tick timing, no board path) is `not_found`: nobody started it and nobody can join it.
- **What an authorized anonymous link holder learns**: the host's display name only when their account and anonymity settings allow it on this session's board (the profile name, then the account name, never a value shaped like an email address), the board path projected by the same rule as `session` (a hidden named board becomes geometry) (withheld when it points at a spray wall an anonymous visitor cannot read), the board's name only when its current audience permits anonymous discovery, it is not deleted and (for a spray wall) it is readable by an anonymous visitor, and the gym's name only when the board passes that test and the gym itself is public and not deleted; a public gym remains visible when the board hides its own location. No roster, no participant count, no queue, no user, board or gym ids. An `ended` or `not_found` session returns the state alone.
- **The session's audience gates the invite.** An invite-only URL does not grant host approval: anonymous previews outside the session's audience return `not_found` without metadata or a presence lookup. Legacy-private sessions are Unlisted and still open by invite. A hidden board does not hide a public session; its name and gym are redacted and a named path becomes geometry. Spray wall paths additionally require anonymous wall access.
- The answer never depends on who is asking. A member who needs more has `session`.

Client behaviour:

- **www** (`packages/web/app/(site)/join/[sessionId]/`): a server-rendered page with the host, board, gym, both store buttons and plain messages for an ended or missing session. A backend failure renders the invite without details, never "not found". Every branch is `noindex, follow`.
- **Mobile** (`useSessionPreview(sessionId, { inviteFallback: true })`): the join screen still reads `session` first, for the roster. When that returns null it asks `sessionInvitePreview`, so a dormant session shows a join card ("nobody connected right now") and an ended one says it has ended. When the anonymous preview withholds a session or board, the signed-in app also checks `sessionRestoreBoardPath` and `sessionStatus`. Only an active session with authorized geometry can be joined through that fallback. A backend older than the query rejects the unknown field; the client handles only that compatibility error as not-found. Network, rate-limit and backend failures show the retry screen.

Pinned by `packages/backend/src/__tests__/session-invite-preview.test.ts` (real rows, mocked presence).

### Session Query Membership Gate (`session`)

The `session(sessionId)` query first enforces resource access, then splits its payload by participation:

- **Members** get the full payload: queue state, roster, `lastConnectedBoardSerial`, metadata. Membership is resolved by `isSessionMember` (`resolvers/shared/helpers.ts`) — a **single-shot, non-throwing** check, unlike the retrying `requireSessionMember` used by mutations/subscriptions. It short-circuits through: the connection's local context → `distributedState.isConnectionInSession` (cross-instance WS) → a durable `board_session_participants` row when `ctx.userId` is set (primary DB, same predicate as the widget guard). The durable fallback exists because HTTP GraphQL requests are stateless — each gets a fresh `http-<uuid>` connectionId (`yoga.ts`), so connection-based checks can never match an HTTP caller.
- **Authorized non-members** get a preview with viewer-filtered roster identities, `queueState: null`, `lastConnectedBoardSerial: null`, and `isLeader: false`. Viewers outside the resource audience get `null`; possession of an invite-only URL does not bypass host approval.

The compat matrix is pinned by `packages/backend/src/__tests__/session-query-gate.test.ts`.

### Live sessions (`followedLiveSessions` / `boardLiveSessions`)

Two queries list sessions happening right now: Home's "Your crew now" rail (`followedLiveSessions(boardUuid, limit)`, signed-in only, limit 10 by default and 20 at most) and a board's presence sheet (`boardLiveSessions(boardId)`). Both run one pipeline in `services/live-sessions.ts`; tests are in `live-sessions.test.ts`.

**Candidates.** Drizzle selects light metadata in batches of 50: `origin = 'explicit'`, `status = 'active'`, `endedAt IS NULL`, `lastActivity` within a fixed 4-hour lookback. The SQL arm filters narrow the scan; the shared board resolver then checks each batch before board-arm rows count toward the 50-candidate cap. A historical tick on a wall cannot consume a slot when the primary board, named path, live binding or newest tick places the session elsewhere. Exact SQL social-arm matches still count regardless of the board. Pages use the full PostgreSQL `(last_activity, id)` cursor and deduplicate session IDs. The scan is bounded by the active candidate set in that lookback; liveness, rosters and profile enrichment only see the retained candidates:

- social arm (Home only): the viewer or someone they follow created the session, or has a `board_session_participants` row in it. A row only counts when its `joined_at` falls inside the same 4-hour window. Participant rows are never deleted, so without that limit sessions they left long ago could fill the 50-row cap;
- board arm: the session points at a followed board, the `boardUuid` board, or `boardId` through any source in the resolution order below. A followed or selected spray wall only counts while the viewer can still read it, so a wall that goes private or is hidden by an admin stops listing sessions for anyone but its owner;
- visibility: the session's own resource policy under the no-link rule, so an unlisted session (a legacy private one) is listed only for its host and the people who joined it (an approved grant, or for a session with no policy row any `board_session_participants` row). Its boards never hide the session; they only decide whether the card names its board (below). Durable membership never overrides an explicit revocation.

**Liveness.** `roomManager.getSessionConnectionLiveness` (`room-manager/session-liveness.ts`, whose signals `findNearbySessions` reads too) reads live connection counts and Redis key existence for every candidate, without touching a roster. A session stays when it has at least 1 live connection, or when `lastActivity` is under 20 minutes old and its Redis session key still exists. `nearbySessions` applies no 20-minute limit. Rosters (`getSessionUsers`) are read only for the sessions that pass this check, and on the board sheet only for sessions on that board. `participantCount` is the roster length.

**Membership and reasons.** `viewerIsMember` means the viewer created the session or is on the live roster. Participant rows are permanent, so the live roster decides: a followed climber who left no longer lists the session (`FOLLOWING_USER`), and a private session drops out for a viewer who left it. `FOLLOWED_BOARD` and `SELECTED_BOARD` come from the resolved board. Home also lists the viewer's own live sessions with no reason. Sort: member first, then sessions with followed climbers on the roster, then bigger rosters, then newest `lastActivity`.

**Board resolution** (`resolveSessionBoards` in `services/session-board.ts`), first hit wins. The roster, queue, host, Live Activity, nearby discovery and session detail of the session a card opens use the same board, so the card can never place a session somewhere its own screens don't (see `docs/product/privacy.md`, "Anonymous on boards they don't own"):

1. `board_sessions.board_id`, its durable primary board, updated by an authorized wall move;
2. the board the path names: `/b/<slug>/<angle>` matched to `user_boards.slug`, or a legacy `/spray/<layout>/…` matched to its spray wall;
3. the Redis session→board binding written by `commitBoardClimb` when a climb is lit;
4. newest `boardsesh_ticks.board_id` on a board the tick's author does not own (a config-path send is filed under the author's own board of that config, which says nothing about the wall);

A catalogue configuration identifies a layout shared by many physical walls. Owning or following a matching board does not place a session there. An unresolved session stays unplaced, and opted-in climbers stay anonymous to other accounts.

Steps 1–2 use at most two parallel queries. Redis is asked only about sessions they leave unresolved; a failed read leaves that session unresolved rather than guessing from ticks. The newest-tick query covers what Redis leaves. Historical `board_climb_events` do not place the current session.

A `SessionBoardPathChanged` event that moves the wall refreshes projected session identities on the existing session channel. Subscribers receive `UserPresenceChanged` deltas before the destination and a `SessionRosterSnapshot`; queue subscribers reproject through the existing same-sequence `FullSync` path. An angle-only change is published with the server-only `wallChanged: false` and forwards just the path. A lit climb that rebinds a session with no primary board, or a newer send that moves it, publishes the same event with `pathUnchanged: true`: subscribers re-project and forward no path event. Both subscriptions release their additional listeners on cancellation or setup failure. Wall moves broadcast no privacy invalidation.

**What a card shows.** `board` is null unless the board is not deleted and is public or system-shared (`isRowAnonReadable`) or owned by the viewer. On top of that:

- an unlisted board is only named to a viewer who already holds it: they follow it, selected it, or are on its `boardLiveSessions` sheet;
- a spray wall has to pass its own read rule;
- `gymName` follows the board's location policy (`canViewResourceLocation`), unless the viewer owns it.

A private board's name never leaves the server. `boardType` and `angle` come from the board path, then the board row. `sendCount`, `flashCount` and `hardestSendGrade` come from one grouped ticks query that ranks sends the same way as the session feed. The grade uses the board's own grade name, for the logged difficulty or else the consensus grade (`difficultyNameWithFallbackExpr`), and only falls back to the shared labels when the board has no row for that grade. `currentClimb` goes through the board queue preview redaction (`toBoardQueuePreviewItem`). Only public sessions with a known board type that is not spray get one. `boardLiveSessions` uses the same gate as `boardHistory`: anonymous callers only reach public or system-shared boards, and a private board is masked as NOT_FOUND.

**Account, session and board privacy.** Session audiences are `public`, `unlisted` ("Anyone with the link"), `followers` and `invite_only`; settings also support owner-only history. A private account defaults new sessions to followers. Both HTTP creation and first WebSocket joins persist the session and its resource policy before publishing presence. A guessed or forwarded Invite-only link (or a Followers link, for someone who doesn't follow the host) opens the approval request flow, never membership; an Unlisted link joins.

The legacy `isPublic: false` (old clients, and `board_sessions.is_public = false` without a policy row) means `unlisted`: the session leaves live listings, nearby discovery and kiosk previews, and its invite link still joins. Only an explicit `invite_only` audience asks for host approval.

Access is checked independently of participation. Approved session access does not reveal a private account's identity, and lacking session access does not hide one: a participant's identity and ticks follow that participant's account (self, public, or an approved account follower) unless the author explicitly publishes the item. The session's name, notes and roster follow the session's audience. Authenticated protocol participant IDs are stable HMACs scoped to one session; they are not profile IDs. Raw user IDs are retained internally for authorization and tick attribution.

`resource_privacy` and account-bound `resource_grants` govern direct lookups, feeds, joins, summaries, queue/roster subscriptions and widget writes. Explicit revocations outrank old participation. Legacy sessions without an override preserve durable participants; their first settings change converts those participants to grants without overwriting revocations. Attached boards never limit session access; a viewer who cannot see a board sees the session without that board's name, gym or place. A session link is not a capability for an unlisted board.

Named and spray paths bind their board on initial creation. A board switch updates the path and primary board atomically, retaining previous boards as location constraints for earlier activity. Legacy path-only sessions use the same location check before nearby discovery; a board that no longer resolves or was deleted withholds nothing. Deleting a board owner's account retains scrubbed, inaccessible board records so another climber's existing ticks and session references cannot become public through a removed foreign key.

Board audiences add `unlisted`, which is readable by UUID but excluded from discovery. A board's `resource_grants` come from three places: the owner's name invite, an owner approving an access request, and a Followers or Invite-only board's share link (`redeemBoardShareLink`), which writes an approved grant with `invited_by` set to the owner. A link join only adds access, and the joiner's app refreshes after its own mutation. See [Sharing a board](../product/privacy.md#sharing-a-board). Home boards default private with hidden location. Location has its own audience; board follows and Bluetooth configuration resolution grant no private access. Spray-wall changes share the existing photo copy/deletion and feed-retraction transaction.

Privacy changes are not broadcast, between instances or to clients ([#6406](https://github.com/boardsesh/boardsesh/issues/6406)). Every live stream rechecks access on each event it delivers and ends when the viewer has lost access, so a quiet stream whose access was revoked ends at its next event. Names already shown stay until a reconnect or a wall move re-sends the redacted roster and queue. Public board queue previews are re-derived or cleared at once when their wall or session becomes private, through `notifyResourcePrivacyChanged` and the other kiosk tombstone paths listed in `docs/product/privacy.md`. The `privacyChanged` subscription sends one event on subscribe for app bundles from before 2026-10-12, then stays open with nothing more to send. Neither the app nor the website listens to it.

Ticks remain in total counts, grade distributions and board history. Identifiable per-person statistics include only ticks visible to that viewer. Board-history attribution records session provenance; legacy unscoped rows are anonymous except to their author. Hidden climb content becomes an empty display placeholder, preserving chronology. Climb content is hidden only for a draft (to anyone but its owner), an unlisted climb (in kiosk previews, live-session cards and Live Activity pushes, to anyone but its owner) and a climb on a spray wall the viewer cannot see; a published, listed climb shows to everyone whoever set it, and its setter's account privacy never redacts it. Inferred-session splits retain source policy/grants; merges intersect audiences and grants, carrying revocations forward. Absorption into another explicit session conservatively makes restricted moved ticks owner-only until their author republishes them.

### Multi-Board Sessions

Sessions can be linked to multiple boards within the same gym via the `sessionBoards` junction table. This is validated at creation time:

- All `boardIds` must exist in the `userBoards` table
- All boards must belong to the same gym (different gyms are rejected)

### Leader Election

Leader state is retained for compatibility and UI flags, and it is an authorization boundary for ending sessions over WebSocket: `endSession` requires the caller to be the session creator or the current leader. HTTP callers must be the authenticated session creator.

Leader election uses Redis-backed atomic operations for consistency across instances:

**Single Instance Mode:**

- First client to join becomes leader
- On leader disconnect, earliest connected client is elected

**Multi-Instance Mode (Distributed):**

- Uses Lua scripts for atomic leader election
- Leader stored in Redis: `boardsesh:session:{id}:leader`
- Consistent across all backend instances

```mermaid
sequenceDiagram
    participant U1 as User 1 (Leader)
    participant U2 as User 2 (Instance 2)
    participant RM as RoomManager
    participant DS as DistributedState
    participant R as Redis
    participant PS as PubSub

    Note over U1,PS: User 1 is current leader

    U1->>RM: passive disconnect()
    RM->>DS: removeConnection(connectionId, electNewLeader=true)
    DS->>R: Execute ELECT_NEW_LEADER Lua script
    R->>R: Find earliest connected member
    R->>R: SET leader key atomically
    R-->>DS: newLeaderId = U2 connection ID
    DS-->>RM: {newLeaderId, newLeaderParticipantId}
    RM->>PS: publishSessionEvent(LeaderChanged)
    PS->>U2: LeaderChanged{leaderId: U2 participant ID, leaderConnectionId: U2 connection ID}

    Note over U2: User 2 is now leader (on Instance 2)
```

**Lua Script Atomicity:**

```lua
-- ELECT_NEW_LEADER_SCRIPT
-- Gets all session members, filters out leaving connection
-- Sorts by connectedAt, picks earliest
-- Atomically sets new leader
```

### Always-live wall control (the lightbulb)

Group sessions are **always-live**. There is no driver role and no preview-only gating: any session participant who changes the current climb or navigates the queue immediately updates the shared queue for everyone, and whoever holds a BLE connection relays that climb to the board — exactly like solo. `setCurrentClimb` / `navigateToQueueItem` broadcast `CurrentClimbChanged` to every member with no authority check. (The driver-role **behavior** and the `boardsesh:session:{id}:driver` Redis key were removed. Workstream B7 — reduced variant, 2026-07 — deleted the `takeControl` / `releaseControl` mutations outright. They were not pure no-ops: `takeControl` with a `climb` argument still propagated that climb via `setCurrentClimbAndPublish`, and stale bundles' party-mode lightbulb press routed through it. A stale client calling either now gets an unknown-mutation error: the go-live gesture degrades (the client's catch handler rolls back and resyncs) while everything else on that bundle keeps working. That degradation is an accepted, telemetry-bounded trade-off — the affected cohort is a shrinking stale-bundle tail whose fix is one app open (OTA). `Session.driverParticipantId` and the `DriverChanged` event stay as `@deprecated` shims for now — telemetry found a real tail of stale mobile JS bundles whose `JoinSession`/`sessionUpdates` documents still select/fragment on them, and whole-document GraphQL validation means removing those would break join or the whole subscription for those clients. Re-check via last-14d Session Joined/Started events grouped by `$app_build` + `ota_is_embedded`; remove once pre-2026-06-15 builds are ≈ 0.)

The "lightbulb" is no longer a driver claim. It is a **send / re-assert** affordance: pressing it re-sends the current climb to the board (connecting first if needed). Lit means our session's climb is confirmed on the wall; unlit means the relay dropped and we don't know that the board still shows our climb.

- **`WallConfirmedClimb` turns the lightbulb on.** When any phone successfully delivers a climb to the board over BLE it calls `confirmClimbOnWall`, and the backend broadcasts `WallConfirmedClimb` to every member. The original lightbulb model — a driver/preview-only claim — was retired in 2026-06; group sessions are always-live.
- **`WallDisconnected` turns the lightbulb off.** When the device relaying the climb drops its BLE link, it calls `reportWallDisconnect(): Session!`, which publishes a session-scoped `WallDisconnected { disconnectedByParticipantId: ID }` event. As a crash backstop, if that device's WebSocket closes without a clean disconnect, the room manager publishes `WallDisconnected { disconnectedByParticipantId: null }` on its behalf. Every member turns its lightbulb off on receipt.
- **The current climb is preserved.** `WallDisconnected` only flips the indicator — it never clears or changes the active climb. Pressing the lightbulb again re-asserts (re-sends) the current climb to the board.
- **`isLeader` is unaffected.** Leader stays a separate concept for `endSession` auth, the OG share-image headline, and presentation state; `LeaderChanged` still fires. Board-presence (`reportBoardClimb` / `reportBoardDisconnect` / `reportBoardClear` / `BoardConnectionChanged` / `BoardClimbCleared`) is a separate service and is also unaffected; `docs/boards/board-connection-holder.md` covers the clear.

### Session boardPath sync (angle sharing)

The Expo client uses `/b/{slug}/{angle}` for gym-linked boards and boards explicitly
marked `hasLeds: false`, including personal walls without a light kit. A joining
climber resolves that named board directly, preserving its UUID and capabilities.
Personal LED boards and older snapshots without the flag keep the positional
configuration path. Session creation, board switches, reconnects, and angle changes
all use `buildSessionBoardPath` so a later update preserves the wall identity.

The session's `boardPath` is the route string the host first joined / created on (`/{board}/{layout}/{size}/{sets}/{angle}/...`). Today the **angle** segment is the only piece that changes after creation — group-session feedback (tester quote: "the app seems to return to 40° as I navigate around") drove the move from "device-local angle" to "session-shared angle." The flow:

- **Mutation:** `setSessionBoardPath(boardPath: String!): Session!` accepts a full path, validates via `BoardPathSchema`, persists via `roomManager.updateSessionBoardPathIfChanged` (read-then-write, non-atomic — see the JSDoc in `session-discovery.ts` for the accepted contract), and publishes `SessionBoardPathChanged` only when the stored value actually moved (idempotent on no-op writes). Any participant may call — and in the always-live model any participant may change the climb too.
- **Optimistic-UI shape:** returns `Session!` for symmetry with `setSessionBoardSerial` and the other session mutations. The client's angle selector pushes the URL locally for instant feedback (`router.push(newPath)`) and then fires the mutation; the round-trip is best-effort, errors are swallowed.
- **Event:** `SessionBoardPathChanged { boardPath, changedByParticipantId }` fans out via `pubsub.publishSessionEvent` to every session subscriber. The `changedByParticipantId` lets the originating client suppress the echo (the local `router.push` already landed) — remote clients call `router.replace(newPath)` to follow. The replace (not push) is intentional: a remote-driven sync shouldn't add to the back-stack.
- **Client wiring:** `setSessionBoardPath` lives on `PersistentSessionApi` (`use-queue-mutations.ts`). The follow-up `router.replace` is wired in `BoardSessionBridge` — it subscribes to session events via `subscribeToSessionEvents`, filters on `__typename === 'SessionBoardPathChanged'`, and replaces the URL when the originator isn't the local participant. The existing pathname-watching effect in the bridge then re-activates `activeSession` with the new pathname, so `activeSession.boardPath` and downstream consumers (queue bridge angle, log paths) stay in sync.
- **Race contract:** the read-then-write helper trades atomicity for simplicity. Two concurrent angle taps can both publish (the client treats duplicate `router.replace` to the same URL as a no-op), and the realistic write pressure is one tap at a time per device. If a future caller can't tolerate double-publish, tighten to a single-statement CTE per the `session-discovery.ts` JSDoc.

### Session Update Events

`sessionUpdates(sessionId)` emits membership/lifecycle events and live stats updates.

| Event                     | When emitted                                                                                                                                                                         | Key fields                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UserJoined`              | A new participant joins the session                                                                                                                                                  | `user` with `connectionState`                                                                                                                                                               |
| `UserPresenceChanged`     | A known participant reconnects or drops                                                                                                                                              | `user` with `connectionState` (`CONNECTED` or `RECONNECTING`)                                                                                                                               |
| `UserLeft`                | A participant explicitly leaves or expires                                                                                                                                           | `userId`                                                                                                                                                                                    |
| `LeaderChanged`           | Leader election selects a new leader after explicit leave, passive disconnect, or stale-member cleanup                                                                               | `leaderId` is the stable `SessionUser.id`; `leaderConnectionId` is present for current-client connection checks                                                                             |
| `WallDisconnected`        | The device relaying the climb to the board drops its BLE link (`reportWallDisconnect`), or its WebSocket closes without a clean disconnect (room-manager crash backstop)             | `disconnectedByParticipantId` is the stable `SessionUser.id` of the device that dropped, or `null` for the crash backstop. Members turn the lightbulb off; the current climb is preserved   |
| `SessionBoardPathChanged` | Any participant changes the session's stored boardPath via the `setSessionBoardPath` mutation (today: angle changes through the angle selector — see "Session boardPath sync" below) | `boardPath` is the full route string (`/<board>/<layout>/<size>/<sets>/<angle>/...`); `changedByParticipantId` carries the originator so the sending client can echo-suppress its own event |
| `SessionEnded`            | Session is ended explicitly                                                                                                                                                          | `reason`, `newPath`                                                                                                                                                                         |
| `SessionStatsUpdated`     | A tick is saved for an active party session                                                                                                                                          | `totalSends`, `totalFlashes`, `totalAttempts`, `tickCount`, `participants`, `gradeDistribution`, `boardTypes`, `hardestGrade`, `durationMinutes`, `goal`, `ticks`                           |
| `SessionRestCadenceChanged` | Second on every subscribe (`isSnapshot: true`, even when the clock is off), unless its read fails twice; then on every applied `setSessionRestCadence` call, and as a snapshot when a phone's revision shows the store lost state (see "Crew rest clock" below) | `restCadence` (null = off), `revision`, `serverNow`, `isSnapshot`, `action`. Clients drop a revision at or below the one they hold, except a snapshot |

`SessionStatsUpdated` payloads include full `ticks` rows so clients can update charts and climbs/attempt lists without issuing an extra session detail refetch. On the client, `useEventProcessor` patches the `SESSION_DETAIL_QUERY_KEY(sessionId)` React Query cache entry directly with the new stats and ticks — there is no separate `liveSessionStats` merge layer, so any component subscribed via `useSessionDetail` re-renders from the updated cache automatically.

### Crew rest clock (#5382)

One rest clock per session, so every crew member's rest timer counts the same rest and the phone holding the board can advance the wall for everyone. The backend half shipped first and the mobile client followed once it was deployed (a new fragment on a type the deployed backend lacks fails the whole `sessionUpdates` subscription); "The mobile client" below covers the phone's side.

**Wire.** `setSessionRestCadence(input: SessionRestCadenceInput!): SetSessionRestCadencePayload!` (session from the WebSocket context) changes the clock; `SessionRestCadenceChanged` on `sessionUpdates` carries it. It is a `SessionEvent` member, never a `QueueEvent` (the queue channel is gated by sequence numbers and decoded by the native iOS socket) and never part of `JOIN_SESSION` (its recorded fixtures are keyed by document hash). The clock is nested under `restCadence` so its field names cannot collide with sibling union arms under `OverlappingFieldsCanBeMerged`.

| Action      | Reads                                 | Effect                                                                                                                                                                                                                                                               |
| ----------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARM`       | `config` (required), `elapsedMs`      | New running clock. Anchor = now − `elapsedMs`, or none (waiting for a tick) when it is omitted. `autoAdvanceOnce` comes from the config (see "Advance once" below). Records the caller as `setByParticipantId`.                                                                                                                           |
| `DISARM`    | —                                     | Clock off (`restCadence: null`). The revision keeps climbing.                                                                                                                                                                                                        |
| `CONFIGURE` | `config` (required), `anchor`, `elapsedMs` | Replaces the config of an armed clock. `anchor`: `KEEP` (default), `NOW` (now − `elapsedMs`, pause zeroed: an onTheMinute stage boundary) or `CLEAR` (wait for a tick: a tick/send stage boundary). A `KEEP` from onTheMinute onto afterTick moves the anchor up to `lastFiredBeatAt` (a paused clock's frozen rest shrinks by the same stretch), so the rest counts from the last advance; the grid's origin would put the first deadline under the spacing fence and strand the clock. `autoAdvanceOnce` comes from the config too, so a CONFIGURE without it clears a stored one. Records the caller as `setByParticipantId`.                    |
| `TICK`      | `tickStatus` (required), `tickQueueItemUuid`, `elapsedMs` | Records the last tick, unless the tick names no queue item or is history (logged more than 60 s before it landed; see "A tick from yesterday never moves the wall" below). afterTick re-anchors at now − `elapsedMs`, floored so it never starts earlier than the running rest or `lastFiredBeatAt` and never later than now (see "A backdated tick never shortens a rest" below), and resumes; onTheMinute only anchors a clock that has none, at the same floored instant. A historical tick on a paused afterTick clock, or one older than any rest on a waiting clock, changes nothing. `elapsedMs` is the tick's own age, capped at 4 h by the client.                                      |
| `FIRE`      | `expectedRevision` (required)         | The board holder's auto-advance. Refused unless the clock is running, auto-advancing, has a length and an anchor, and (under `tick`) holds a tick or (under `send`) a flash or send: a buggy phone can never walk the wall without one. Also refused unless a beat is inside its window (2 s before it to 5 s after it) and later than `lastFiredBeatAt`, and, under afterTick, at least one rest minus 3 s after it, or, under onTheMinute, at least 12 s after it (see "FIRE claims a beat once" below); `lastFiredBeatAt` becomes that beat. Then afterTick + `deadline` re-anchors at the later of now and the claimed deadline, onTheMinute keeps its beat, and afterTick + `tick`/`send` clears the anchor and the last tick so the next climb waits for its own. On a clock with `autoAdvanceOnce` the same write also turns `autoAdvance` off and the flag back to false (see "Advance once" below). `firedBeatAgoMs` is accepted and ignored. |
| `PAUSE`     | `pausedElapsedSeconds`                | Freezes the clock at the elapsed the server computes from its anchor, or the phone's `pausedElapsedSeconds` when that is smaller: a pause can freeze no more rest than the shared clock has run. A phone's own elapsed can predate an advance it has not heard of yet; frozen as sent, RESUME put the anchor and the fired beat back before that advance and the wall moved again (#6754 review: a FIRE at B, a PAUSE sent with 60 s at B + 0.5 s, RESUME at B + 5 s, and the FIRE at B + 5 s applied). With no anchor, the phone's figure stands. Refused on a paused clock.                                                                                                                                                             |
| `RESUME`    | —                                     | Anchor = now − frozen elapsed, and `lastFiredBeatAt` moves by the same amount as the anchor, so the beat fired just before a pause cannot be claimed again just after it. That shift is never negative (PAUSE's bound, and a clamp). Refused on a running clock.                                                              |
| `RESET`     | `isRunning`                           | Back to zero: running restarts now, paused waits for a tick. Clears the last tick, so a tick from before the reset no longer lets a `tick`/`send` clock advance, and keeps `lastFiredBeatAt`, as the phone's `resetRestTimer` keeps its fired deadline. `isRunning` defaults to the stored state.                         |

Bounds: `targetSeconds` is null (Off) or 10..3600 for afterTick and 15..3600 for onTheMinute (10 s is a workout stage's changeover); `mode` is `afterTick | onTheMinute`, `advanceOn` is `deadline | tick | send`, `source` is `settings | stage`, `tickStatus` is `flash | send | attempt`. The wire types are open `String`s, so a client must treat a value it does not know as unsupported and never fire on it. The reducer mirrors the mobile rest-timer store action for action (`packages/backend/src/services/rest-cadence.ts`), apart from the fences a shared clock needs: the FIRE window, the fired beat that moves on RESUME, RESET clearing the last tick, the TICK floor (which the phone store takes on too when it adopts the crew clock), the two spacing fences, PAUSE freezing no more than the shared clock ran, a KEEP onto afterTick counting from the last advance, and a waiting clock that keeps waiting for a tick older than any rest (below).

**Server stamping and clock offset.** Clients never send a timestamp, only how long ago something happened (`elapsedMs`); a FIRE's beat comes from the stored clock alone. Every instant (`anchorAt`, `lastFiredBeatAt`) is server epoch ms as a decimal string, from the clock of the instance that wrote it. The mutation reads the clock once, before the store write, and uses that one reading both to compute the write's instants and as the response's `serverNow`, so a client calibrating on the response (it takes the round-trip midpoint) sees `anchorAt` and `serverNow` from the same instant, with no store latency between them. The live branch of `sessionUpdates` re-stamps `serverNow` on the delivering instance at the moment it yields, so Redis fan-out lag never lands in a client's offset.

**Revisions and the seed.** Every write is a compare-and-set on a per-session revision (0 = never set). A write takes max(stored + 1, whole seconds since 2026-01-01 UTC) (`restCadenceRevisionFloor`), so the revision keeps climbing even when Redis loses the hash (a restart from an older snapshot, a lagging replica promoted, an expired key); without that floor every phone would drop each change until it resubscribed. Whole seconds since 2026 fit the 32-bit `Int` until 2094. `applied: true` means a new revision was written and published; `applied: false` means the revision check failed, the action did not apply (a FIRE on a paused clock, PAUSE on a paused one) or nothing changed, and nothing was published. Either way the payload's `change` is the stored clock, which the caller adopts by the normal revision rule. The exception: a fenced call whose `expectedRevision` is above the stored revision can only come after the store lost state, so its `change` goes out to the whole crew with `isSnapshot: true` and every phone resets its floor. That covers what the seconds floor cannot: a phone that saw a burst of writes can hold a revision a few seconds ahead of the floor, and without the snapshot its FIRE would be refused on every beat. A write that races that snapshot can be overtaken by it, leaving phones one write behind until the next one lands. Clients drop any event at or below the revision they hold, except a snapshot. `sessionUpdates` yields the snapshot right after `SessionRosterSnapshot`, even when the clock is off, so a phone that reconnects clears a clock that was turned off while it was away. The seed is read after the eager subscribe, so a racing write is either inside the snapshot or queued behind it with a higher revision. A failed seed read is retried once at once. If the retry fails too, the server logs a warning and skips the seed. It does not send an "off" seed in its place, because that would clear every client's clock, and it does not fail the subscription, because the subscription also carries the roster. The client keeps its local clock until the next cadence event, and the holder's next FIRE is still fenced by revision. The wall-move roster re-snapshot does not re-seed the clock.

**FIRE claims a beat once.** A FIRE must carry `expectedRevision`, and a fenced call never retries: if another phone's FIRE (or any write) landed first, it gets `applied: false` with the winner's state and must not advance the wall.

The revision alone is not enough. A phone that adopted the first FIRE's event holds the new revision, so its FIRE on the same beat would pass. The server therefore works out the beat a FIRE claims from the STORED anchor and interval and its own clock (`claimableRestCadenceBeatMs`), never from the phone: afterTick has one deadline, `anchor + interval`; onTheMinute takes the latest beat on its grid that is due, `anchor + k × interval` with k ≥ 1 (the anchor itself is never a beat). The rule, with both bounds: a FIRE at server time `t` claims beat `B` only when `B − 2 s ≤ t ≤ B + 5 s` and `B > lastFiredBeatAt` (or nothing fired yet), and it stores `B` there; otherwise it is refused.

- The early bound (`REST_CADENCE_FIRE_EARLY_TOLERANCE_MS`, 2 s) covers a holder whose estimate of the server clock runs up to 2 s fast.
- The late bound (`REST_CADENCE_FIRE_LATE_TOLERANCE_MS`, 5 s) mirrors the phone's own overdue grace (`AUTO_ADVANCE_OVERDUE_GRACE_MS`): a beat further gone fell due while nobody was watching (a backgrounded holder, a RESUME or an ARM whose elapsed is past a beat), so nobody may move the wall for it.
- Every FIRE inside one beat's window resolves to that beat, whatever beat age it reports, so only the first applies. Two FIREs that both apply are on different beats, and each lands between 2 s before and 5 s after its beat. On one unchanged onTheMinute grid the beats are whole intervals apart, so those FIREs are at least `interval − 7 s` apart: 8 s on the shortest (15 s) grid. The late bound must stay under 13 s (15 s − 2 s), or a late claim of one beat and an early claim of the next could land a moment apart. For afterTick + `deadline` the next deadline is a full rest after the later of the FIRE and its beat.
- Whatever the actions in between, a claimed beat is never closer to `lastFiredBeatAt` than `interval − 3 s` under afterTick or 12 s under onTheMinute (the fences below).
- afterTick also refuses a deadline less than `interval − 3 s` after `lastFiredBeatAt` (`REST_CADENCE_AFTER_TICK_SPACING_SLACK_MS`, the early tolerance plus 1 s; #6754 review). Every anchor the clock reaches by its normal moves sits at most 3 s before the last advance: a FIRE re-anchors at the later of now and its beat, a fresh TICK floors at the beat, a RESET or a CONFIGURE anchor `NOW` with `elapsedMs` 0 lands at most 2 s before a beat an early FIRE claimed, and RESUME moves the fired beat with the anchor (off by under a second, as PAUSE freezes whole seconds). A closer deadline can only come from a CONFIGURE that reaches back: anchor `NOW` with an `elapsedMs` past the last advance, or KEEP onto an anchor from before it. Claiming it would move the wall twice inside one rest, so the server refuses it and it goes stale like any missed deadline. To the holder it looks like "not due yet" (same revision, `lastFiredBeatAt` below its beat), so it retries at the beat; the retry is refused too, and the beat is lost once its 5 s window passes. onTheMinute refuses a beat less than 12 s after `lastFiredBeatAt` (`REST_CADENCE_ON_THE_MINUTE_MIN_SPACING_MS`: the shortest grid, 15 s, minus the same 3 s), whatever the interval, because a CONFIGURE KEEP onto a new interval legitimately beats sooner than a whole new interval after the last (`15 s → 60 s`: 15 s later). Every normal move keeps beats at least an interval minus 3 s after the last, and a KEEP between intervals on the 15 s steps the settings offer lands at least 15 s after it. Only a CONFIGURE that reaches back comes closer: a 61 s grid kept from a 60 s one beat 1 s after an early-claimed beat, and an anchor `NOW` with `elapsedMs` 58 000 beat 2 s after the last. The grid recovers on its next beat.

`lastFiredBeatAt` lives in the same revisioned `doc`, so the Lua compare-and-set makes the check atomic across instances; the in-memory fallback runs the same reducer. RESUME moves `lastFiredBeatAt` with the anchor, so a beat fired before a pause stays fired after it. RESET keeps it. Clearing it re-opened a claimed beat: an early FIRE claimed beat `B` at `B − 2 s`, a RESET landed at `B − 1.5 s`, a tick dated 59 s back landed at `B − 1 s` and anchored at `B − 60 s`, and a FIRE at `B` applied a second time. Keeping it never refuses a real beat: a running clock's first beat is a full interval (10 s or more) after the reset, and every claimed beat is at most a few seconds past its FIRE (the 2 s early bound, plus up to a second from RESUME's whole-second shift).

For afterTick + `deadline` the advance re-anchors at the later of now and the claimed deadline, so the next deadline is a full rest after the one claimed, even for a FIRE inside the early tolerance; under `tick`/`send` the advance clears the anchor, so nothing is due until a tick restarts the rest and it runs out. A deadline at or before `lastFiredBeatAt` is never claimable. A TICK can no longer produce one (see the floor below), but a CONFIGURE anchor `NOW` whose `elapsedMs` reaches back before the last advance still can. A refused FIRE returns `applied: false` and publishes nothing. Un-fenced calls (a tick, a settings edit) re-read and retry a lost race up to 5 times, since their intent does not depend on the state they first read.

**Advance once (4x4 sets).** `SessionRestCadenceConfigInput.autoAdvanceOnce` (optional; omitted, null and false all mean today's behaviour) asks for one advance only. The FIRE that applies on such a clock stores `autoAdvance: false` and drops the flag in its own compare-and-set write, so every later FIRE is refused by the auto-advance check until a CONFIGURE turns auto-advance back on. A refused FIRE writes nothing and the flag stays for the advance still to come. TICK, PAUSE, RESUME and RESET keep it as it is; ARM and CONFIGURE take it from their config. The reason (Marco, 2026-10-25): a 4x4 set counts its reps only on the phone that built the workout, which sends CONFIGURE with `autoAdvance: false` mid-set and, after the last rep, `autoAdvance: true` with the set rest and this flag (#6783). If that phone sleeps through the next set, the board holder would otherwise keep advancing on every rest that runs out, moving the wall on before the set is done; with the flag the wall moves once and then waits for the builder's phone. The published `SessionRestCadenceChanged` carries the change as `autoAdvance: false`, which every client already reads, and `SessionRestCadence.autoAdvanceOnce` says whether the next advance is the last. That output field is nullable: this backend always sends true or false, and null (an event an older instance published during a deploy) reads as false. The stored `doc` holds the key only while it is true, so a clock that never uses it stores exactly what it stored before, and a rollback reads every doc. During a deploy an older instance ignores the key: its FIRE leaves the flag and auto-advance in place, so a new instance spends the flag on the following beat (at most two advances, deploy window only); its CONFIGURE keeps a stored flag; and it refuses the input field at GraphQL validation, so a builder's CONFIGURE routed to it errors until it is replaced. The shared `REST_CADENCE_CHANGE_FIELDS` (the `setSessionRestCadence` reply) and mobile's `sessionUpdates` fragment select `autoAdvanceOnce`, and `SESSION_REST_CADENCE_SELECTION` in `scripts/lib/screenshot-fixtures.ts` pins that selection byte for byte. A document that selects it fails whole against a server without the field, so an app that selects it ships only once this backend is live, not merely merged: `ws.boardsesh.com/health` reports a release at or after the backend change, and the schema files have no diff between that release and the app's commit. The production OTA promotion checks this itself (`scripts/mobile-ota-schema-ready.mjs`), but `deploy-app-web` (app.boardsesh.com) does not wait for the backend, and a per-PR OTA preview runs against the production backend, so a branch that selects it is opened as a PR, and merged, only after that deploy. A backend rollback below that release breaks every session on such a bundle, so the OTA goes back first, or `APP_WEB_DEPLOY_HOLD` is set for the browser app.

**A backdated tick never shortens a rest.** A TICK says how long ago the climb was logged, and a crewmate's tick on the previous climb can reach the server well after the wall moved on. So under afterTick the anchor is

```
tickAnchor = now − elapsedMs
anchor     = min(now, max(tickAnchor, stored anchor ?? tickAnchor, lastFiredBeatAt ?? tickAnchor))
```

In words: a tick never starts a rest earlier than the rest already running or the last advance, and never in the future. Without the floor, a tick dated 55 s back that landed 2 s after an advance on a 60 s rest put the next deadline 7 s away. A fresh tick still restarts the rest from the tick, and the first tick of a session anchors where it always did. The cap at now matters because both floors can sit ahead of the server clock: an early FIRE anchors on a beat up to 2 s ahead, and RESUME can shift `lastFiredBeatAt` up to about 3 s past now. onTheMinute still lets a tick fill only an anchor that is empty, and fills it with the same floored value. Under `tick`/`send` the advance clears the anchor, so a late tick on the previous climb starts a full rest from the advance. The one change a climber can see: a backdated tick can no longer shorten a running rest. `elapsedMs` used to be clamped to 60 s first; a fresh tick is inside that, and an older one is history.

**A tick from yesterday never moves the wall (#6729's twin).** The ascent form lets a climber date a tick in the past, so a TICK can describe a climb that is long over. A TICK whose `elapsedMs` (its own age, from its own `climbedAt`) is over 60 s is history (`isHistoricalRestCadenceTick`; exactly 60 000 ms is still fresh, as on the phone's `isTickFreshEnoughToArm`):

- It keeps the stored last tick, so it never satisfies `tick` or `send`. Before, after a `tick`/`send` advance (no anchor, no last tick), yesterday's send on the climb just lit anchored on the floor at `lastFiredBeatAt` and became the last tick: a live deadline with a qualifying tick, so the wall moved on after the rest for a climb nobody had just climbed.
- On a paused afterTick clock it changes nothing. The pause and the rest it froze stand, as on the phone (`noteRestTimerTick` keeps a paused timer paused for a historical tick); resuming would count up from yesterday.
- On a waiting clock (no anchor) it changes nothing when it is older than any rest: over 1 h 5 s (`REST_CADENCE_OLDER_THAN_ANY_REST_MS`, the longest rest in either mode plus the 5 s FIRE late bound). The clock keeps waiting, so no beat is claimable. The bound is fixed, never the stored rest, because a CONFIGURE can change the rest later: judged on a stored 60 s rest, a tick 70 s old looked long gone, and a CONFIGURE KEEP to 90 s then put its deadline 22 s after the last advance (#6754 review). Even a tick older than any rest is not anchored at its own time, as the phone anchors it: a CONFIGURE KEEP onto onTheMinute (a stage change to the same interval) would put a grid beat on that anchor's phase, seconds after the last advance.
- Otherwise it goes through the floor above: on a running rest, and on a waiting clock when it is no older than the longest rest (a slow save, say a 2-minute-old tick inside a 3-minute rest). So every anchor a TICK writes sits at or after the last advance, whatever a later CONFIGURE does. On a running rest it never rewinds that rest, though one newer than a stale anchor moves it forward to its own time: a 90 s rest that went stale 10 minutes ago, ticked 61 s back, falls due 29 s later, still a full rest after the last advance. The old 60 s clamp lifted every such anchor to a minute ago, an hour-old tick included.

A TICK naming no queue item keeps the last tick as well, as the phone's `lastTickAfter` does: the phone sends none when the tick was on another climb or at another angle than the one lit, so it can neither earn an advance nor take the place of a tick that did. It still re-anchors the rest. The phone also keeps the wall climb's tick when a late one names a different queue item; the server cannot see which climb is on the wall, so a fresh tick naming a queue item always replaces the last one, and the holder's own check (the last tick must be on the current climb) still refuses to fire on it. None of this is reachable until the mobile crew client ships, since no installed app sends TICK yet.

The late bound has a cost. An afterTick clock whose deadline went more than 5 s stale (the holder was backgrounded through it, or its FIRE errored or timed out) can never fire that deadline, and nothing moves it on by itself: the clock stays stuck until a TICK, a RESET or a CONFIGURE with anchor `NOW` re-anchors it. So the holder sends RESET (running) or CONFIGURE anchor `NOW` (`elapsedMs` 0) in two cases: back in the foreground with a passed deadline (the crew-clock version of the local `reanchorRestTimerAfterBackground`), and after a FIRE error or timeout once the deadline is more than 5 s past by the server clock. RESET also clears the last tick, so under `tick`/`send` CONFIGURE anchor `NOW` keeps the tick; under `deadline` either works. onTheMinute recovers by itself: its next beat is claimable.

**Who may change it.** Any session member, behind `requireSessionMember` (checked before the input is validated, so a non-member gets the membership error whatever it sends), on its own `restCadence` rate-limit bucket of 240/min (so a runaway timer cannot starve climb switching). `ctx.participantId` is required, as for the wall mutations, and `setByParticipantId` is that id verbatim: the session HMAC for a signed-in climber or the connection id for an anonymous one, exactly what peers already see as `SessionUser.id`. It is never mapped through the roster's `protocolId` (that would hash an absent setter's id a second time), and no account id goes on the wire. Only ARM and CONFIGURE set it, so a phone can tell on a cold start whether the clock it finds was set by itself or by someone else.

**Storage.** Redis HASH `boardsesh:session:{id}:restCadence { rev, doc }` (`doc` is the clock's JSON, `''` while off), written only by the Lua `CAS_SESSION_REST_CADENCE_SCRIPT` (one atomic script, no WATCH on the shared connection) with the session-membership TTL (4 h), which every compare-and-set refreshes, the losing ones too (on a missing key that is a no-op). `refreshActiveSessionTTLs` refreshes it every 2 minutes while anyone is connected, because an expired hash reads as a clock that is off. `cleanupEmptySession`, `RedisSessionStore.deleteSession` (explicit end), `clearLocalSessionShadows` (explicit end and the inactivity sweep) and `RoomManager.reset()` clear it. Without Redis, `RoomManager` keeps the same `{ revision, doc }` pair in a local Map whose compare-and-set checks and writes in one synchronous step.

**Installed apps.** A bundle whose `sessionUpdates` document has no `... on SessionRestCadenceChanged` fragment receives `{ __typename: 'SessionRestCadenceChanged' }` and drops it (mobile's `toMobileSessionRuntimeEvent` returns null for an unknown typename); every other event keeps flowing. `session-roster-seed.test.ts` pins this with a frozen copy of the pre-#5382 mobile document.

**The mobile client.** `use-session-realtime.ts` hands `SessionRestCadenceChanged` to `lib/crew-rest-cadence.ts` before the roster mapper, so it never becomes a `RuntimeSessionEvent`. That module applies the revision floor (a snapshot replaces everything and resets it), converts every instant through the server clock offset (`lib/server-clock.ts`: the round-trip midpoint of a mutation reply, else the fastest event frame of the last five minutes) and writes the rest-timer store (`adoptCrewCadence`), whose readers then run on the crew's anchor unchanged. A phone takes an armed clock when it is already armed for that session or another member set it, and, from the subscribe seed only, a clock it set itself unless the climber turned the timer off on that phone since launch: a cold start brings back the setter's live clock, so the setter keeps pacing the wall, and an echo of its own ARM never turns a timer back on. An unknown `mode` or `advanceOn` is held as unsupported and never fired on. `RestTimerCrewPublisher`, mounted for every session, armed or not, turns the store's own local actions into calls one at a time, in order (the store announces nothing for a change it took from the server, so there is no echo loop): arm, disarm, pause, resume and reset map one to one; a tick sends TICK with its queue item and status; a change of workout stage on the wall, or a settings edit in a session alone, sends CONFIGURE with the phone's own pacing, 400 ms debounced, anchor `NOW` or `CLEAR` at a stage boundary or a change of mode (entering `onTheMinute` is always `NOW`); in a crew a settings edit sends nothing, and an edit from the timer's own controls sends CONFIGURE at once with the crew's config and only that change; a rest restarted after the background, a FIRE that never landed or a dead end refilled sends RESET (deadline) or CONFIGURE (`NOW` or `CLEAR`); and the seed of a session whose server has no clock yet, for a timer armed here, sends ARM. With a crew clock the scheduler claims every beat with FIRE (2 s timeout, no rate-limit retry) and moves the wall only on `applied: true`, and sends none for a beat the server's spacing fence would refuse; a refusal whose clock still has the beat retries it at most twice (at the beat by the server clock when the server was not there yet, at once when another write moved the revision), a beat more than 5 s gone restarts the rest, and a holder that hears nothing back skips the beat, then restarts the rest once nobody could claim it. On the minute the rest is never restarted from a phone: a beat let go is marked spent locally, so the next beat is claimed. A phone that takes the board over with an after-tick deadline already past restarts that rest once nobody can claim it. A later clock sample, even on a change too old to take, that moves the offset by more than 250 ms converts the held clock again. A phone alone in its session claims first too, and moves the wall itself only when the server cannot be reached. Passengers and an unheld wall never send FIRE, and a phone that handed the board over while in the background leaves the crew's rest alone when it comes back. A 4x4 runs on the `tick` rule: the phone that built it sends each set's reps with `autoAdvance` off, and once its last rep is logged the set rest with `autoAdvance` on and `autoAdvanceOnce` (`stageAdvancesOnce`, read by `getOwnRestPacing`), so the holder's FIRE at the end of the set rest moves the wall and the server turns auto-advance off in the same write; no phone moves the wall for it locally. `parseCrewConfig` keeps the flag on the clock a phone holds (`CrewRestConfig.autoAdvanceOnce`, present only while true), so every CONFIGURE re-sent from that clock keeps it: a restart after the background or a lost FIRE, a refilled queue, a rest-length edit from the timer's controls. An edit that turns auto-advance off drops it, an edit that goes out after the server spent or cleared the flag takes the held clock's auto-advance and leaves the flag off (`rebaseCrewPacingDraft`, so a tap that crossed the set rest's FIRE cannot turn its move back on), a move a phone alone in its session made itself sends the clock back spent (`spendAdvanceOnce`: auto-advance off, as the server's FIRE would have), and the next set's or the next block's pacing carries none, so the server clears it. The `SessionUpdates` screenshot fixture predates the fragment; `replayCompatibleFixtureResponse` in `scripts/lib/screenshot-fixtures.ts` replays its recorded roster frame for the current document.

**Known limits.** Stage pacing (a 4x4's set rest, limit bouldering's send rule) reaches the crew clock only as a CONFIGURE from the phone that holds the workout run. The server counts no reps: a 4x4 set reaches it as the `tick` rule with `autoAdvance` off while reps are left, then the set rest with `autoAdvance` on once the builder's phone logs the last one, so a holder without the run never moves the wall mid-set, and the builder's phone, when it holds the wall, also checks the count itself. A rest between reps under 10 s runs as 10 s on the crew clock (the server's floor). If that phone sleeps while someone else holds the board, the holder keeps the last pacing it was sent (a 4x4 set rest sent with `autoAdvanceOnce` advances once and then waits for that phone), and when two members each built a run, the last CONFIGURE wins. A holder on an older bundle keeps its own local clock until it takes the update. A CONFIGURE from a phone on an older bundle, which does not send `autoAdvanceOnce` (its restart after a lost FIRE, or its rest-length edit from the timer sheet), clears it, and the wall then advances on every rest as before. CONFIGURE has no revision fence, so a rest-length edit that left a phone before the set rest's FIRE event reached it, and that the server takes after that FIRE, carries the flag back: if the builder's phone sleeps, the wall moves once more after the next set's first rep and its rest. The window is that edit's round trip at the end of a set rest. If the wall moves on by hand during a set rest while the builder's phone sleeps, the flag is not spent: the holder's FIRE after the next set's first rep and its rest moves the wall once more, and spends it then. A phone's optimistic action whose send fails stays local until the server's clock next changes or the phone resubscribes. A crewmate's late tick on the previous climb that reaches the server after the climb on the wall was sent replaces that send as the last tick, so under `send` the wall waits for the next one (phones on this version never send such a tick). A Redis that comes back from an older snapshot also brings back an older `lastFiredBeatAt`, so the beat that was current when it lost state can be claimed once more.

**UserJoined / UserLeft identifier contract:** The `user.id` field in `UserJoined` and the `userId` field in `UserLeft` both carry the **session-scoped participant ID** (a server-derived HMAC for authenticated users, connection ID for anonymous users). The schema-field name `userId` predates the distinction and is a misnomer — renaming it is a breaking change for clients and out of scope. The web client populates its participant list from `UserJoined.user.id` and filters on disconnect with `u.id !== event.userId` (`use-session-lifecycle.ts:562`), so the two events must agree on shape. If you need the stable user UUID downstream (auth checks, tick attribution), use `ctx.userId` on the backend — which auth middleware sets and resolvers must not overwrite — or include `SessionUser.userId` in the payload explicitly (it is a separate field).

**`ctx.userId` lifecycle:** Auth middleware sets `ctx.userId` once at connection time to the stable database user UUID (or `undefined` for unauthenticated clients). Session-related resolvers (`joinSession`, `createSession`) must not overwrite this field — they only update `ctx.sessionId`. An earlier bug clobbered `ctx.userId` with the connection ID inside `joinSession`, breaking every downstream resolver that read `ctx.userId` (ESP32 auto-authorize, climb / tick mutations, controller queries). The regression test `session-context.test.ts` pins the correct behaviour.

---

## Queue State Synchronization

### The browse gate: browsing emits nothing

Since #4281, a member of a session with **2+ distinct users** who is merely browsing
climbs on mobile emits **no queue traffic at all** — no `CurrentClimbChanged`, no
`QueueItemAdded`, no playback broadcasts. Browse-shaped gestures (swipes, climb-list
taps, similar-climb taps, fresh drawer opens) pin a local view-only preview; only the
explicit "Put on the wall" commit produces wire events, which then look exactly like
any deliberate `setCurrentClimb`. This is a **sender-side** contract: receivers cannot
distinguish an old client's browse noise from a real commit (slim payloads carry no
intent flag — see the documented rejection in `sync-coordinator.ts`), so any future
change to the message flow must preserve "browsing emits nothing" at the origin rather
than trying to filter it downstream. The receiving side's auto-insert of every inbound
current climb (issue #2217 behaviour) is only correct because of this contract.

**Who counts as a crew** (`countSessionPeers` in `@boardsesh/queue-runtime`, read by
mobile's `queue-provider.tsx`). The gate is behind the PostHog flag
`shared-session-browse` (read `=== true`; off means every gesture drives the wall as
it always did) and counts **peers**, never roster participants — the roster always
contains you. It splits peers by `connectionState`:

- **Arm** on `connected` peers only, after a 3s dwell (`SHARED_SESSION_DWELL_MS`), so a
  one-frame roster blip never costs a lone climber their board.
- **Hold** an armed gate while any peer is `connected` **or** `RECONNECTING`. A peer
  inside the 60s grace window (see Grace Window above) is still crew; releasing the
  instant their socket flapped made the climber's next swipe commit to the shared
  queue, with the arming dwell then owed on top. A `RECONNECTING`-only roster never
  arms anything, which is what keeps an authenticated client's own parked entry from
  reading as a crew. Release is immediate once the last peer is evicted (`UserLeft`)
  or the session ends.

While browsing, the drawer keeps its own playlist suggestion source. A peer can
commit a climb outside that playlist, which clears the provider's source for live
queue navigation; the browsing drawer still walks its original list in both
directions. The first crew swipe snapshots that source, and committing or returning
to live clears the snapshot.

### Continuing after a board switch

The mobile provider masks a suggestion source during render when its board key
no longer matches the active board. A matching key is not sufficient for older
saved playlists: their climbs are also checked against the active board's layout,
size and installed holds before navigation reads them. The queue itself is not
rewritten.

A board switch re-anchors continuation onto the active board's popular feed,
sharing the queue sheet's React Query entry. A synthetic first anchor preserves
the old current climb so the next swipe reaches the new board's first suggestion.
The dead-end notice waits for the feed to settle and any usable source to be
installed. Forward navigation and prefetch follow the active list first, then
skip incompatible board identities in the queue tail; previous navigation still
allows history. The drawer's separate browse source and explicit wall commit gate
continue to apply in shared sessions.

### Event Types

| Event                 | Description             | Fields                                                       |
| --------------------- | ----------------------- | ------------------------------------------------------------ |
| `FullSync`            | Complete state snapshot | `sequence`, `state` (queue + currentClimb + `stateHash`)     |
| `QueueItemAdded`      | Item added to queue     | `sequence`, `stateHash`, `item`, `position`                  |
| `QueueItemRemoved`    | Item removed from queue | `sequence`, `stateHash`, `uuid`                              |
| `QueueReordered`      | Item moved in queue     | `sequence`, `stateHash`, `uuid`, `oldIndex`, `newIndex`      |
| `CurrentClimbChanged` | Active climb changed    | `sequence`, `stateHash`, `item`, `clientId`, `correlationId`, `currentChangedBy` |
| `ClimbMirrored`       | Mirror state toggled    | `sequence`, `stateHash`, `uuid`, `mirrored`                  |

Every delta event carries the post-event `stateHash`. Clients must store that hash after accepting the matching `sequence`; the periodic hash watchdog compares the local queue hash against this last accepted server hash. Updating the hash only on `FullSync` is incorrect and can create a resync loop after ordinary delta traffic.

**Who changed the current climb (#7135).** `CurrentClimbChanged.currentChangedBy` and
`FullSync.state.currentChangedBy` name the server-bound `SessionUser.id` of the participant
whose write changed the current queue-item UUID. `clientId` remains a connection identifier;
`addedByUser` still identifies who queued the item. Neither is a substitute for the mover.
Queue-only changes, mirrors and same-item reassertions preserve valid attribution. A move
from an unknown controller, a cleared current climb, or restored state without trustworthy
metadata reads as null. Attribution is best-effort session metadata, with no historical backfill.

Redis stores the mover in the queue CAS alongside `currentChangedAt`. A separate
`currentChangedByVersion` must match the stored version before a write or read trusts the
actor, so an older replica cannot leave stale attribution behind during a rolling deploy.
Mobile probes both schema fields per connection, independently of now-slot mode, and only
then selects them in subscriptions and HTTP snapshots. A field-validation failure retries
the read without attribution, preserving now-slot support. Clients resolve names through
the privacy-projected session roster and keep generic copy when identity is unavailable.
Opening/reconnect snapshots do not announce a new crew move.

### Sequence Assignment (atomic compare-and-swap)

A session's queue lives in one Redis hash, `boardsesh:session:{id}`, and Redis is the source of truth while the session is live (Postgres writes are debounced 30s). Sequence and version are allocated by a single Lua script, `UPDATE_QUEUE_STATE_CAS_SCRIPT` (`services/redis-session-store.ts`), invoked through `RedisSessionStore.casUpdateQueueState`.

The script reads the stored version, compares it to the caller's `expectedVersion`, and writes the new queue in one atomic step. Callers pass `CAS_ANY_VERSION` to skip the comparison. On mismatch it returns `CONFLICT` and writes nothing; `queue-state.ts` turns that into a `VersionConflictError`, and `withQueueVersionRetry` (`graphql/resolvers/shared/queue-retry.ts`) re-reads state and recomputes the mutation, up to `MAX_RETRIES` (3).

Why it has to be atomic: this was a read-modify-write until #3906 — HGETALL, compute `+1` in Node, HMSET the whole hash back. Two mutations overlapping anywhere in that window both read the same version and both wrote `+1`, and the later HMSET replaced the entire `queue` array, so a climb a party member had just added silently disappeared. `updateQueueState` also accepted an `expectedVersion` it never compared to anything, which made every `VersionConflictError` retry loop pointed at it dead code. The guarantee has to hold across _processes_, not just within one event loop: Redis is shared by every backend instance, and Railway's rolling deploys run two of them at once even at a single replica. An in-process mutex would not have helped.

Two further pieces of the contract:

- **Dormancy floor.** A session past the 4h Redis TTL still has durable counters in Postgres. When the hash is missing, the script returns `NEEDS_FLOOR` without writing; the caller reads Postgres and retries with `versionFloor`/`sequenceFloor`, and the script takes the max. Restarting the counter at 1 would rewind the sequence clients gap-check against. Same shape as the board-presence reseed in `allocateBoardSeqAtLeast`.
- **`setQueue` is versioned only on its merge path.** Without a `baselineSequence` its payload is entirely client-supplied, so there is nothing to recompute against a concurrent write and it passes `CAS_ANY_VERSION` — it needs a unique sequence, not a conflict. That was the whole story until #3933: a peer's `addQueueItem` landing inside a `setQueue` window was silently overwritten, and web's drag-to-reorder takes this path. Since #3933 a caller may send `baselineSequence` — the last sequence it had **applied** when it composed the payload. The resolver then replays the queue-event buffer over that window (`collectConcurrentAdds` in `graphql/resolvers/queue/set-queue-merge.ts`), re-appends peer adds the caller never saw, and writes through `withQueueVersionRetry` with a real `expectedVersion` so an add racing the merge conflicts and retries. It degrades to the legacy unversioned overwrite — deliberately, rather than merging on partial evidence — when the buffer cannot describe the window: the fire-and-forget LPUSH is still in flight after one 25 ms re-read, the window fell off the 100-entry / 5-minute buffer, Redis is off, or the CAS burned its retries. Mobile sends the baseline (`queue-provider.tsx`, read from the sync gate); web sends none and keeps the legacy behaviour. Residual, so #3933 narrows rather than closes: adds that reach the queue through a `FullSync`-publishing mutation (`replaceQueueItem`, controller navigation) carry no `QueueItemAdded` event and are still lost inside the window.

`stateHashOrdered` is now stored in the Redis hash alongside `stateHash` so the CAS can hand the prior pair back to `setQueue`'s redundant-resync diagnostic in the same round trip. Sessions written before this rollout have no stored value; reads fall back to recomputing it from the stored queue.

Note that duplicate sequence numbers remain legal on one specific path: `setClimbFromLedPositions` publishes a `FullSync` and a `CurrentClimbChanged` under the same sequence on purpose, so the ESP32 still receives the originating `clientId`. Peers drop the second as a stale duplicate. Sequence allocation is per state _write_, not per publish.

### Queue Mutations

| Mutation                   | Event emitted                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `addQueueItem`             | `QueueItemAdded`                    | Appends to queue or inserts at `position`. Idempotent on `item.uuid` — duplicate adds are collapsed server-side during offline reconciliation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `removeQueueItem`          | `QueueItemRemoved`                  | Removes by queue-item uuid and clears current climb if it removed the active item.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `reorderQueueItem` | `QueueReordered` or `FullSync` | Moves the climb named by `uuid` to `newIndex`. The resolver finds the climb by `uuid` and ignores a stale `oldIndex` (#6792): a peer's add or remove that lands first shifts positions on the server. A `newIndex` past the end is clamped to the tail, and an unknown `uuid` is rejected without a write. When both indexes match the server's queue it publishes `QueueReordered` with them. When either was stale it publishes a `FullSync`, because the sender's optimistic order was built on a queue the server no longer has and a `QueueReordered` echo would fail its uuid-at-oldIndex check. A move the now-slot rules clamped, or one that normalised a stored orphan current climb, also publishes a `FullSync`. |
| `setCurrentClimbQueueItem` | `CurrentClimbChanged`               | Activates an existing queue item by uuid.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `setCurrentClimb`          | `CurrentClimbChanged` or `FullSync` | Emits `CurrentClimbChanged` when only the active climb changes. Emits `FullSync` when `shouldAddToQueue` adds a new queue item and activates it in the same mutation, because one sequence now represents both queue membership and current-climb state. Playlist activation may bypass this mutation and call `setQueue` instead when it needs to insert the active climb while replacing future suggested queue items.                                                                                                                                                                                                                                            |
| `replaceQueueItem`         | `FullSync`                          | Replaces the climb inside an existing queue slot in place, preserving position and the queue-item uuid. Used by the create-climb form to push saves of the currently-authored climb to peers without reshuffling the queue. Emits `FullSync` rather than a narrow delta because replace is infrequent and simpler to reconcile.                                                                                                                                                                                                                                                                                                                                     |
| `mirrorCurrentClimb`       | `ClimbMirrored`                     | Flips the mirror flag on the current climb and the matching queue item.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `setQueue`                 | `FullSync`                          | Bulk replaces queue + current climb. Used for offline → online reconciliation and playlist activation updates that must atomically preserve queue history, keep manually queued future items, and drop stale future suggested items. Also carries mobile's bulk append: `appendQueueItems` (`queue-provider.tsx`), used by the workout generator and the playlist **Add to queue** row, sends the existing queue with the new items appended and the **current climb unchanged**, so peers see the batch queued behind whatever's active rather than a wholesale replace that jumps everyone to climb #1. Only the workout generator (`activateFirstWhenIdle`) may start on the first new climb, and only when nothing is current, matching web's `start-sesh-drawer`. With nothing current and no such flag, it sends one `addQueueItem` per climb instead, because a `setQueue` without a current climb clears it for the whole crew. |

### Deferred queue-adds from the setCurrentClimb coalescer

Rapid activations are coalesced client-side (`packages/shared/queue-runtime/src/set-current-climb-coalescer.ts`): one `setCurrentClimb` in flight, the most recent pending args win. A dropped `setCurrentClimb` costs two things, not one. The pointer move self-heals — the next activation or any peer broadcast re-establishes it — but a `shouldAddToQueue: true` payload's brand-new queue slot does not: the reducer already inserted it locally and no later activation retroactively adds it, so the climb would sit in that climber's queue and nobody else's.

So both ways a pending activation can lose its `setCurrentClimb` fire the content half on its own as a plain `ADD_QUEUE_ITEM`:

1. **superseded while pending** — a newer activation replaced it;
2. **drained and then rejected** — rate limit or socket blip (#3936).

The deferred add is fire-and-forget (awaiting it inside the drain would hold `inFlight` through a multi-second back-off and manufacture more supersedes) and carries the item's **live local index**, read at send time rather than at enqueue time. That index counts the items ahead of it the server already has, so the insert reproduces the sending client's order; an overshoot — an earlier item that has not landed yet — is clamped to an append by the resolver.

When the item is no longer in the local queue at send time, `packages/shared/queue-react/src/create-queue-mutations.ts` splits by cause:

| Cause of local absence                                                    | Behaviour           |
| ------------------------------------------------------------------------- | ------------------- |
| per-item remove / swipe / mobile clear-queue (one `removeQueueItem` each) | skip                |
| wholesale local replace — web's Clear, mobile's playlist replace-my-queue | skip                |
| wholesale **server** sync (`FullSync` → `INITIAL_QUEUE_DATA`)             | send, no `position` |
| a **peer** removed the item mid-back-off                                  | send, no `position` |

The last row is a known gap, not an oversight: a peer's removal arrives as a server delta and is indistinguishable from a sync at that layer, so the add fires and can resurrect a climb the peer just deleted. Closing it needs a delta-origin signal the mutations factory does not have.

Mobile's **Play next** is the other client-initiated user of `position`. It sends `currentIndex + 1`, or `0` in the two cases where there is no current index to count from. Those two are not the same: with **no current climb at all** the head genuinely is next, because `findNextQueueItemWithSuggestions` returns `queue[0]` when the current item is `null`. With a current climb that is **set but absent from the queue** — an uncommitted playlist peek, or a slot a peer removed — `0` is only the best available landing slot; that function falls through to the playlist peek and never consults `queue[0]`, so forward navigation will not reach the climb until the current item rejoins the queue. The head still beats appending, which would bury it. The index is derived in `queue-provider.tsx` from live state at commit time, after the cross-board prompt resolves, and the same number goes to both the local `DELTA_ADD_QUEUE_ITEM` and the broadcast, so the origin and its peers cannot disagree about where the climb landed. A Play next on a climb **already in the queue** takes `reorderQueueItem` instead — it moves the existing slot rather than leaving a duplicate for the crew to delete. The move index is direction-aware, because the resolver splices the item out before inserting it: pulling a history item forward targets `currentIndex`, not `currentIndex + 1`. The placement maths is one pure function, `planPlayNext` in `@boardsesh/queue`. Overshoot clamps to an append here too.

The server-sync row is the one that matters most. The burst's head activation is itself an add, so the server answers it with `FullSync` (published with no `clientId`, so the origin cannot suppress its own echo), which `INITIAL_QUEUE_DATA` applies by **replacing** the local queue. A rate-limited drain rejects seconds later, by which time the pending item's optimistic slot is already gone. Skipping on mere absence would make the whole recovery inert in exactly the interleaving it exists for. Mobile's replay of an unconfirmed move (see [A wall move across a reconnect](#a-wall-move-across-a-reconnect-mobile)) does not change this: that FullSync carries a newer sequence than the phone had applied, so the reducer takes it as is, by design.

The burst _head_ — the call whose `enqueue` promise actually rejects — is not covered by the coalescer at all. Mobile recovers it caller-side (`recoverThrottledQueueAdd`); web does not. Tracked in #4009 and #4006.

A drained call's own promise resolved the moment it superseded the head, so its caller never sees it fail. The coalescer hands the failure to `onDrainError` together with the call's args, and `createQueueMutations` passes it on as `onSetCurrentClimbDrainError(error, { item, shouldAddToQueue, correlationId })` after `onBestEffortError`. Mobile uses it to tell which move missed the session. The sink may return `true` to take over the lost slot's re-send, and then the coalescer skips its deferred add. A sink that throws claims nothing, and the throw no longer escapes the drain loop (it used to leave the coalescer `inFlight` for good).

### Tick Mode and Queue Bar Freeze

When a user opens the inline tick bar (to log a send/flash/attempt for the current climb), the queue control bar freezes navigation to prevent the active climb from changing mid-tick. This is implemented client-side in `queue-control-bar.tsx`:

- **Freeze trigger**: Opening tick mode sets `activeDrawer: 'tick'` in the queue bar state.
- **Frozen behaviour**: While tick mode is open, swipe navigation and prev/next buttons on the queue bar are disabled. The bar continues to display the climb being ticked, even if other participants change the current climb via WebSocket.
- **Unfreeze**: Closing tick mode (via the close button, swipe-to-dismiss, or after saving) unfreezes the bar and syncs back to the latest server state.
- **Unmount guarantee**: `QuickTickBar` unmounts when tick mode closes. Internal refs (e.g. `tickTargetTaken`) rely on this unmount to reset — they are not explicitly cleared.

This prevents data-loss scenarios where a user is mid-tick and a peer's navigation changes the climb, which would cause the tick to be saved against the wrong climb.

### Optimistic Updates with Correlation IDs

```mermaid
sequenceDiagram
    participant C as Client
    participant R as Reducer
    participant PS as PersistentSession
    participant S as Server

    C->>R: setCurrentClimbQueueItem(climb)
    R->>R: Generate correlationId
    R->>R: Add to pendingCurrentClimbUpdates
    R->>R: Apply optimistic update
    R-->>C: UI updated immediately

    PS->>S: setCurrentClimb(climb, correlationId)
    S->>S: Update state
    S->>PS: CurrentClimbChanged event

    PS->>R: DELTA_UPDATE_CURRENT_CLIMB

    alt correlationId matches pending
        R->>R: Remove from pending
        R->>R: Skip update (already applied)
    else correlationId doesn't match
        R->>R: Apply server state
    end
```

### A wall move across a reconnect (mobile)

Found in QA of #6783: a backend deploy swapped the session socket while the rest timer moved the wall to the next climb. Two things undid the move.

1. **The rejoin's FullSync predated the move.** It is read before the move lands, and `INITIAL_QUEUE_DATA` replaced the current climb with the older one and cleared `pendingCurrentClimbUpdates`. The move's own broadcast was then applied as if a peer had sent it, and only that put the wall right again. A connection that missed the broadcast stayed on the old climb, and the sync gate's baseline was the FullSync's hash, so the 60 s watchdog saw no drift.
2. **A move that beat the JOIN was resynced.** graphql-ws re-sends an in-flight mutation on the fresh socket, and when that lands before the socket's `JOIN_SESSION` the backend answers `Must be in a session to perform this operation` once `requireSessionWithReconnectGrace`'s ~350 ms runs out. The provider read that as divergence: an HTTP resync put the wall back and toasted "out of sync — refreshed".

The shared reducer now keeps the climber's latest unconfirmed move (`QueueState.unconfirmedMove`, `UnconfirmedQueueMove` in `@boardsesh/queue`). `dispatchSetCurrent` records it by passing the room's `sessionId` on the local `DELTA_UPDATE_CURRENT_CLIMB`, only when a `setCurrentClimb` really goes out. The record holds the queue-item uuid it moved onto and every climb it moved off along a chain of moves the session has not confirmed, never a copy of the climb. It keeps the last 20 of those climbs. A longer chain is marked `movedOffTruncated`: the list may have dropped the climb the session still holds, so every snapshot wins against it, as before the record existed, and a send of it that missed the session is given up at once (resync and "out of sync — refreshed") rather than parked for a snapshot that can only undo it. Mobile tags its server snapshots with the session they were read from (the realtime FullSync also as `live` once `JOIN_SESSION` has bound its connection; the HTTP resync is a point read) and dispatches them with their sequence. A tagged `INITIAL_QUEUE_DATA` from the same session is compared with the record:

| The snapshot                                                                  | What the reducer does                                                                                                                                                                          |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| shows the move's climb                                                        | the session has the move; the record is retired                                                                                                                                                |
| carries the sequence this phone last applied in that session, and shows a climb it moved off | nothing happened in the session since this phone last heard from it: the move is replayed on top (a climb it added goes back right after the snapshot's current climb) and the pending ids stay |
| anything else                                                                 | the snapshot wins and the record is retired                                                                                                                                                    |

The sequence test is what keeps a crewmate's move safe. A climb this phone moved off, at a higher sequence, is ambiguous: this phone's move may have run on the old socket and a crewmate moved the wall back, and this phone saw neither. Every event it did see either confirmed the move, retired it (a crewmate's move) or left the wall alone, so an equal sequence is proof. The cost is that a reconnect during which anything else happened (a crewmate queued a climb) falls back to the old behaviour: the wall flicks back and the move's own echo brings it forward again.

The record is also retired by the latest send's echo, by any server current-climb change that is not ours, by its correlation id's 30 s TTL, and whenever the current climb stops being the move's climb (a local move that is not sent, a removal, a clear, or a local queue replacement through `UPDATE_QUEUE`, which never carries server state). An untagged `INITIAL_QUEUE_DATA`, such as leaving a session, retires it too. Solo moves are never recorded. Server state always arrives as a session-tagged `INITIAL_QUEUE_DATA`, the HTTP resync included, so a resync that lands while a re-send is due or out is weighed like any snapshot; when it retires the move, the re-send's own echo or failure decides what the climber sees. A `null` in the moved-off list means the wall had no current climb before the move, so a snapshot with no current climb at an unchanged sequence counts as predating it.

`handleSetCurrentClimbFailure` in `queue-provider.tsx` handles a failed `setCurrentClimb`, from the call's own rejection or from `onSetCurrentClimbDrainError`. A send that **missed the session** (`isNotInSessionError`, or `GraphQLTransportClosedError` from `execute` when graphql-ws gives up on the socket) is not a divergence. The backend's refusal is a `GraphQLError` with `extensions.code: 'SESSION_REQUIRED'` (`requireSession` and `requireSessionWithReconnectGrace` in `resolvers/shared/helpers.ts`); `isNotInSessionError` matches that code, and the unchanged message prefix for a server from before the code, so a rolling deploy reads the same either way. Then:

- the latest send of the recorded move is marked `UNCONFIRMED_MOVE_NOT_SENT`. When the bound connection has joined and its queue stream has opened with a FullSync (`queueStreamLiveRef`, cleared on every socket close), the re-send is `ready` at once: from there every crewmate's move reaches the phone live and would already have retired the record. Joined matters: a stream graphql-ws keeps across an auth-refresh close re-subscribes at once and can deliver its FullSync before `JOIN_SESSION` binds the new connection. Otherwise it waits for a `live` snapshot in the "nothing happened" row. That FullSync is tagged `live` only once the JOIN has bound the connection too, so a kept stream's FullSync inside the server's ~350 ms reconnect grace keeps the wall but releases nothing (released then, the re-send would be refused before the JOIN and fall back to a resync); the streams the JOIN opens bring their own FullSync. An HTTP point read likewise keeps the wall but releases nothing. An effect re-sends it once, with the same correlation id, after checking the room, account and queue generation are unchanged; from then on nothing is pending (the pending re-send and its fallback timer are cleared as it goes out). If no live snapshot comes within 20 s (`MOVE_RESEND_WAIT_MS`, inside the 30 s TTL, which the failure restarts), the move is given up the old way: resync and "out of sync — refreshed";
- an older send while a newer one is on its way changes nothing on screen;
- a send whose record is already gone, with the wall on another climb, needs no resync: the wall already shows the session's climb. When the session's sequence moved on since the send (a rejoin FullSync or a crewmate's move retired the record before the refusal arrived), the wall went back without a tap and the phone says "out of sync — refreshed". When it did not, the climber moved the wall again without a send (an unresolved climb), and the phone says nothing;
- when a snapshot or a crewmate's move retires a move that was waiting for its re-send (the current climb changed and the session's sequence moved on), the wall went back without a tap, and the phone says so with "out of sync — refreshed", as the resync it replaced did;
- every other failure, and a re-send that misses again, retires the record and behaves as before: a resync and "out of sync — refreshed" for the call's own rejection, silence for a drained one, and the #2763 handling for a throttled one.

A queue slot a lost send added (`shouldAddToQueue`) is re-sent through `recoverThrottledQueueAdd`, but not while a re-send is pending: a new slot landing first moves the session's sequence on, and the rejoin snapshot would then fail the "nothing happened" test. The slots wait with the pending re-send (the re-send's own `setCurrentClimb` adds the move's climb) and go out right after it, or as soon as the move is given up (a newer move, a crewmate's move, the TTL, the 20 s fallback). A drained send's slot is held the same way: `onSetCurrentClimbDrainError` returns `true` to claim it, and the coalescer then skips its own deferred add, whose `ADD_QUEUE_ITEM` would otherwise land as soon as the join resolves. Any other drained failure leaves the add to the coalescer as before (#3936).

What it does not settle:

- **A missed echo.** A move whose echo is missed after it landed stays recorded until its TTL, and the watchdog's next resync confirms it.
- **A second drop in the same instant.** A re-send already released goes out through the coalescer. If the socket drops again in that instant, it waits for the join, and nothing re-checks the session in between.
- **Same-climb re-asserts.** A same-climb re-assert (the #3868 re-broadcast) never creates a record, so a missed one still resyncs.
- **Anything else during the reconnect.** The strict sequence test falls back to the old behaviour when anything else happened while the phone was reconnecting.

The fix for the last one would be a backend field on the snapshot saying which correlation id last moved the wall.

### Sequence Gap Detection

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server

    Note over C: lastReceivedSequence = 5

    S->>C: Event (sequence: 6)
    C->>C: 6 == 5+1 ✓ Apply event

    S->>C: Event (sequence: 5)
    C->>C: 5 <= 6 → stale duplicate, drop silently

    S->>C: Event (sequence: 8)
    C->>C: 8 != 6+1 ⚠️ Gap detected!
    C->>C: Drop event, trigger resync
    S->>C: FullSync event

    Note over C: Periodic hash verification (60s)
    C->>C: Compute local state hash

    alt Hash matches server
        C->>C: State verified ✓
    else Hash mismatch
        C->>S: Trigger resync
        S->>C: FullSync event
    end
```

### Web Root Event Processor (the single queue-state owner, W6)

> Removed from web in W-16 (#4435) — the root `persistent-session/` provider went with the climbing UI. The reducer contract it describes is `@boardsesh/queue`, which the mobile client still owns.

The web app's queue state (`queue`, `currentClimbQueueItem`, `playlistSuggestionSource`, `pendingCurrentClimbUpdates`) lives in exactly one place: the root `persistent-session/hooks/use-event-processor.ts`, which runs every incoming queue event through the shared `queueReducer` (`@boardsesh/queue`) and exposes its `dispatch` through `usePersistentSession()`. Board routes (`graphql-queue/QueueContext.tsx`) and the off-board bridge (`queue-control/queue-bridge-context.tsx`) both read this state directly and dispatch local/optimistic actions into it — see "Shared queue-actions factory" above. There is no second reducer copy to keep in sync anymore; this consolidation is what workstream W6 did. Resync decisions — sequence gating, the reconnect strategy, the 60s hash watchdog's 3-strike backoff, and the corruption-resync cooldown — all live in one `createQueueSyncGate` instance (`@boardsesh/queue-runtime`, see `sync-gate.ts`) created by `PersistentSessionProvider` and shared by the event processor, `use-session-lifecycle` (which resets it on connection teardown), and `use-session-subscriptions`.

Root-processor specifics:

- **FullSync offline merge**: offline-buffered additions are merged into the FullSync payload before dispatch (visual continuity during reconciliation), but external subscribers receive the original unmerged event — `useOfflineReconciliation` compares the raw server queue against its buffer.
- **Reorder pre-validation**: a `QueueReordered` event is applied only when the item at `oldIndex` matches the uuid the server says it moved; on mismatch the client resyncs instead of guessing. Order drift is invisible to the sorted-uuid state hash, so a bad guess would never be caught by the watchdog.
- **No self-echo suppression for add/remove**: `handleQueueEvent` deliberately does not pass a `myClientId` hint to `mapSubscriptionEnvelopeToAction` — it must apply every broadcast, including echoes of this client's own mutations (idempotent inserts/removals are harmless to re-apply). Only `CurrentClimbChanged` carries a `clientId`/`correlationId` for echo suppression; `pendingCurrentClimbUpdates` tracks locally-dispatched correlation ids and clears them when the matching server echo arrives, so the optimistic dispatch never visibly flickers when the real confirmation lands (see `use-pending-update-cleanup.ts`, also root-owned now — it garbage-collects orphaned entries the server never confirmed).
- **Peer-broadcast analytics, board-route-gated**: `use-peer-broadcast-analytics.ts` fires `'Climb Added to Queue'`/`'Climb Removed from Queue'` for every `QueueItemAdded`/`QueueItemRemoved` this client's subscription receives (self or peer alike — same no-echo-suppression caveat as above), but only while the current route is a board route. This preserves the exact behavior of the deleted board-route hook it replaces (`graphql-queue/hooks/use-queue-event-subscription.ts`, which only ever ran inside board-route-scoped `GraphQLQueueProvider`) now that the equivalent logic runs at the always-mounted root.

---

## Multi-Instance Support

The backend supports horizontal scaling with multiple instances behind a load balancer. **No sticky sessions are required** - any instance can handle any client.

### Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Load Balancer                             │
│              (No sticky sessions required)                       │
└─────────────────────────────────────────────────────────────────┘
           │                    │                    │
    ┌──────▼───────┐    ┌──────▼───────┐    ┌──────▼───────┐
    │  Instance A  │    │  Instance B  │    │  Instance C  │
    │              │    │              │    │              │
    │ DistState ───┼────┼──────────────┼────┼─── Redis ◄──┤
    │  Manager     │    │              │    │              │
    └──────────────┘    └──────────────┘    └──────────────┘
```

### DistributedStateManager

The `DistributedStateManager` enables true horizontal scaling:

| Feature             | Description                                         |
| ------------------- | --------------------------------------------------- |
| Connection Tracking | All connections visible across instances via Redis  |
| Session Membership  | Aggregated user list from all instances             |
| Leader Election     | Atomic Lua scripts ensure consistent leader         |
| Instance Heartbeat  | 30s heartbeat detects dead instances                |
| WebSocket Ping/Pong | 30s ping detects dead connections on live instances |
| Graceful Cleanup    | Connections cleaned up on instance shutdown         |

### Redis Pub/Sub for Cross-Instance Events

```mermaid
sequenceDiagram
    participant C1 as Client (Instance 1)
    participant I1 as Backend Instance 1
    participant R as Redis
    participant I2 as Backend Instance 2
    participant C2 as Client (Instance 2)

    C1->>I1: addQueueItem mutation
    I1->>I1: Update state
    I1->>I1: Dispatch to local subscribers
    I1->>R: PUBLISH boardsesh:queue:sessionId

    R->>I2: Message received
    I2->>I2: Check instanceId (skip if self)
    I2->>I2: Dispatch to local subscribers
    I2->>C2: QueueItemAdded event

    I1->>C1: QueueItemAdded event
```

### Cross-Instance Session Membership Validation

```mermaid
sequenceDiagram
    participant C as Client
    participant I1 as Instance 1
    participant DS as DistributedState
    participant R as Redis

    C->>I1: Subscribe to session (via Instance 1)
    I1->>I1: Check local context
    Note over I1: Not found locally

    I1->>DS: isConnectionInSession(connId, sessionId)
    DS->>R: HGET connection data
    R-->>DS: {sessionId: "session-123"}
    DS-->>I1: true (valid member)
    I1->>C: Subscription authorized
```

### Channel Naming Convention

- Queue events: `boardsesh:queue:{sessionId}`
- Session events: `boardsesh:session:{sessionId}`
- Notification events: `boardsesh:notifications:{userId}` (per-user, authenticated)
- Comment live updates: `boardsesh:comments:{entityType}:{entityId}` (per-entity, public)
- Board presence: `boardsesh:board:{boardId}` (per physical or shared board feed, authenticated publish)
- Board queue preview: `boardsesh:board-queue:{boardId}` (redacted, public)
- Live comp snapshot: `boardsesh:board-comp:{boardUuid}` (public) and `boardsesh:comp-staff:{compUuid}` (hosts and judges)

### Event Buffer for Delta Sync

Events are buffered in Redis for reconnection recovery:

```
boardsesh:session:{sessionId}:events
├── Most recent event (index 0)
├── ...
└── Oldest event (max 100 events, 5 min TTL)
```

On reconnect, the web client calls `eventsReplay(sessionId, sinceSequence)` when the sequence gap is between 1 and 100 events. Replay is accepted only when the returned events cover every sequence from `sinceSequence + 1` through `currentSequence`, except that a `FullSync` event covers all earlier missing sequence numbers up to its own sequence. Empty or partial replay responses fall back to a fresh `FullSync`.

The `EVENTS_REPLAY` query uses the same GraphQL aliases as `queueUpdates` (`addedItem: item`, `currentItem: item`) so the event processor can apply live and replayed events through the same code path.

`PlaybackStateChanged` events are excluded from the buffer. They broadcast at up to 3600/min during variable-speed playback and reuse the room's current sequence number instead of incrementing it, so buffering them would evict real queue events within seconds and hand replaying clients duplicate/non-monotonic sequences that fail the contiguity check above. `publishQueueEvent` skips buffering them and `getEventsSince` filters any out on read (defence for mixed-version rollouts); the live `queueUpdates` subscription still forwards them normally.

---

## Failure States and Recovery

### 1. Client Disconnection

Backend callback subscriptions use `withSubscriptionCleanup`. Native async
generators queue `return()` behind an outstanding `next()`; on a quiet feed,
that used to prevent both unsubscribe and graphql-ws's `onDisconnect` from
running. The wrapper owns the underlying source outside the generator, closes
it immediately on cancellation, and settles pending reads even during snapshot
loading. Late subscription setup is closed on arrival. Resolver failures still
reach GraphQL; initial snapshots, sequence filters, and per-event visibility
checks retain their existing behavior. Controller transformations consume a
bounded queue of relevant raw events, so stalled reads cannot accumulate an
unbounded promise chain or let playback noise evict LED changes. Controller
overflow evicts the oldest queue-only event first, protecting pending climb,
full-sync, and clearing LED updates from queue-mutation bursts. Retained events
stay in FIFO order; even an all-LED burst remains capped at 1,000 events by
dropping its oldest event when no queue-only event is available.

The 60-second persistence flush does not clear session grace timers. Empty
local rooms expire after their grace window and do not refresh Redis TTLs;
shutdown owns explicit disposal of session and participant timers.

```mermaid
sequenceDiagram
    participant C as Client
    participant WS as WebSocket
    participant G as graphql-ws Client

    Note over C,G: Connection Lost

    WS--xC: Connection closed
    G->>G: Detect disconnection
    G->>G: Start retry (attempt 1)
    G->>G: Wait 1s (exponential backoff)
    G->>WS: Reconnect attempt

    alt Reconnect succeeds
        WS->>G: Connected
        G->>G: Call onReconnect callback
        G->>WS: joinSession mutation
        WS-->>G: Session state
        G->>G: Delta sync or full sync
    else Reconnect fails
        G->>G: Retry with backoff
        Note over G: 1s → 2s → 4s → 8s → ... → 30s max
        Note over G: Up to 10 retries
    end
```

**Recovery mechanism:**

- Exponential backoff: 1s, 2s, 4s, 8s, 16s, 30s (max)
- Up to 10 retry attempts
- On reconnection: re-join session with the same `participantId` and sync state
- `graphql-ws` socket `closed`/`connected` events drive teardown and rejoin/resubscribe. Subscription `error`/`complete` handlers do not directly trigger reconnect; mobile clears subscription refs on socket close and reopens them only after the rejoin promise resolves.
- A wall move in flight across the reconnect survives the rejoin's FullSync and a "Must be in a session" refusal on the fresh socket: see [A wall move across a reconnect](#a-wall-move-across-a-reconnect-mobile).
- Delta sync attempted if gap ≤ 100 events and the replay buffer has contiguous coverage
- Falls back to full sync if the gap is too large, replay is incomplete, or the local hash disagrees despite no sequence gap
- Client-side supervisor detects stale connections and triggers reconnect (see [Client-Side Connection Supervisor](#client-side-connection-supervisor))

**Offline queue support:**

While disconnected (`isDisconnected` state in `useMutationGuard`), the client can continue operating on its local queue. The mutation guard allows local mutations once the session has been connected at least once:

- **All mutations** apply to local state immediately via the reducer
- **Additions** (addToQueue, setCurrentClimb) are buffered in a 500-item offline buffer (`useOfflineQueueBuffer`) for reconciliation on reconnect
- **Other mutations** (removeFromQueue, setQueue, setCurrentClimbQueueItem, mirrorClimb) apply locally only — they are not buffered because reconciling removals/reorders across multiple users is conflict-prone
- **Playlist suggestion source** changes are local-only UI state. Offline playlist activation can still replace local suggested items, but the source itself is not sent to the backend during reconciliation.
- **IndexedDB persistence** is enabled during offline party mode so the queue survives app restarts

On reconnect, the reconciliation hook (`useOfflineReconciliation`) waits for the FullSync event and then chooses a strategy:

- **Client wins** (full local state pushed via `setQueue`): when only 1 user is in the session, or when the server sequence number hasn't changed (no one else modified the queue while we were offline)
- **Server wins with additions merge** (default): server queue state is authoritative; only buffered additions are pushed via individual idempotent `addQueueItem` calls
- **Safety timeout**: if no FullSync arrives within 15 seconds, falls back to additions-only reconciliation against the current local queue

The FullSync handler in the event processor also merges offline-buffered items into the displayed queue for visual continuity — items the user added offline don't briefly disappear during the reconciliation window.

The UI shows the normal queue controls with a "Disconnected" indicator (CloudOff icon) instead of the blocking "Reconnecting..." spinner, so users can keep interacting.

### 2. Redis Connection Failure

```mermaid
sequenceDiagram
    participant B as Backend
    participant R as Redis
    participant PG as PostgreSQL

    B->>R: Publish event
    R--xB: Connection error

    alt Redis Required Mode
        B->>B: Throw error
        B->>B: Health check fails
    else Fallback Mode
        B->>B: Log error, continue
        B->>B: Local dispatch succeeds
        B->>PG: Write to Postgres directly
        Note over B: Other instances won't receive event
    end
```

**Key behavior:**

- If `REDIS_URL` is configured, Redis is **required** (fail-closed)
- Without Redis config: local-only mode (single instance)
- Publish failures logged but don't block local dispatch
- Health endpoint reports Redis status

### 3. PostgreSQL Write Failure

```mermaid
sequenceDiagram
    participant RM as RoomManager
    participant R as Redis
    participant PG as PostgreSQL

    Note over RM: Queue mutation occurs

    RM->>R: Update immediately (source of truth)
    RM->>RM: Schedule Postgres write (30s debounce)

    Note over RM,PG: After 30s debounce timer

    RM->>PG: Write queue state

    alt Write succeeds
        RM->>RM: Clear pending write
    else Write fails
        RM->>RM: Schedule retry (exponential backoff)
        Note over RM: 1s → 2s → 4s → ... → 30s max
        Note over RM: Up to 3 retries

        alt Max retries reached
            RM->>RM: Log error with state
            RM->>RM: Data may be lost
            Note over RM: Redis still has data
        end
    end
```

**Mitigation:**

- Redis is the real-time source of truth
- Postgres writes are debounced (30s) and retried
- Graceful shutdown flushes all pending writes
- Session can be recovered from Redis (4h TTL)

### 4. Session Restoration Race Condition

```mermaid
sequenceDiagram
    participant C1 as Client 1
    participant I1 as Instance 1
    participant R as Redis Lock
    participant I2 as Instance 2
    participant C2 as Client 2

    C1->>I1: Join session (not in memory)
    C2->>I2: Join session (not in memory)

    I1->>R: acquireLock(session:restore:id)
    R-->>I1: Lock acquired ✓

    I2->>R: acquireLock(session:restore:id)
    R-->>I2: Lock NOT acquired
    I2->>I2: Wait with exponential backoff

    I1->>R: Restore session from Redis/Postgres
    I1->>R: releaseLock()

    I2->>I2: Check if session now in memory
    I2->>I2: Proceed with join
```

**Lock mechanism:**

- Redis-based distributed lock (10s TTL)
- Lua script ensures only owner can release
- Backoff waiting: 50ms → 100ms → 200ms → ... (5 attempts)

### 5. State Hash Mismatch (Drift Detection)

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server

    Note over C: Every 60 seconds

    C->>C: Compute local hash
    C->>C: Compare to last server hash

    alt Hashes match
        C->>C: State verified ✓
    else Hashes differ
        C->>C: Log "State drift detected"
        C->>S: Trigger resync
        S->>S: Re-join session
        S->>C: FullSync event
        C->>C: Apply full state
    end
```

**Additional checks:**

- Current climb must exist in queue
- Sequence numbers must increment by 1
- Hash updated after each delta event
- The comparison and backoff live in the shared sync gate's `verifyLocalHash()`: after `RESYNC_LOOP_THRESHOLD` (3) consecutive resyncs against the _same_ unchanging server hash, the gate returns a `backoff` verdict — the client reports to Sentry once per drift streak and stops refiring the per-minute resync (issue #2359). The counter resets when the hashes agree again or the server hash changes.

### 6. Queue Item Corruption Detection

The client detects and recovers from corrupted queue items (null/undefined entries) that may occur due to server bugs, network issues, or state corruption.

```mermaid
sequenceDiagram
    participant R as queueReducer
    participant PS as PersistentSession
    participant S as Server

    S->>R: FullSync / queue update payload
    R->>R: Filter null / climbless items

    alt No corrupted items
        R->>R: needsResync stays false
    else Corrupted items filtered
        R->>R: Set needsResync = true
        PS->>PS: Consult sync gate cooldown (30s)

        alt Within cooldown
            PS->>PS: Keep locally filtered state
            PS->>PS: Log error (Sentry)
            Note over PS: Prevents resync storms
        else Cooldown expired
            PS->>PS: Log error (Sentry)
            PS->>S: Trigger resync
            S->>PS: FullSync event
            PS->>R: Apply clean state
        end
        PS->>R: CLEAR_RESYNC_FLAG
    end
```

**Corruption sources:**

- Server sends malformed queue data
- State corruption during delta sync
- Race conditions in event handling

**Detection points:**

1. **Reducer (`INITIAL_QUEUE_DATA` / `UPDATE_QUEUE`)**: filters null/climbless items out of every incoming full payload and raises the `needsResync` flag when it filtered anything — reducer state can never contain nulls post-dispatch, so there is no separate local re-filtering step
2. **Action mapper**: `QueueItemAdded` events with no item payload are ignored (sequence tracking still advances)

**Resync cooldown:**

- 30 second cooldown between corruption-triggered resyncs, owned by the shared sync gate (`evaluateCorruption()` in `@boardsesh/queue-runtime`)
- Prevents infinite loop if server keeps returning corrupted data
- During cooldown: keep the reducer-filtered local state instead of resyncing
- All corruption events logged at `logger.error` level (see [Backend Logging](logging.md)) for Sentry visibility

**Implementation:**

- `computeQueueStateHash()` defensively filters null/undefined items
- `useSessionSubscriptions` watches the reducer's `needsResync` flag, consults `syncGate.evaluateCorruption()`, then acknowledges the flag via `CLEAR_RESYNC_FLAG`
- The gate is reset on connection teardown, so a new session starts with a fresh cooldown

### 7. Subscription Error / Complete

```mermaid
sequenceDiagram
    participant C as Client
    participant PS as PersistentSession
    participant S as Server

    S->>PS: Subscription error/complete
    PS->>PS: Clean up subscription ref
    PS->>PS: Set error state

    Note over PS: graphql-ws handles reconnection

    PS->>S: Automatic reconnect
    S->>PS: Connected
    PS->>PS: Re-join session
    PS->>PS: Re-establish subscriptions
```

### 8. WebSocket Auth Rejection Recovery (mobile / Expo web)

The React Native app and its Expo-web build share one GraphQL-WS transport (`packages/mobile/src/lib/graphql/ws-client-core.ts`, `createWsClientModule`), forked per platform only in how the socket is built — `ws-client.ts` drops React Native's `Origin` header; `ws-client.web.ts` uses the standard browser `WebSocket` — and in which auth store / interceptor supplies the credential helpers. Everything security-sensitive below lives in the shared core so a fix lands once.

**Transport-boundary 4401→4403 remap.** The backend closes a rejected-auth handshake with **4401**. graphql-ws treats 4401 as fatal _before_ it calls `shouldRetry`, so a raw 4401 would abort every active subscription. The transport wraps the underlying socket in `AuthAwareWebSocket` (referenced in the platform tests by the aliases `NativeAppWebSocket` / `BrowserAuthWebSocket` — they are the same class, differing only by injected `createSocket`). It intercepts the socket's `onclose`: a 4401 is held back while a **single-flight** credential recovery (`recoverRejectedAuthentication`) runs, then delivered up to graphql-ws as **4403**. Because 4403 is not in graphql-ws' fatal-code list, the singleton client and its operations survive and reconnect through the normal retry + resubscribe loop. The two codes live in one module, `ws-auth-close-codes.ts` (`AUTH_REJECTED_CLOSE_CODE` = 4401, `AUTH_REFRESH_RETRY_CLOSE_CODE` = 4403), imported by both the transport and the session engine so they can never silently diverge. (`AuthAwareWebSocket` also forwards `addEventListener`/`removeEventListener` defensively; graphql-ws drives it only through the `on*` handlers today.)

**Credential-generation guard.** Each socket captures the current credential generation (`captureAuthCredentialGeneration`) when it opens. The recovery result is turned into a retryable 4403 only if that generation is still current when the recovery settles — a login/logout queued mid-recovery supersedes the old socket, whose close then stays fatal (4401) rather than resurrecting under a new account. The recovery uses `recoverAuthRejection` (a force-refresh, not the expiry-gated `ensureFreshToken`) because a server-revoked token can still be unexpired; its in-flight promise is shared with the HTTP 401 path so a simultaneous 401 + 4401 refreshes once.

**`connection_init` gate.** A retry created by a 4401 can open before the forced refresh finishes. `connectionParams` holds `connection_init` until any in-flight recovery for the current generation settles, then re-checks the generation and runs `ensureFreshToken`, so a reconnect never re-presents the rejected token.

**Subscription retention (`use-session-realtime.ts`).** Unlike an ordinary socket drop, the 4401→4403 retry must keep established graphql-ws operations alive — cancelling them would drop the lazy client's active-operation count to zero and abort the very retry the transport just initiated. The session engine's `closed` handler detects `AUTH_REFRESH_RETRY_CLOSE_CODE` and, when subscriptions are established, preserves them across the reconnect (rejoining via `JOIN_SESSION`, then releasing the retained handles only after the fresh subscriptions are in place so the count never reaches zero). The backend's authenticated durable-membership fast path re-authorizes the resubscription in parallel.

**`authTransportRevision` restart (Expo web only).** On native the token lives in secure storage and `connectionParams` re-reads a fresh one on every reconnect, so a credential change needs no effect restart — `useAuthTransportRevision` is a constant `0` there (`auth-transport-revision.ts`). On Expo web the session lives in the NextAuth cookie, so an in-memory browser credential change (a login, or a switch to a different account) can't be observed by the socket alone. The auth provider calls `bumpAuthTransportRevision()` on such a change (`auth-transport-revision.web.ts`, a `useSyncExternalStore` counter); that value is a dependency of `useSessionRealtime`'s effect, so bumping it tears the session effect down and re-runs it, re-establishing every subscription over a fresh transport bound to the new identity.

---

## Client-Side Connection Supervisor

The `WebSocketConnectionManager` (`packages/web/app/lib/realtime/websocket-connection-manager.ts`) is a singleton that sits between the raw `graphql-ws` clients and the React UI. It provides health monitoring, staleness detection, and a unified connection state for the reconnect UX.

### Architecture

```
graphql-ws Client(s)
        │
        │  on('connected' | 'closed' | 'ping' | 'pong' | 'error' | ...)
        ▼
┌──────────────────────────────┐
│  WebSocketConnectionManager  │  (singleton)
│                              │
│  - Registered clients map    │
│  - Primary name selection    │
│  - Health check interval     │
│  - Visibility change handler │
└──────────┬───────────────────┘
           │  subscribe(snapshot)
           ▼
┌──────────────────────────────┐
│  WebSocketConnectionProvider │  (React context)
│                              │
│  - Exposes state, error,     │
│    lastActivity, name        │
│  - forceReconnect() action   │
└──────────────────────────────┘
```

### Connection States

| State          | Meaning                                         |
| -------------- | ----------------------------------------------- |
| `idle`         | No clients registered                           |
| `connecting`   | Client is establishing a WebSocket connection   |
| `connected`    | Client connected and receiving keep-alive pongs |
| `reconnecting` | Connection lost — `graphql-ws` is retrying      |
| `stale`        | No activity received within `STALE_GRACE_MS`    |
| `error`        | Client reported an error event                  |

### Health Check

A 1-second interval (`HEALTH_CHECK_INTERVAL_MS`) monitors each registered client:

1. If `document.visibilityState !== 'visible'`, skip (avoid terminating background tabs).
2. If `Date.now() - lastActivity > STALE_GRACE_MS` (25s), mark the client as `reconnecting` and call `client.terminate()` to force a fresh connection.

This catches silent connection deaths that are common on iOS Safari when the app is backgrounded and the OS kills the socket without a close frame.

### Visibility Change Handler

When the page returns to the foreground (`visibilitychange` → `visible`):

- If the primary client's `lastActivity` exceeds `STALE_GRACE_MS`, or its state is `error`/`reconnecting`, immediately call `forceReconnect()`.

This provides instant recovery when users switch back to the Boardsesh tab.

### Multi-Client Support

Multiple `graphql-ws` clients can be registered simultaneously (e.g., one for queue subscriptions, one for session control). Each is tracked independently with its own state and activity timestamp. The `primaryName` determines which client's state is surfaced to the UI — it auto-promotes to `'session'` on registration and can be switched via `setPrimaryName()`.

### Lifecycle

- **Registration**: `registerClient(client, name)` attaches event listeners and returns an `unregister` function.
- **Unregister**: Removes all event listeners and deletes the client from the map. When the last client is removed, state returns to `idle`.
- **Dispose**: `dispose()` removes the `visibilitychange` listener and clears the health check interval. Used during HMR teardown.

### SSR Shim

On the server (`typeof window === 'undefined'`), the exported `connectionManager` is a no-op shim with the same interface, returning `idle` state. This allows importing in server components without conditional guards.

### Reconnect UX

The `QueueControlBar` reads connection state from the provider. When `state` is `reconnecting`, `stale`, or `error`:

1. The normal climb info is replaced with a spinner and "Reconnecting..." / "Connection error – retrying..." message.
2. A "Cancel" button reveals a confirmation row: "Leave session" (calls `endSession` or `disconnect`) vs "Keep reconnecting".
3. When the connection recovers, the bar automatically returns to normal.

---

## Data Persistence Strategy

### Hybrid Storage Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         Write Path                               │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│   Queue Mutation ──────► Redis (immediate)                       │
│         │                                                        │
│         └──────────────► Postgres (30s debounced)                │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                         Read Path                                │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│   Get State ──► Redis (hot cache) ──► Postgres (cold storage)   │
│                      │                       │                   │
│                      ▼                       ▼                   │
│                 Active sessions         Dormant sessions         │
│                 (< 4 hours)             (> 4 hours)              │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### Postgres-Only Fallback (Single Instance Mode)

When Redis is unavailable, RoomManager falls back to **Postgres-only mode**:

- Queue mutations write **directly to Postgres** (no debouncing, since there's no Redis to serve as a fast read layer)
- Session restoration from Redis is skipped; only Postgres restoration is available
- Distributed state (cross-instance leader election, connection tracking) is disabled
- This mode only supports a single backend instance (no horizontal scaling)

### Session State Tiers

| Tier     | Storage           | TTL        | Use Case                                                                           |
| -------- | ----------------- | ---------- | ---------------------------------------------------------------------------------- |
| **Hot**  | In-Memory + Redis | 4 hours    | Active sessions with connected users                                               |
| **Warm** | Redis only        | 4 hours    | No connected users, but fast restoration is still available                        |
| **Cold** | PostgreSQL        | Indefinite | Durable session rows, including dormant sessions restorable until explicitly ended |

### Participant Tracking (Postgres)

Session participation is tracked in two layers:

| Layer                     | Table / Key                           | Granularity               | Lifetime           |
| ------------------------- | ------------------------------------- | ------------------------- | ------------------ |
| **Real-time** (Redis)     | `boardsesh:session:{id}:participants` | Per stable participant ID | Ephemeral (4h TTL) |
| **Historical** (Postgres) | `board_session_participants`          | Per authenticated user    | Permanent          |

**`board_session_participants`** records one row per (session_id, user_id) with a `joined_at` timestamp. It is upserted (`ON CONFLICT DO NOTHING`) when an authenticated user joins a session. Rows are never deleted on disconnect — they serve as a permanent historical record of who participated.

> **Note:** The legacy `board_session_clients` table (one row per WebSocket connection) has been dropped. Leader state is managed exclusively in Redis via the `DistributedStateManager`.

### Key Redis Data Structures

**Session State (RedisSessionStore):**

```
boardsesh:session:{id}              # Hash - session data (queue, version, etc.)
boardsesh:session:{id}:users        # Hash - connected users (legacy)
boardsesh:session:{id}:events       # List - event buffer (delta sync)
boardsesh:session:active            # Set - active session IDs
boardsesh:session:recent            # Sorted Set - recent sessions (by time)
boardsesh:lock:session:restore:{id} # String - distributed lock (10s TTL)
```

**Distributed State (DistributedStateManager):**

```
boardsesh:conn:{connectionId}       # Hash - connection data (1h TTL, refreshed on activity)
boardsesh:session:{id}:members      # Set - connection IDs in session (4h TTL)
boardsesh:session:{id}:participants # Set - stable participant IDs in session (4h TTL)
boardsesh:participant:{id}:{pid}    # Hash - participant presence data and connectionState
boardsesh:participant:{id}:{pid}:connections # Set - live connection IDs for one participant
boardsesh:session:{id}:leader       # String - leader connection ID (4h TTL)
boardsesh:session:{id}:restCadence  # Hash { rev, doc } - crew rest clock + its revision (4h TTL, refreshed while active)
boardsesh:instance:{id}:conns       # Set - connections owned by instance (2h TTL, refreshed on heartbeat)
boardsesh:instance:{id}:heartbeat   # String - instance heartbeat timestamp (60s TTL, refreshed every 30s)
```

**Pub/Sub Channels:**

```
boardsesh:queue:{sessionId}         # Queue events (add, remove, reorder, etc.)
boardsesh:session:{sessionId}       # Session events (join, leave, leader change)
boardsesh:board:{boardId}           # Board-presence "now on the wall" events
```

**Board Presence (PubSub):**

These PubSub data keys are intentionally documented as implemented. Unlike the
pub/sub channels above and the `DistributedStateManager` keys, they currently
omit the `boardsesh:` namespace prefix.

```
board:{boardId}:history             # List - latest BoardPresenceClimb payloads, newest first
board:{boardId}:seq                 # String/integer - per-board monotonic event sequence
board:{boardId}:writer              # String - current connection-holder emitter id
board:{boardId}:lastReport          # String - "emitter|climb|angle|mirrored" write-dedup marker (10s)
presence:board:{boardId}:user:{id}  # String - proof-of-presence stamp for report authorization
```

Board presence is a separate pub/sub domain from party sessions. `resolveBoardForSerial` maps a BLE serial to one active `user_boards.id`; `resolveBoardForConfig` maps serial-less hardware to one hidden system-owned board per normalized `(boardType, layoutId, sizeId, setIds)` config. `reportBoardClimb` requires a live proof-of-presence stamp for that board before it publishes a `BoardClimbSet` event. The report path is pipelined: `pubsub.getBoardReportGate` reads membership + first-seen + the dedup marker + the current writer in one round trip, and `pubsub.commitBoardClimb` writes the history append, the writer hand-off (atomic `SET ... GET`), the dedup marker, and the session→board mapping in another. An identical retry (same emitter, climb, angle, and orientation) within the 10 s dedup window is accepted as a no-op while that emitter still holds the wall. `BoardPresenceClimb.mirrored` is the orientation the reporter says it wrote to the wall (the phone sends the committed queue occurrence's orientation, which its auto-sender actually lit). It is part of the dedup marker, so flipping a lit climb is a new report with its own history entry. Null means unknown: an older reporter that sent nothing, or a durable `board_climb_events` row, which has no orientation column. Undo and kiosk relight prefer the recorded orientation, including an explicit un-mirrored value. When it is absent, they use a matching queue occurrence only if its climb UUID is unambiguous, then fall back to un-mirrored.

Redis-backed deployments keep the last 50 climbs with a 1-week key TTL (`BOARD_HISTORY_TTL`). History reads additionally enforce a rolling seven-day display-time cutoff per entry, so a refreshed Redis key cannot expose older rows. The raw store remains available to current-climb, clear, and holder resolution. Late subscribers can backfill before listening to `boardsesh:board:{boardId}`; the Redis seq counter shares that TTL, but PostgreSQL `user_boards.presence_seq` is the production authority for every reservation, including stats and connection events without durable climb rows. Redis INCR only supplies a candidate; counter expiry, flush, or failover cannot regress the published sequence. Local-only deployments dispatch live board-presence events in process and keep proof-of-presence in memory with scheduled TTL cleanup; they do not provide board history backfill across process restarts.

### Graceful Shutdown

```mermaid
sequenceDiagram
    participant P as Process
    participant RM as RoomManager
    participant DS as DistributedState
    participant R as Redis
    participant PG as PostgreSQL
    participant WS as WebSocket

    P->>P: SIGTERM received
    P->>RM: shutdown()
    RM->>RM: flushPendingWrites()

    loop For each pending session
        RM->>RM: Clear debounce timer
        RM->>PG: Write queue state
    end

    RM->>DS: stop()
    DS->>DS: Stop heartbeat interval

    loop For each connection on this instance
        DS->>R: Remove connection data
        DS->>R: Remove from session members
        DS->>R: Elect new leader if needed
    end

    DS->>R: Remove instance tracking keys
    DS-->>RM: Cleanup complete

    RM-->>P: Shutdown complete

    P->>WS: Close all connections
    WS->>WS: Send close frame (1000)

    P->>R: Disconnect
    P->>P: Exit
```

### Dead Connection and Instance Detection

The system uses multiple layers to detect and clean up dead connections:

**1. WebSocket Ping/Pong (30s interval)**

The WebSocket server pings every connected client every 30 seconds. If a client doesn't respond with a pong before the next ping cycle, the socket is terminated. This detects half-open TCP connections caused by network drops (phone sleep, WiFi switch, browser tab killed without close frame). When `terminate()` is called, the `ws` close event fires, graphql-ws triggers `onDisconnect`, and the existing Redis cleanup runs. Dead connections are detected within 30–60 seconds.

**2. Instance Heartbeat (60s TTL, refreshed every 30s)**

```
boardsesh:instance:{id}:heartbeat = timestamp (60s TTL)
```

When an instance dies unexpectedly, its heartbeat key expires after 60 seconds.

**3. Active Dead Instance Cleanup**

The `DistributedStateManager` actively discovers and cleans up dead instances:

- **On startup**: `cleanupDeadInstanceConnections()` runs asynchronously after the first heartbeat
- **Periodically**: Piggybacks on the 30s heartbeat cycle, running every 4th heartbeat (~2 minutes)

The cleanup process:

1. SCANs for `boardsesh:instance:*:conns` keys
2. Checks if the corresponding heartbeat key exists (skip current instance)
3. For each dead instance: fetches its connection IDs, groups by session
4. Deletes all orphaned connection hashes and instance tracking keys
5. Runs `PRUNE_STALE_SESSION_MEMBERS_SCRIPT` (Lua) per affected session to atomically remove stale members and re-elect leader if needed

**4. Active Session Stale Member Cleanup**

On the same ~2 minute cadence, each instance also prunes stale members from sessions it participates in. This catches edge cases where a connection on the current instance died between ping intervals (e.g., race between ping check and socket termination).

**5. Self-Healing Reads**

Even between cleanup cycles, stale entries never inflate participant counts:

- `getSessionMemberCount()` pipelines `EXISTS` checks against each member's connection hash — only live connections are counted
- `getSessionMembers()` filters out members whose connection data is missing **and** fires a background cleanup to remove stale IDs from the Redis set
- `hasSessionMembers()` delegates to the filtered count

**6. TTL Self-Healing (defense in depth)**

| Key                                 | TTL        | Refreshed                |
| ----------------------------------- | ---------- | ------------------------ |
| `boardsesh:conn:{id}`               | 1 hour     | On client activity       |
| `boardsesh:instance:{id}:conns`     | 2 hours    | On every heartbeat (30s) |
| `boardsesh:instance:{id}:heartbeat` | 60 seconds | Every 30s                |
| `boardsesh:session:{id}:members`    | 4 hours    | On join/leave/refresh    |

Even if all active cleanup fails, orphaned data expires naturally via these TTLs.

---

## Controller Events (ESP32 Integration)

The backend supports ESP32 controllers that bridge between official Kilter/Tension apps and BoardSesh sessions. Controllers receive LED updates and can send detected climbs back to the session.

### Authentication

Controllers authenticate using API keys passed in the WebSocket connection params (not in GraphQL variables):

```javascript
// graphql-ws protocol connection_init
{
  "type": "connection_init",
  "payload": {
    "controllerApiKey": "your-64-char-hex-key"
  }
}
```

The backend extracts this from `connectionParams.controllerApiKey` during the `onConnect` hook and stores `controllerId` and `controllerApiKey` in the connection context.

### Authorization Flow

1. **User Registration** (Web UI)
   - User visits Settings > ESP32 Controllers
   - Clicks "Add Controller" and configures board type, layout, size, sets
   - Receives a 64-character hex API key (shown once, must save it)

2. **Session Authorization** (Automatic)
   - When user calls `joinSession` mutation (authenticated)
   - Backend auto-authorizes all user's controllers for that session
   - Sets `authorizedSessionId` column in database

3. **Controller Connection** (ESP32)
   - ESP32 connects with API key in `connection_init` payload
   - Backend validates key and populates context with controller info

4. **Subscription Authorization**
   - Controller subscribes to `controllerEvents(sessionId)`
   - Backend verifies controller is authorized for that session
   - Throws error if not: "Controller not authorized for session"

5. **Mutation Authorization**
   - Controller calls `setClimbFromLedPositions(sessionId, frames)`
   - Backend verifies session authorization before processing

### Controller Subscription

```graphql
subscription ControllerEvents($sessionId: ID!) {
  controllerEvents(sessionId: $sessionId) {
    ... on LedUpdate {
      commands {
        position
        r
        g
        b
      }
      climbUuid
      climbName
      climbGrade
      boardPath
      angle
    }
    ... on ControllerPing {
      timestamp
    }
  }
}
```

### Events

| Event                 | Description                                                  |
| --------------------- | ------------------------------------------------------------ |
| `LedUpdate`           | LED commands for current climb (RGB values and positions)    |
| `ControllerQueueSync` | Full queue state sync (sent on connection and queue changes) |
| `ControllerPing`      | Keep-alive ping (not currently implemented)                  |

### LedUpdate Fields

| Field           | Type   | Description                                                                                                                                                                |
| --------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `commands`      | Array  | LED positions with RGB values                                                                                                                                              |
| `queueItemUuid` | String | UUID of the queue item (for navigation)                                                                                                                                    |
| `climbUuid`     | String | Unique identifier for the climb                                                                                                                                            |
| `climbName`     | String | Display name of the climb                                                                                                                                                  |
| `climbGrade`    | String | The climb difficulty/grade (e.g., "V5", "6a/V3")                                                                                                                           |
| `gradeColor`    | String | Hex color for the grade (e.g., "#00FF00")                                                                                                                                  |
| `boardPath`     | String | Board configuration path for context-aware operations (e.g., "kilter/1/12/1,2,3/40")                                                                                       |
| `angle`         | Int    | Board angle in degrees                                                                                                                                                     |
| `clientId`      | String | Identifier of client that initiated the change (used by ESP32 to decide whether to disconnect BLE client - if clientId matches ESP32's MAC, it was self-initiated via BLE) |
| `navigation`    | Object | Navigation context with previousClimbs, nextClimb, currentIndex, totalCount                                                                                                |

### ControllerQueueSync Fields

| Field          | Type  | Description                                                        |
| -------------- | ----- | ------------------------------------------------------------------ |
| `queue`        | Array | Array of queue items with uuid, climbUuid, name, grade, gradeColor |
| `currentIndex` | Int   | Index of the current climb in the queue (-1 if none)               |

### LED Color Mapping

| Hold State | RGB Value             |
| ---------- | --------------------- |
| STARTING   | (0, 255, 0) Green     |
| FINISH     | (255, 0, 255) Magenta |
| HAND       | (0, 255, 255) Cyan    |
| FOOT       | (255, 170, 0) Orange  |

### Controller Mutations

```graphql
# Send detected climb from Bluetooth
mutation SetClimbFromLeds($sessionId: ID!, $frames: String) {
  setClimbFromLedPositions(sessionId: $sessionId, frames: $frames) {
    matched
    climbUuid
    climbName
  }
}

# Navigate queue via hardware buttons (previous/next)
# queueItemUuid is preferred for direct navigation (most reliable)
# direction is used as fallback when queueItemUuid not found
mutation NavigateQueue($sessionId: ID!, $direction: String!, $queueItemUuid: String) {
  navigateQueue(sessionId: $sessionId, direction: $direction, queueItemUuid: $queueItemUuid) {
    uuid
    climb {
      name
      difficulty
    }
  }
}

# Heartbeat to update lastSeenAt
mutation Heartbeat($sessionId: ID!) {
  controllerHeartbeat(sessionId: $sessionId)
}
```

### Queue Navigation

The `navigateQueue` mutation allows ESP32 controllers to browse the queue via hardware buttons:

| Parameter       | Type    | Description                                                |
| --------------- | ------- | ---------------------------------------------------------- |
| `sessionId`     | ID!     | Session to navigate within                                 |
| `direction`     | String! | "next" or "previous" (fallback if queueItemUuid not found) |
| `queueItemUuid` | String  | Direct navigation to specific queue item (preferred)       |

**Navigation Flow:**

1. ESP32 maintains local queue state from `ControllerQueueSync` events
2. On button press, ESP32 calculates the target item locally (optimistic update)
3. ESP32 sends `navigateQueue` with the target `queueItemUuid`
4. Backend updates current climb and broadcasts `CurrentClimbChanged`
5. ESP32 receives `LedUpdate` with new climb data

**Debounce Behavior:**

- Navigation mutations are debounced with a 100ms delay to prevent WebSocket disconnection from rapid button presses
- UI updates immediately (optimistic), but only ONE mutation is sent after 100ms of button inactivity
- Example: Pressing "next" 10 times quickly results in 10 immediate display updates but only 1 mutation (to the final position)
- During rapid navigation, incoming `LedUpdate` events skip queue index sync to preserve optimistic state
- Only one mutation can be in-flight at a time; new mutations wait for the previous to complete

### Manual Authorization

If auto-authorization doesn't apply (e.g., controller owner is not in session), use:

```graphql
mutation AuthorizeController($controllerId: ID!, $sessionId: ID!) {
  authorizeControllerForSession(controllerId: $controllerId, sessionId: $sessionId)
}
```

Requires user authentication and controller ownership.

---

## Configuration

### Environment Variables

| Variable        | Description             | Default                |
| --------------- | ----------------------- | ---------------------- |
| `REDIS_URL`     | Redis connection string | None (local-only mode) |
| `PORT`          | HTTP/WS server port     | 8080                   |
| `BOARDSESH_URL` | Allowed CORS origin     | https://boardsesh.com  |

### Timeouts and Limits

| Setting                 | Value                        | Purpose                                   |
| ----------------------- | ---------------------------- | ----------------------------------------- |
| Retry attempts          | 10                           | WebSocket reconnection                    |
| Max retry delay         | 30s                          | Exponential backoff cap                   |
| Keep-alive interval     | 10s                          | Connection health check                   |
| Mutation timeout        | 30s                          | Prevent hanging mutations                 |
| Redis TTL               | 4 hours                      | Session cache expiry                      |
| Postgres debounce       | 30s                          | Batch writes                              |
| Event buffer size       | 100                          | Delta sync limit                          |
| Event buffer TTL        | 5 min                        | Old events cleanup                        |
| Board history size      | 50                           | Board-presence backfill limit             |
| Board history TTL       | 1 week (`BOARD_HISTORY_TTL`) | Board-presence history expiry             |
| Board report dedup      | 10s                          | Write-side retry idempotency window       |
| Board membership TTL    | 12 hours                     | Proof-of-presence report window           |
| Hash verification       | 60s                          | State drift detection                     |
| Subscription queue      | 1000                         | Max pending events                        |
| Connection TTL          | 1 hour                       | Distributed connection expiry             |
| WebSocket ping interval | 30s                          | Dead connection detection                 |
| Instance heartbeat      | 30s                          | Heartbeat update interval                 |
| Instance heartbeat TTL  | 60s                          | Dead instance detection                   |
| Session members TTL     | 4 hours                      | Matches session TTL                       |
| Session grace period    | 60s                          | In-memory retention after last disconnect |

---

## iOS Live Activity Integration

> **Note (Capacitor retired):** the iOS Live Activity stack described here was first built
> in the Capacitor app at repo-root `mobile/`. That app has been removed from the repo; the
> live implementation now ships in the React Native app under
> `packages/mobile/modules/live-activity/ios/`. The `mobile/ios/App/...` paths below refer
> to the original Capacitor layout and have not all been reconciled to the RN file names
> (e.g. the Capacitor `LiveActivityPlugin.swift` is the Expo `LiveActivityModule.swift`, and
> the `.entitlements` are now generated from `app.config.ts`). Full reconciliation of this
> doc is tracked in issue #3176.

In the Capacitor app, the JavaScript webapp ran inside a single webview and owned the `graphql-ws` WebSocket connection (the same client as the browser path); the RN app is fully native and no longer loads the web UI. The native side carried over: a separate `SessionWebSocketManager` holds its own `URLSessionWebSocketTask` purely to feed the Live Activity widget — the JS-side WebSocket is suspended when the phone is locked, so without the native connection the lock-screen widget would freeze the moment the app goes to background. APNs push notifications carry the same queue updates to the Live Activity once both the app and the native WS are suspended (see [Live Activity Push Notifications](#live-activity-push-notifications-apns) below).

The earlier multi-webview + native-WebSocket bridge architecture (Capacitor plugin proxying the JS layer through `URLSessionWebSocketTask`) was removed when main reverted the multi-webview / native tab bar work (#1803). Today there is no `NativeWebSocketPlugin` and no JS-side `NativeWSClient`; iOS uses the same browser-based `graphql-ws` client as web and Android.

### Architecture

```
JS webview (graphql-ws Client)
  │ subscribes to queueUpdates(sessionId:)
  │ runs mutations + receives delta events
  ▼
GraphQL Backend ◄────────────────────────┐
  │                                      │
  │ in parallel, while the app is        │
  │ foregrounded:                        │
  ▼                                      │
SessionWebSocketManager (native)         │
  │ second graphql-ws connection         │
  │ same queueUpdates subscription       │
  │ onQueueStateChanged callback         │
  ▼                                      │
LiveActivityManager.updateActivity(...)  │
  │ Activity.update(content)             │
  ▼                                      │
Lock Screen / Dynamic Island             │
  ▲                                      │
  │ when the phone is locked, native     │
  │ WS dies; the Live Activity widget    │
  │ is refreshed instead by APNs pushes  │
  │ delivered to its ActivityKit         │
  │ pushType: .token callback ───────────┘
```

### Why a Second Connection (and Not a Bridge)

A bridge would be cheaper on the server side, but the trade-offs ended up favouring two independent connections:

- The webview can rebuild its WebSocket from JS state in milliseconds; the native side wakes from background separately and reuses a long-lived task. Coupling them through a bridge meant a webview reload could cascade into a native reconnect (or vice versa) and observed in production as bursts of disconnect / reconnect storms.
- Live Activity push tokens live on the native side. Keeping the ActivityKit lifecycle co-located with the connection that drives it is simpler than synchronising it across the bridge.
- The 2× server connection cost is bounded — only foregrounded iOS sessions pay it, and even then the second connection consumes only what's needed to drive Live Activity updates.

### Native Live Activity WebSocket — Scope

`SessionWebSocketManager` is purposely narrow:

- One `URLSessionWebSocketTask`, one `queueUpdates(sessionId:)` subscription, one `onQueueStateChanged` callback.
- Its `joinSession` sends only `sessionId` and `boardPath`, no name or avatar. It authenticates as the signed-in climber, so it shares their participant row, and the server fills in their profile (see Stable Participant Identity, #7018).
- No external-subscription registration API — the JS side does all of its own subscribing.
- The same `graphql-transport-ws` handshake (`connection_init` with optional `authToken`, `connection_ack`, `subscribe`, `next`, `complete`, ping/pong) as the JS client.
- Exponential reconnection backoff: 1s, 2s, 4s, 8s, 16s, capped at 30s. Reconnect stops on intentional disconnect (`endSession`, app termination).
- Stale-date handling: 3-minute stale window refreshed every 60s by the ping timer. After force-quit or crash, the Live Activity goes stale within 3 minutes instead of lingering for 30.
- A `FullSync` with nothing current lands on `queue[historyCount]`, the head of Up next (F3, `docs/product/current-climb-outside-queue.md`). It used to land on index 0, History's oldest climb. With Up next empty the index is `queue.count`, one past the end on purpose: no frame is built, nothing reads as current, and the lock screen's Previous lands on History's newest climb, as the server's does. The subscription selects `QueueState.historyCount`; a backend without the field rejects the document with a validation error, and the socket resubscribes once on the same connection with the same document minus that line, which reads as index 0. Each new connection tries the `historyCount` document first. `NATIVE_IOS_QUEUE_UPDATES` in `packages/shared/graphql` mirrors the Swift text, and the `train-schema-on-main` CI step validates it against `main`'s schema.
- Three limits of that rule, all on the iOS lock screen. (1) The shared snapshot keeps only an index, so nothing marks the Up next head as "not current yet": the lock-screen Next steps to Up next[1]. Over REST the server still lights Up next[0], so the wall shows Up next[1] for one round trip and the lock screen snaps back; over the socket fallback (a retryable REST failure), in a session inside `QUEUE_NOW_SLOT_PERCENT`, the server reads Up next[1] as a queue-row pick and moves it in front of Up next[0]. Before this change the same tap lit `queue[1]`, a History climb, so neither is a regression. (2) JS writes the same snapshot. Until a bundle runs in now-slot mode (`queue-now-slot` on and the server probe passing), JS still falls back to `queue[0]` with nothing current, at the same sequence, so the lock screen shows History's oldest climb or Up next[0] depending on which writer ran last, and every reconnect's `FullSync` moves it back to Up next[0]. Turning `queue-now-slot` off doesn't restore index 0 on native; the binary decides that. (3) JS in now-slot mode sends no climb with an empty Up next and so does native, so the frame from before stays up until the next climb is current.

### Thread Safety

All mutable state in `SessionWebSocketManager` is protected by a serial `DispatchQueue` (`stateQueue`). Publicly exposed properties (`isConnected`, `reconnectAttempt`, `sessionId`, `authToken`, …) use thread-safe computed accessors that read through `stateQueue.sync`. Internal code on `stateQueue` accesses the backing `_`-prefixed properties directly to avoid reentrant deadlock (`DispatchQueue` is not reentrant). Delegate callbacks (`onQueueStateChanged`) are dispatched to the main queue so Capacitor / UIKit calls never block `stateQueue`.

### App Group + Keychain Shared State

The main app and widget extension share data through two channels:

**App Group (`group.com.boardsesh.app`) UserDefaults** — board details, queue, and ephemeral navigation state. Stored in plaintext on disk inside the App Group container; appropriate for non-secret data only.

| Key                                                         | Type       | Purpose                                           |
| ----------------------------------------------------------- | ---------- | ------------------------------------------------- |
| `bs_queue_items`                                            | JSON array | Serialized `SharedQueueItem` list                 |
| `bs_current_index`                                          | Int        | Current position in queue                         |
| `bs_session_id`                                             | String     | Active session identifier                         |
| `bs_server_url`                                             | String     | Backend URL for thumbnail fetching                |
| `bs_board_name`, `bs_layout_id`, `bs_size_id`, `bs_set_ids` | String/Int | Board details for thumbnail URL construction      |
| `bs_pending_action`                                         | String     | Widget→app navigation request ("next"/"previous") |

**Shared Keychain (`group.com.boardsesh.app` access group)** — Bearer credentials only. Encrypted at rest, hardware-backed, accessible only to processes that declare the `keychain-access-groups` entitlement. Accessibility is `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` so the widget extension can read them while the device is locked (after the first post-boot unlock), without syncing them into iCloud Keychain backups.

| Key (account name)   | Stored by            | Read by              | Purpose                                                                                  |
| -------------------- | -------------------- | -------------------- | ---------------------------------------------------------------------------------------- |
| `bs_auth_token`      | `LiveActivityPlugin` | `LiveActivityPlugin` | User's Bearer token attached to GraphQL `register…`/`unregister…ActivityPushToken` calls |
| `bs_live_push_token` | `LiveActivityPlugin` | `WidgetNetworking`   | APNs Live Activity push token used as the Bearer credential on `/api/widget/navigate`    |

Earlier builds wrote both credentials to App Group UserDefaults. The current `LiveActivityPlugin.endSession()` clears those legacy keys on top of the new keychain delete so an upgrade doesn't leave plaintext tokens behind.

The helper lives in `mobile/ios/App/App/SharedKeychain.swift`. The `keychain-access-groups` entitlement is declared in `App.entitlements` and `BoardseshWidgets.entitlements`.

### Widget Button Flow

Lock-screen widget taps (next/prev climb) do NOT go through the native WebSocket. They hit the backend directly via `/api/widget/navigate` (see [Widget REST Endpoints](#widget-rest-endpoints)) because the widget extension can't talk to `SessionWebSocketManager` (different process). The backend updates the queue, publishes a `CurrentClimbChanged` event, and the APNs hook fans the change back out to every device's Live Activity.

### Lifecycle

- **Start** — `LiveActivityPlugin.startSession()` stores board details in App Group UserDefaults, writes the auth token to the shared keychain, installs the `onQueueStateChanged` callback before connecting `SessionWebSocketManager`, then starts the Live Activity with `pushType: .token`. The push-token handler is passed into `Activity.request(...)` atomically so ActivityKit's first emission isn't dropped.
- **End** — `LiveActivityPlugin.endSession()` fires `unregisterActivityPushToken` on the backend (best-effort), clears the keychain entries, removes the App Group queue keys, ends all Live Activities, and disconnects `SessionWebSocketManager`.
- **Force-quit / crash** — `SceneDelegate.sceneDidDisconnect` and `AppDelegate.applicationWillTerminate` attempt the same cleanup but aren't reliably called. The 3-minute stale window from the Live Activity manager and the orphaned-activity cleanup in `SceneDelegate.sceneWillEnterForeground` / `scene(_:willConnectTo:)` handle the leftovers on next launch.

## Live Activity Push Notifications (APNs)

When the app is fully foregrounded, queue mutations land via the JS WebSocket; when the app is backgrounded or terminated, the native WS goes silent and the **Live Activity widget is kept fresh by APNs push notifications**.

### Backend Send Path

```
GraphQL mutation (e.g. setCurrentClimb)
  │ resolver updates state via RoomManager
  ▼
pubsub.publishQueueEvent(sessionId, event)
  │ runs the per-event subscriber fan-out as usual,
  │ then fires the externally registered hook (if any)
  ▼
queueEventHook = sendLiveActivityUpdate(...)  ← installed in server.ts
  │ packs a LiveActivityContentState (current climb name,
  │ grade, angle, index, totals, hasNext/hasPrevious, climbUuid)
  │ debounces ~1s per session to coalesce bursts
  ▼
APNs HTTP/2 send
  │ topic:      {APNS_BUNDLE_ID}.push-type.liveactivity
  │ pushType:   liveactivity
  │ payload:    { aps: { timestamp, event: "update", content-state } }
  ▼
Apple Push Notification service
  ▼
ActivityKit on every device that registered a token for this session
```

`apns/index.ts` is **configured-or-noop**: if any of `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_KEY_CONTENTS`, `APNS_BUNDLE_ID`, or `APNS_PRODUCTION` is missing, all public functions short-circuit and the rest of the backend keeps running normally. The boot log warns when env is missing (see `packages/backend/src/server.ts` startup section).

### Server-Side Analytics

Live Activity actions that happen outside the web view are captured server-side through PostHog when `POSTHOG_PROJECT_KEY` is configured. The backend can also fall back to `NEXT_PUBLIC_POSTHOG_KEY` for compatibility with the web build env, but `POSTHOG_PROJECT_KEY` is the preferred runtime variable. `POSTHOG_HOST` defaults to `https://us.i.posthog.com`. Server events are sent directly rather than through the browser `/api/posthog/*` proxy.

**A key alone is not enough — only the production environment sends** (#3814). `getPosthogClient()` resolves an environment and short-circuits unless it is exactly `production`, so a key that leaks into a preview, staging, or local runtime can't pollute the prod project. Resolution order: `POSTHOG_ENVIRONMENT`, else `resolveSentryEnvironment()` from `@boardsesh/db/client/config` — the same helper that gates backend Sentry, so the two SDKs can never disagree about what runtime this is. That resolves `SENTRY_ENVIRONMENT` when it names something other than `production`, otherwise `production` for any runtime that doesn't look local, otherwise `NODE_ENV`. "Looks local" means `NODE_ENV=development`, the test runner, a GitHub Actions job, or a `DATABASE_URL` pointing at a private host. Consequences worth knowing:

- Railway prod sets no `NODE_ENV` (`Dockerfile.backend` doesn't, and Railway injects none for an image deploy), so it resolves to `production` from the runtime inference alone — no dashboard variable is load-bearing for analytics staying on.
- Preview/staging backends declare `SENTRY_ENVIRONMENT=preview` (`branch-deploy.yml`, #3808) and opt out for free.
- Local dev resolves to `development` via the `dev` script's `NODE_ENV=development`; the test runner resolves to `test`. Both stay dark.
- A backend started locally with `pnpm --filter boardsesh-backend run start` sets no `NODE_ENV`, so the runtime inference alone used to call it production; the private-`DATABASE_URL` check now catches it. Same for e2e jobs, which run that script on a CI runner.
- When the gate closes, the backend logs `[PostHog] Resolved environment '<x>' is not production; backend analytics disabled` at **warn** — same level as the missing-key branch, since both mean analytics went dark.

Every backend event is non-personal (#2644, [analytics-consent.md](../analytics/analytics-consent.md)): `captureBackendEvent` gives each one its own random distinct id (`backend:<event>:<uuid>`), sets `$process_person_profile: false`, and drops identity properties. None of the events below carries a user id, so count events or sessions on them, never people.

Event taxonomy:

- `Live Activity Started`: emitted after `registerActivityPushToken` successfully upserts a token.
- `Live Activity Ended`: emitted after explicit unregister and when a session end cleans up still-registered tokens (one event per climber's set of tokens, naming nobody).
- `Live Activity Widget Navigation`: emitted for widget next/previous attempts from a token bound to a user, including success, rate limit, wrong-session, empty-queue, target-out-of-bounds, and server-error outcomes.
- `Live Activity Widget Navigation Attribution Gap`: emitted when a widget token row authorizes navigation but has no `user_id` yet. Token rows created before `activity_push_tokens.user_id` was added still authorize navigation and emit this gap metric until that device re-registers.
- `Live Activity Push Delivery`: emitted for an APNs send batch with failed or stale tokens, with token/sent/failed/stale counts only.

Analytics intentionally excludes user ids, APNs tokens, bearer tokens, user emails, climb names, and queue item names. Existing token rows from before the `activity_push_tokens.user_id` migration continue to work.

### Event Types That Trigger a Push

`APNS_RELEVANT_EVENTS` in `server.ts` controls which `publishQueueEvent` types fan out to APNs:

- `CurrentClimbChanged`
- `FullSync`
- `QueueItemAdded`
- `QueueItemRemoved`
- `QueueReordered`

Other event types (`ClimbMirrored`, etc.) intentionally don't push so the lock-screen widget doesn't flicker for cosmetic state.

### Publisher-Side Semantics (Multi-Instance)

The hook fires only on the instance that calls `publishQueueEvent`. It is **not** invoked from `dispatchToLocalQueueSubscribers` when a Redis fan-out message arrives from another instance — that path bypasses the hook intentionally so a single event published in a 3-instance cluster does not produce 3 redundant APNs sends.

Implication: every backend instance that can publish queue mutations should have APNs env vars configured. If env is missing on the publishing instance, the hook still runs but every `sendLiveActivityUpdate` call becomes a no-op via the `configured` flag.

### Ending the Activity

`endSession` mutation calls the APNs service with `event: "end"`, which fires the same APNs send shape but tells ActivityKit to dismiss the widget. Local `LiveActivityManager.endAllActivities()` covers the path where the session ends from the foregrounded app.

## Activity Push Token Lifecycle

```
ActivityKit (iOS)
  │ Activity.request(..., pushType: .token)
  │ emits a token via activity.pushTokenUpdates AsyncSequence
  ▼
LiveActivityManager.deliverPushTokenUpdate(token)
  │ hops into the actor for Swift 6 strict-concurrency safety
  │ calls onPushTokenUpdate(token) on the LiveActivityPlugin handler
  ▼
LiveActivityPlugin pushTokenHandler
  │ single tokenQueue.sync block writes _currentPushToken AND reads
  │ (_currentSessionId, _currentServerUrl) — one critical section so
  │ ActivityKit delivering the token on any thread can't deadlock
  │ writes token to SharedKeychain.livePushTokenKey
  ▼
POST /graphql registerActivityPushToken(sessionId, token)
  │ Authorization: Bearer <app auth token from keychain>
  ▼
Backend resolver (packages/backend/src/graphql/resolvers/sessions/push-tokens.ts)
  │ - require authentication (ctx.userId)
  │ - validate APNs token format ([0-9a-fA-F]{32,128})
  │ - rate limit (token bucket 5 capacity / 1 refill per 2s)
  │ - verify participant via board_session_participants
  │ - upsert into activity_push_tokens inside a transaction:
  │     pg_advisory_xact_lock(hashtext(sessionId))
  │     count rows for sessionId
  │     if >= MAX_TOKENS_PER_SESSION (8), delete oldest
  │     insert with ON CONFLICT (token) DO UPDATE
  ▼
activity_push_tokens table (DB)
```

### Per-Session Cap and TOCTOU Avoidance

The 8-tokens-per-session cap is enforced under a Postgres advisory lock (`pg_advisory_xact_lock(hashtext(sessionId))`) so concurrent register calls for the same session serialize. Without the lock, two requests could both observe `count = cap - 1`, both skip the eviction, and both insert, leaving the session at `cap + 1` rows. The lock is per-transaction, so it auto-releases on commit or rollback.

### Unregister

`unregisterActivityPushToken(sessionId, token)` is the symmetric mutation. The delete is scoped to `(token, sessionId)` so an attacker holding a leaked token cannot wipe another session's registrations. Same auth + participant + rate-limit checks apply.

## Widget REST Endpoints

Lock-screen widget extensions cannot reach the JS webapp or its WebSocket. Two dedicated REST endpoints cover the write paths:

```
POST /api/widget/navigate
  Authorization: Bearer <APNs Live Activity push token>
  Content-Type: application/json

  { "sessionId": "<id>", "action": "next" | "previous", "currentIndex": <int ≥ 0> }

POST /api/widget/take-control
  Authorization: Bearer <APNs Live Activity push token>
  Content-Type: application/json

  { "sessionId": "<id>" }
```

### Auth Contract: Always-Live Sessions

Widget sessions are **always-live**: there is no driver role for these endpoints. Any authenticated session participant may navigate the queue or re-assert the current climb. This is a deliberate departure from the older driver-ownership model (where only the elected leader could make writes).

**Threat model rationale:** The widget endpoints run outside the main app process; they cannot participate in the in-process leader-election protocol. A driver gate would either (a) require an extra per-request Redis round-trip to resolve current leadership, or (b) silently deny any widget tap while the session has no leader — both unacceptable for a lock-screen control. Since the Live Activity push token is already scoped to `(device, session)` and only issued to authenticated participants, possession of a valid token already proves the device joined and was authorised to be in the session.

Two-layer auth on every request:

1. **Token auth** (`widget-auth.ts`): Bearer token must be registered in `activity_push_tokens` with matching `sessionId`. Unknown token → 401. Token bound to a different session → 410 (widget re-registers). This layer identifies the device+session.
2. **Membership check** (`widget-session-guard.ts`): Confirms the session is still active and the token owner is still a participant (`board_session_participants` row exists). Session ended → 410. Not a participant → 403. This prevents stale tokens from mutating an ended session's persisted queue.

The `userId` on the `activity_push_tokens` row is used for analytics attribution only — the token proves participation, not identity. A `null` userId (token row pre-dating the `user_id` column) authorises navigation but emits an attribution-gap metric instead of a normal analytics event.

`/api/widget/take-control` additionally requires a non-null `userId` on the token row (403 if `userId: null`), since re-asserting the board's LED state is a board-write action that should always be attributed.

The push token as the credential keeps the widget extension out of the user-auth path entirely — it never sees the user's Bearer JWT. The token is already a per-session, per-device secret issued by Apple.

### Validation

**navigate**

- `sessionId`: non-empty string
- `action`: `"next"` or `"previous"`
- `currentIndex`: integer, `>= 0`
- Request body capped at 4 KB

**take-control**

- `sessionId`: non-empty string
- Request body capped at 2 KB

Anything else returns 400.

### Rate Limiting

Both endpoints share a **per-session** token bucket (capacity 2, refill 1 per 1.5s) defined in `widget-rate-limit.ts`. Burst clicks are smoothed; sustained tapping caps at ~40 req/min per session. Returns 429 when the bucket is empty. The session-scoped bucket means one device can't deny service for another on the same session. Rate limiting is applied after auth so an unauthenticated caller cannot poison a real participant's bucket.

### Server-Authoritative Navigation

The navigate handler does NOT trust the `currentIndex` from the widget — it fetches the server's queue state via `roomManager.getQueueState(sessionId)`, computes the target index from `action` (wrapping at boundaries for `next`, clamped to 0 for `previous`), and calls `navigateToQueueItem` (shared with the `setCurrentClimb` GraphQL mutation). That function does optimistic-lock retry against the room manager and publishes the resulting `CurrentClimbChanged` via `pubsub.publishQueueEvent`, which fans out to JS subscribers and triggers the APNs push hook described above.

The `currentIndex` field in the request is validated for shape only; the handler reads server state for the actual position.

The take-control handler re-publishes the session's current climb (re-asserting the board's LED state) by calling `setCurrentClimbAndPublish`. If no current climb exists in the queue the handler succeeds (200) as a no-op — there is nothing to assert.

### Why HTTP and Not a GraphQL Mutation

A GraphQL mutation would require either the JS GraphQL client (not available in the widget process) or hand-rolled GraphQL-over-HTTP in Swift. The REST handlers are simpler, cheaper, and let us keep the widget extension free of GraphQL tooling. The downside — a second endpoint surface to keep in sync — is small for two operations.

### Garmin watch (JWT) REST surface

The Garmin Connect IQ watch app is another non-WebSocket client (Garmin has no WebSocket transport), so it drives a session over the same kind of stateless REST surface as the widget — but authenticated by a **mobile JWT** instead of an APNs push token. The watch never touches the board; it mutates the shared session and a phone in that session repaints the wall.

```
POST /api/session/navigate      { "sessionId", "action": "next" | "previous" }  -> { "success", "currentIndex" }
POST /api/session/take-control   { "sessionId" }                                 -> { "success" }
GET  /api/session/state?sessionId=<id>                                           -> slim current-climb snapshot
POST /api/watch/pair             { "code" }   (no auth)                           -> { "jwt", "refreshToken", "expiresAt" }
```

All except `/api/watch/pair` take `Authorization: Bearer <mobile JWT>`. `navigate` / `take-control` reuse the widget's server-authoritative `navigateToQueueItem` / `setCurrentClimbAndPublish` core and the same durable-participant guard (`verifyWidgetSession`); the only difference is auth — `authenticateSessionRequest` (`session-auth.ts`) validates the JWT via `validateToken` (accepting both the web NextAuth JWE and the mobile JWS). Because a JWT authenticates _any_ user for _any_ sessionId (unlike the widget's session-bound APNs token), the participant guard runs **before** the shared write rate-limit bucket, so a non-participant who learns a sessionId can't drain a real member's bucket.

**Polling contract** (`GET /api/session/state`): the watch cannot subscribe, so it **polls** this endpoint (~3s while foregrounded). The payload is deliberately slim — no `queue` array, no per-climb `frames` string — carrying only the current climb (name, grade, angle, mirrored, isBenchmark), the queue position, board resolution parsed server-side from `boardPath` (so the watch can build a `saveTick` without a second call), and `sequence` / `stateHash` so the client can skip a re-render when nothing changed between polls. It has its own generous **per-user** read rate-limit bucket (capacity 4, refill 1/s in `session-read-rate-limit.ts`) — kept separate from the write bucket so read polling can't throttle navigation. Ascent logging reuses the existing `saveTick` GraphQL mutation over HTTP; pairing codes are minted by the phone/web app and exchanged at `/api/watch/pair`.

Named session paths resolve through the same raw slug lookup as `boardBySlug`, after
JWT authentication and the durable session-participant guard. An active board wins
over older merged boards using its slug; otherwise the lookup follows the latest
merge tombstone. The response uses the path's angle when present, or the canonical
board's default angle. Missing or plainly deleted boards return null board metadata.
This lookup skips profile and statistics enrichment on every watch poll.

## Related Files

### Backend

- `packages/backend/src/websocket/setup.ts` - WebSocket server configuration
- `packages/backend/src/pubsub/index.ts` - Event pub/sub system + `addQueueEventHook`
- `packages/backend/src/pubsub/redis-adapter.ts` - Redis pub/sub adapter
- `packages/backend/src/services/room-manager.ts` - Session & queue management
- `packages/backend/src/services/redis-session-store.ts` - Redis session persistence
- `packages/backend/src/services/distributed-state.ts` - Multi-instance state management
- `packages/backend/src/services/queue-navigation.ts` - Shared queue-navigation logic (used by `setCurrentClimb` and `/api/widget/navigate`)
- `packages/backend/src/services/apns/index.ts` - APNs HTTP/2 send + 5s debounce + Live Activity content state assembly
- `packages/backend/src/handlers/widget-navigate.ts` - REST handler for `POST /api/widget/navigate`
- `packages/backend/src/handlers/widget-take-control.ts` - REST handler for `POST /api/widget/take-control`
- `packages/backend/src/handlers/widget-auth.ts` - Bearer-token auth for both widget endpoints
- `packages/backend/src/handlers/widget-session-guard.ts` - Membership + session-liveness gate (applied after token auth, before queue mutation)
- `packages/backend/src/handlers/widget-rate-limit.ts` - Per-session token bucket shared by both widget endpoints (`checkWidgetRateLimit`, `ensureWidgetRateLimitPruner`)
- `packages/backend/src/graphql/resolvers/queue/` - Queue mutations & subscriptions
- `packages/backend/src/graphql/resolvers/sessions/` - Session mutations & subscriptions
- `packages/backend/src/graphql/resolvers/sessions/push-tokens.ts` - `registerActivityPushToken` / `unregisterActivityPushToken` resolvers with the per-session cap + advisory-lock TOCTOU fix
- `packages/backend/src/graphql/resolvers/shared/helpers.ts` - Cross-instance auth validation
- `packages/db/src/schema/app/activity-push-tokens.ts` - Drizzle schema for the `activity_push_tokens` table

### Frontend

- `packages/web/app/lib/backend-url.ts` - Runtime backend URL resolver (preview deploys, dev overrides)
- `packages/shared/graphql-client/` - Platform-agnostic `graphql-ws` helpers (`execute`, `subscribe`, `createGraphQLClient`, `GraphQLOperationError`). Web and the React Native mobile app both consume this; web passes its `SafeWebSocket` wrapper + `connectionManager` registration via the `webSocketImpl` / `onClientCreated` hooks.
- `packages/web/app/lib/realtime/graphql-client.ts` - Thin web wrapper around `@boardsesh/graphql-client` that adds the `SafeWebSocket` DOM-error suppression and `connectionManager` registration. Also re-exports the shared primitives.
- `packages/web/app/lib/realtime/websocket-connection-manager.ts` - Connection state tracking
- `packages/shared/queue-runtime/src/session-connection.ts` - `createSessionConnectionController`: the pure-TS connect/join/subscribe/reconnect/retry state machine (Workstream W4). Consumed by the mobile app; web no longer binds it.

> **Status (W-16, #4435): the web party-session client is gone.** `components/persistent-session/`,
> `components/graphql-queue/`, `components/queue-control/` and the root
> `PersistentSessionWrapper` were deleted when climbing moved to the Expo app, and
> with them every web binding listed in this section's earlier revisions
> (`use-session-lifecycle.ts`, `session-connection-ports.ts`, `use-queue-mutations.ts`,
> `use-queue-session.ts`, `persistent-session-context.tsx`, `QueueContext.tsx`,
> `queue-actions-core.ts`) and `packages/web/app/lib/live-activity/use-live-activity.ts`.
> The protocol, the backend resolvers and the mobile client are unchanged — read
> the flows below as the contract the **mobile** app and the kiosk implement.
> On www the only remaining `graphql-ws` consumers are
> `components/kiosk/presence/kiosk-presence-hub.tsx`, `social/comment-section.tsx`
> and `hooks/use-notification-subscription.ts`.

### Native iOS

- `mobile/ios/App/App/SessionWebSocketManager.swift` - Native graphql-ws client used only to drive Live Activity updates while the app is foregrounded
- `mobile/ios/App/App/LiveActivityPlugin.swift` - Capacitor plugin: start/end session, update activity, observe + forward APNs push tokens to the backend
- `mobile/ios/App/App/LiveActivityManager.swift` - ActivityKit lifecycle (`pushType: .token`, push-token observer, stale-date refresh)
- `mobile/ios/App/App/SharedConstants.swift` - App Group ID and non-secret UserDefaults keys + helpers
- `mobile/ios/App/App/SharedKeychain.swift` - Shared-access-group Keychain helper for auth + push tokens
- `mobile/ios/App/App/App.entitlements` - App Group, `aps-environment`, `keychain-access-groups` declarations
- `mobile/ios/App/App/ThumbnailFetcher.swift` - Board-render thumbnail fetching and caching
- `mobile/ios/App/BoardseshWidgets/BoardseshWidgets.entitlements` - Widget extension entitlements (App Group + Keychain access group)
- `mobile/ios/App/BoardseshWidgets/NextClimbIntent.swift` - Widget Next button App Intent
- `mobile/ios/App/BoardseshWidgets/PreviousClimbIntent.swift` - Widget Previous button App Intent
- `mobile/ios/App/BoardseshWidgets/WidgetNetworking.swift` - HTTP client that calls `/api/widget/navigate` from the widget extension

### Shared

- `packages/shared-schema/src/schema.ts` - GraphQL schema definition
- `packages/shared-schema/src/types.ts` - TypeScript types

## Onboarding tour integration points

**Removed in W-16 (#4435).** The web onboarding tour (`components/onboarding/`) drove
the real session UI with mock data. Every escape hatch that lived on a deleted
component went with it — `SeshSettingsDrawer`'s `tourMockSession` /
`tourActiveSection` props and the `TOUR_*` window events on `QueueControlBar`,
`ClimbsList` and `PlayViewDrawer` — and `SessionDetailContent`'s
`embedded`/`tourActiveSection` drawer branch was deleted in the same PR once its
last caller was gone. Nothing in the surviving web tree branches on a tour.

One remnant is deliberate: `CollapsibleSection` (`components/collapsible-section/`)
still implements its controlled `forcedActiveKey` mode, exercised by its own unit
tests. It survives because `social/proposal-section.tsx` still renders the
component (in uncontrolled mode); removing the controlled path is a separate
cleanup, not part of the climbing teardown.

### Kilter live history

With `KILTER_LIVE_SYNC_ENABLED=1`, authenticated `boardNowPlaying` subscribers with linked Kilter accounts keep one cluster-coordinated REST poller alive for an exactly mapped public Kilter wall. Viewer leases renew every 15 seconds and expire after 60 seconds; polling starts immediately and repeats after 30–35 seconds. Subscription cancellation, socket close, unlink, and shutdown release eligibility. No upstream activity is published.

`BoardHistoryUpdated { climbs, seq }` merges imported history and rechecks its seven-day window at delivery. `boardRecentHistory` merges recent native/imported history; `boardHistoryPage(boardId, limit, before)` returns chronological `entries` and an opaque `nextCursor`. Both carry the same board access checks as existing presence reads. Legacy `boardRecentClimbs` and `boardHistory` remain native-only. All four history reads use a rolling seven-day display-time window; durable queries filter before pagination. An expired chronological cursor returns an empty final page. Live climb, clear, holder, and statistics events retain their existing behavior. Public climber logbooks, aggregate data, CDN snapshots, and partner integrations are unchanged.

The shared pagination hook loads one first durable page independently of Redis history, retries failures, and refreshes on reconnect/pull-to-refresh. See [Kilter live integration](../data/kilter-live-history.md) for source matching, occurrence identity, credentials, and deployment order.

### Board-presence subscription recovery

The injected client auto-reconnects ordinary WebSocket interruptions. Once a
subscription reports a terminal non-denial error, the shared presence hook releases
it and retries after 1, 2, 4, 8, 16, then 30 seconds (capped at 30). A received
event resets backoff. Reconnect, foreground, and manual refresh can retry immediately.
Each attempt subscribes before catch-up and preserves loaded history and sequence
cursors. Retired callbacks cannot alter the replacement reader. NOT_FOUND or a
clean server completion retires the reader, clears its private caches, and stops
recovery. Board, capability, client changes and unmount cancel pending retries.
