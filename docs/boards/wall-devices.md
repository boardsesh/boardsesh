# Wall devices: maintainer notes

The builder guide is public: [Light climbs on your own hardware](https://docs.boardsesh.com/en/help/wall-devices)
and [Map holds to your LEDs](https://docs.boardsesh.com/en/help/wall-device-holds). The English sources
are `packages/docs/content/docs/help/wall-devices.mdx` and `packages/docs/content/docs/help/wall-device-holds.mdx`,
each with a translated file per locale beside it. Those pages are the contract device builders code
against; this file explains how the server keeps it and what the pages leave out on purpose. A change
to the public contract updates the help pages, in every locale, and this file in the same PR.

## The public contract

A device builds on two endpoints and five operations:

| Operation                               | Server code (under `packages/backend/src/`)        | Limit                  |
| --------------------------------------- | -------------------------------------------------- | ---------------------- |
| `controllerBoards`                      | `graphql/resolvers/controller/boards.ts`           | 60 a minute            |
| `boardNowPlaying(boardId, boardUuid)`   | `graphql/resolvers/board-presence/subscription.ts` | 60 subscribes a minute |
| `boardRecentClimbs(boardId, boardUuid)` | `graphql/resolvers/board-presence/queries.ts`      | 60 a minute            |
| `sprayWallRenderData(uuid, version)`    | `graphql/resolvers/board/spray-walls.ts`           | 60 a minute            |
| `GET /render/controller-preview`        | `handlers/controller-preview.ts`                   | 60 a minute per IP     |

The GraphQL operations run on `wss://ws.boardsesh.com/graphql` with the key in
`connectionParams.controllerApiKey`; the download is `https://ws.boardsesh.com/render/controller-preview`.
The pages promise these errors: `UNAUTHENTICATED` from `controllerBoards`, `Board not found`
(`NOT_FOUND`), `RATE_LIMITED` with `extensions.retryAfterSeconds`, and on the download `429` with
`Retry-After` and `409` for a stale `v`. Renaming any of these, or changing an argument, a returned
field, a limit or an error code, breaks devices already on walls. The server does not refuse other
operations on a key socket; devices are only told not to build on them.

The pages also quote the 12 s ping (graphql-ws `useServer`'s default `keepAlive`; `WS_PING_INTERVAL_MS`'s 30 s sweep is the backstop), the 30 s revocation window
(`CONTROLLER_RECHECK_MS`), query depth 10, 50 recent climbs over seven days (`BOARD_HISTORY_SIZE`,
`BOARD_HISTORY_WINDOW_MS`), the download's 330 px long side and 16 hold sets, and the user-agent tokens.

## How a key reads

`onConnect` in `packages/backend/src/websocket/setup.ts` checks the key with `validateControllerApiKey`
(`packages/backend/src/middleware/auth.ts`). On a match it sets `controllerId`, `controllerApiKey` and
`controllerOwnerUserId` on the context. It never sets `userId` or `isAuthenticated`, so every resolver
that reads `ctx.userId` sees a signed-out caller. The key's stored board config is never read on this
path: a Spraywall key stores layout 0, size 0 and no sets (`SPRAY_CONTROLLER_CONFIG` in
`packages/web/app/api/internal/controllers/route.ts`), because the device picks its board when it
subscribes.

`readViewerIdForBoard` in `packages/backend/src/graphql/resolvers/climbs/spray-read-access.ts` is the
only place the owner counts. It returns the owner only when the board's `ownerId` is
`controllerOwnerUserId` and the registration (same id and key) still exists. A board the owner follows,
was invited to or reaches through a gym stays at the signed-out reading, so a key opens exactly what
`controllerBoards` lists. Callers today: the `boardNowPlaying` access gates and the climb half of its
redaction, `boardRecentClimbs`, `boardRecentHistory`, `boardPresenceClimbGrades`, and the visibility
check of `sprayWall` and `sprayWallRenderData`. Use it only to answer "may this caller read this board's
climbs and holds".

The registration is read from the primary at most once per `CONTROLLER_RECHECK_MS` (30 s) per
controller and cached in memory: the "within 30 seconds" on the help page. `controllerBoards` re-reads
it on every call. `boardNowPlaying` re-judges a key reader on every event (`isKeyReader`): it reloads
the board row and asks `readViewerIdForBoard` again, so a board that changes owner, or a deleted
controller, ends the stream at the next event.

These stay on `ctx.userId`, the signed-out reading for a key, on purpose. So does anything that writes.

- Sender identity: `redactBoardClimbs` in `packages/backend/src/services/board-session-privacy.ts`
  takes the viewer for names and a separate `contentViewerId` for name, frames and grade.
- Owner-only wall fields: `toGraphQLWall` and `enrichBoards` project for `ctx.userId`, and
  `computeCanEdit` stays on `ctx`, so a key reads published spray wall versions only.
- Rate-limit buckets: `applyRateLimit` keys on `ctx.userId` or the client IP, so a key shares its IP
  bucket with every signed-out client behind the same address.
- The Kilter live-sync lease: `kilterLiveSync.watch` runs only with `ctx.userId`.

A key that fails does not fail the handshake. `validateControllerApiKey` returns null for an unknown
key and when the lookup throws, and `onConnect` carries on without the controller fields, so the socket
stays anonymous until it reconnects. No comment or commit records why; it matches the user-token branch
just above, which keeps realtime connected when an optional token fails. The handshake never tells a
device its key is bad, so the help page says to reconnect on `UNAUTHENTICATED` or `Board not found`.

## Allowing a device's user agent

Cloudflare refuses a GET to www or `ws.boardsesh.com` whose user agent contains a token from
`AUTOMATION_SIGNATURE_TOKENS` in `packages/web/app/lib/crawler-policy.ts`; the web middleware repeats
the rule on www. The socket upgrade and the download are both GETs. The help page copies the token
list by hand and asks builders to email support@boardsesh.com. To let a device in:

1. Add a lowercase substring of its user agent to `CRAWLER_ALLOW_TOKENS` in the same file, with a
   comment saying what the device is and why.
2. Add its full user agent to the `mustPass` fixture in `scripts/cloudflare-apply.test.ts`.
3. Check the plan with `vp run cf:apply`. On merge to main, a change to `crawler-policy.ts` runs
   `deploy-cloudflare` in `production-deploy.yml`. Full procedure: "To let an agent in" in
   `docs/operations/cloudflare.md`.

Worked example, LZRvision (#7276). Its Python client sent `Python/3.12 websockets/13.1`, and on
2026-11-03 Cloudflare answered that upgrade with 403 before the backend saw the key; the same handshake
with no user agent got 101. The device now sends `lzrvision-projector/1.0 Python/3.12 websockets/13.1`,
and `lzrvision-projector` is on the list.

## Deliberately not in the public guide

- **Kilter live sync and Aurora climbs.** Kilter live sync runs only while `KILTER_LIVE_SYNC_ENABLED`
  is `1` and a signed-in user with a linked Kilter account watches the board. Aurora climbs come only
  from Aurora live sync (`AURORA_LIVE_SYNC_ENABLED`) and reach a subscriber only with
  `includeAurora: true`. A key never starts either sync, and `boardRecentClimbs` keeps Boardsesh-lit
  climbs only (`isNativeBoardClimb`), so the page promises Boardsesh-lit climbs only.
- **`BoardLayersChanged` and the QuantumBoard layer snapshots.** Internal to the apps. The page names
  only `BoardClimbSet` and `BoardClimbCleared` and says the union has other members.
- **MoonBoard role codes 45 to 48.** Only Boardsesh's own ESP32 firmware emits them, back to the app;
  `MOONBOARD_ROLE_MAP` stops at 44. The page lists 42 to 44.
- **The same key's ESP32 powers.** `controllerEvents`, `navigateQueue`, `setClimbFromLedPositions`,
  `controllerGymManifest`, `controllerHeartbeat` and `sendDeviceLogs` all accept the key, and two of
  them act on a party session's queue. So the page says a key cannot log climbs, edit a board or read
  the account, and never calls it read-only.
- **`sprayWall(uuid)`.** It reads through `loadVisibleWallForReader`, so it works on a key socket, but
  it is not in the contract. The page uses `sprayWallRenderData` alone.
- **Decoy and Woods mirroring.** `boardSupportsMirroring` is true for both, and `controllerBoards`
  lists any board type, but the download accepts only kilter, tension and moonboard
  (`normalizeControllerPreviewConfig`). With no geometry to offer, the page leaves them out.

## Source map for hold decoding

The holds page names these by function only:

- `HOLD_STATE_MAP`, `parseFramesSegments` and `toFlatFrames`: `packages/board-constants/src/hold-states.ts`.
- `getLedPlacements`: `packages/board-constants/src/led-placements.ts`.
- `getMoonboardSerialPosition`: `@boardsesh/moonboard-ble-protocol` (`packages/shared/moonboard-ble-protocol/`).
- `getBoardDetails` (`holdsData` with `mirroredHoldId`): `packages/shared/board-render/src/board-details.ts`.
- `boardSupportsMirroring`: `packages/shared/board-config/src/board-mirroring.ts`.
- The BSGM writer, `encodeControllerGeometry`: `packages/backend/src/services/controller-preview.ts`.
  `controllerGymManifest` builds its descriptors from the same service, so a format change also reaches
  the ESP32 controllers that read it.

## Known traps

The example this file used to carry read `event.seq` for every `boardNowPlaying` event. Event types the
document did not select arrive with only `__typename`, so `seq` was `undefined`, `lastSeq` became
`undefined`, and the next stale or duplicate event passed the guard. In the help page's example, where a
missing climb means clear, the same read would clear the wall on every stats or connection event. That
example reads `seq` per type and ignores the rest; any new example must too.

## Related

- [Board Presence Wall Feed](../backend/websocket-implementation.md#board-presence-wall-feed): how
  `boardNowPlaying`, `reportBoardClimb` and the board history behind `boardRecentClimbs` work for the apps.
- [Board connection holder](board-connection-holder.md): who holds the wall, and when a `BoardClimbCleared`
  is sent and when it is not.
- [Spray walls](../product/spray-walls.md): the canonical frame, the homography, and the reset that
  archives a wall and gives its clone a new `boardId` and `uuid`.
- [Embedded architecture](embedded-architecture.md): Boardsesh's own ESP32 controller, which uses the
  same controller keys and the same socket.
