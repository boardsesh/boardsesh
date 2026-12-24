# Kilter live history integration

**Status:** One-way reading implemented, gated by `KILTER_LIVE_SYNC_ENABLED=1` on the backend. Upstream contribution is deferred: Boardsesh has no agreement with Kilter to publish live activity.

Kilter shares the lease/scheduling lifecycle with the [Aurora live-history reader](aurora-live-history.md); its transport, credentials and wall selectors remain separate.

Protocol: [KILTER_LIVE_SPEC.md](../integrations/KILTER_LIVE_SPEC.md). Related: [Kilter sync](kilter-sync.md), [board merges](../boards/board-merge-tombstones.md), [WebSockets](../backend/websocket-implementation.md).

## Scope

A signed-in viewer with a linked Kilter account starts polling when they subscribe to a public Kilter board's `boardNowPlaying` topic. Other viewers receive the merged board history through the same topic. The displayed current climb follows the newest display timestamp across Boardsesh and Kilter, including during active Boardsesh sessions. This is an inference about what is on the wall, not a Bluetooth confirmation or evidence of a current occupant.

Imports preserve Boardsesh history, holder, queue, and tick-derived statistics. A newer Kilter display updates the presence current-climb display without sending an LED command. No `/add`, report, or other upstream activity write is made. Existing native reports and upstream displays remain separate occurrences even if climb, angle, and time are similar.

## Exact physical wall identity

The location sync persists complete `(gymUuid, productLayoutUuid, wallUuid)` selectors in `kilter_wall_sources`. Source keys and deterministic source board UUIDs survive board merges. The backend follows up to three reverse merge links and requires exactly one listed source, matching layout, size, hold sets, and canonical gym association. It checks the binding again after the network request and inside the history transaction while holding the board row lock. In-transaction account eligibility reads reuse that transaction’s connection. Each Redis ownership/viewer read has a one-second deadline; a stalled read aborts the transaction instead of holding the board lock indefinitely.

Manual/config-only boards, ambiguous mappings, private boards, custom walls, unlisted sources, and incompatible configurations are skipped. Broader matching is tracked in [#5539](https://github.com/boardsesh/boardsesh/issues/5539). Serial or configuration equality alone does not prove wall identity. Unresolved matches log a warning when older source boards exist beyond the three-link lookup bound. Unmatched bindings are checked again after five minutes while eligible viewers remain; no token or REST history request is made before a match.

## Polling and credentials

- Each subscription operation has its own Redis viewer lease; socket close also releases all operations for that connection. Anonymous and unlinked viewers do not keep polling alive.
- A Redis owner lease selects one poller per board across backend instances. Viewer/owner leases last 60 seconds and renew every 15 seconds, bounding crash recovery. A control channel wakes owners when viewers or credentials change.
- The first read starts immediately. Successful reads wait 30 seconds plus 0–5 seconds jitter after completion; requests never overlap for a board. REST reads have a 15-second timeout. Failures back off to five minutes and honor a longer `Retry-After`.
- A 401 forces one refresh/retry. Rejected accounts are temporarily excluded so another linked viewer can take over. Removing credentials cancels work; in-flight results also recheck ownership, account identity, and remaining viewers before committing.
- Backend and daemon refresh through the same helper. A Postgres credential row lock serializes refreshes; rotated encrypted refresh tokens commit before the next reader. Unlink/revocation uses the same lock. Access tokens stay in process memory and never enter history or logs. `KILTER_OAUTH_CLIENT_SECRET` is optional for the default public PKCE client; only confidential-client deployments provide it.

The backend currently uses standalone Redis. The two-key ownership/cooldown script requires both keys in one hash slot; adopting Redis Cluster would require migrating the board keys consistently before switching clients. Redis outage stops polling until coordination recovers. The flag defaults off; existing history remains readable. Operators should restart backend instances when changing the flag.

## Merge and persistence

The parser accepts timezone-qualified display timestamps, normalizes them to UTC with microsecond precision, and prefers `derivativeAngle`. Drafts and deleted, reported, malformed or unresolvable catalog entries are skipped. Climb aliases resolve into Boardsesh catalog IDs; name, setter, frames, and grade come from that catalog. Only `liveBoardUsername` supplies optional external attribution. Setter names and upstream user UUIDs are never mapped to Boardsesh senders.

Name, setter, and frames are shared across angles. An occurrence without catalog statistics at its displayed angle is retained with a null grade; it never borrows another angle's grade. Board/layout or wall-binding validation failures log their reason once per import batch. Duplicate occurrences and normal cancellation do not produce warnings.

The occurrence key hashes the complete wall selection, upstream display ID, and normalized timestamp. If an ID is absent, climb UUID and angle replace it. `(source, external_occurrence_key)` uniqueness prevents repeated polls and overlapping workers from duplicating events. Each imported event receives a reserved board sequence and `source='kilter'` in `board_climb_events`.

Partial indexes for external occurrence keys and imported chronological reads are deferred to [#5551](https://github.com/boardsesh/boardsesh/issues/5551).

Imported recent history has its own Redis cache (`board:<id>:kilter-history`), retaining the newest 50 displays from seven days. The native history list is unchanged. Queries merge the two sources chronologically. A missing cache falls back to Postgres; subsequent polls rebuild it, including when every occurrence already exists. `BoardHistoryUpdated` merges client history and selects the current climb by display time, never import arrival sequence. Native reports win exact timestamp ties; microsecond precision is preserved. Native sequence ordering remains separate, so a late import cannot suppress a subsequent native report or clear. An observed clear blocks imported displays at or before its timestamp, including on replay; a display after that clear can become current. Initial loads and reconnect backfills use the same rule. Native entries in mixed backfill advance the native sequence cursor, just as native-only backfill does; duplicate live delivery is then a no-op, while older missing events still merge into history. Older clients that only merge history remain compatible. Imported events are excluded from native display-count activity aggregates.

Cached entries validate every supported field: nullable strings, integer angles, positive safe-integer sequences, and timestamp strings that parse as valid dates. Invalid cached entries trigger a warning and a durable-history read. Malformed timestamps in the merged history are excluded with a warning count, separately from normal retention expiry.

Durable event retention follows existing board history. Unlinking stops new reads; it does not erase previously imported public-wall history.

## Durable presence-sheet history

`boardHistoryPage` orders by `(confirmed_at DESC, seq DESC)` with an opaque, board-bound cursor. This separates event time from import arrival order. Both it and legacy sequence-based `boardHistory` apply an inclusive rolling seven-day cutoff to `confirmed_at` before limits or pagination. An expired chronological cursor returns an empty final page; malformed and cross-board cursors still fail validation. The legacy `boardHistory` and `boardRecentClimbs` stay native-only for older clients. Clients that display Kilter imports use `boardRecentHistory` and `boardHistoryPage`.

Recent native and merged reads also filter each display timestamp, even if Redis refreshed a key containing older entries. `BoardHistoryUpdated` batches are filtered again at delivery. The raw Redis getter, ordinary live climb/clear/holder events, and stored events remain unchanged. This bounds historical wall-display access; it does not change public climber logbooks, aggregate statistics, CDN snapshots, or partner integrations, and it cannot prevent someone recording the live feed going forward.

The shared pagination hook automatically loads exactly one first page when the sheet mounts or changes boards. Its cursor starts independently of the sparse Redis window. A failed page remains retryable without advancing the cursor. Pull-to-refresh and reconnect reload the first durable page. The sheet merges durable and live entries chronologically, retains richer live copies, labels Kilter entries, and offers a load/retry button for lists too short to scroll. History is labelled “Last 7 days”; retained rows expire while open and are rechecked on refresh, reconnect, and foreground. This display projection preserves the current-climb, holder, and sequence state.

## Rollout and verification

1. Apply migration `0233_kilter_live_history` before deploying the backend and sync daemon.
2. Run the normal Kilter reference/location sync to populate exact source selectors.
3. Enable `KILTER_LIVE_SYNC_ENABLED=1` on backend instances and restart them.
4. Open an exact imported public Kilter board with a linked account; confirm history gains labeled entries and the newest display becomes current without changing the queue or LEDs.
5. Close the last linked viewer and verify polling stops. Disable the flag and restart to stop all polling without deleting history.

Automated coverage exercises repeated responses, native/imported coexistence, cache recovery, unknown climbs, binding changes and merge tombstones, chronological cursors, multiple backend instances, unsubscribe/unlink cancellation, token rotation under concurrency, cross-source current-climb ordering, observed-clear protection, first-page loading, retry, and refresh.

The September 18, 2026 authorized REST probe confirmed the three-selector read shape and timestamp/angle fields. It does not establish server quotas, retention guarantees, custom-wall visibility, or permission to publish upstream. No production database writes were used during implementation.
