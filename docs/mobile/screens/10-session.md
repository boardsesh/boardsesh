# Mobile sessions

The Session tab is `packages/mobile/app/(tabs)/record/index.tsx`; its implementation
is `packages/mobile/src/components/session-screen/SessionScreen.tsx`. The route
keeps its historical `record` name. A pre-session form and a live session view
share the screen, selected by the queue provider's active session ID.

Before starting, the climber can browse the selected board, change boards, and
configure the session/workout. Browse opens that board's climbs; Change board
returns to setup. Starting disables duplicate submission and keeps setup visible
until the tab handoff. If the climber switches tabs while creation is pending,
creation finishes without forcing them back. Workout starts retain their own
handoff; ordinary successful starts open Climbs.

The live view provides session controls and invitations. Shared queue commands
and realtime subscription ownership live under `packages/mobile/src/providers/queue/`.
Leaving and ending are distinct operations; retain the existing confirmation and
ownership checks. The recorded summary uses `app/(tabs)/record/summary.tsx`.

The Session tab and session detail show each tick’s logged grade, including
a crewmate’s grade when it differs from yours. If the climber left it blank,
the session supplies the community grade. With neither available, the row can
use a trusted Boardsesh grade when enabled. On a Spraywall, a graded attempt
shows **Project · V6** when live stats confirm zero sends at that angle.
After the first send the row keeps the logged grade alone.

## Shared sessions and wall control

This screen renders participant, invite and live session controls; the player
and queue controls reuse the same session state. A shared queue is not proof of
a Bluetooth connection or a lit wall. The board's presence/holder state, the
currently displayed climb and confirmation of a physical write have separate
lifetimes, coordinated by `board-presence-provider.tsx` and
`bluetooth-provider.tsx`. The driving, preview, confirmation and disconnect
rules are in [board connection holder](../../boards/board-connection-holder.md)
and [local board QA](../../qa/local-board-qa.md); the old web always-live
driverless interaction is not the mobile specification.

A board or account switch must not let stale realtime events, delayed identity
resolution or an old transport callback mutate a replacement binding. Read the
[WebSocket architecture](../../backend/websocket-implementation.md) before changing room membership, sequencing,
reconnection or delivery, and follow
[the current-climb compatibility design](../../product/current-climb-outside-queue.md)
when changing queue events that released clients or the Live Activity consume.

## Routes and related contracts

Historical session detail routes are shared by Home and Profile stacks, while
`app/join/[sessionId].tsx` handles incoming app invitations. When the live roster
is empty, the app asks for the invite preview. An active session with a visible
board can still be joined. If the public preview withholds the path, the app
checks the signed-in climber’s access. Spraywall joins use the existing wall
and verify its fixed angle. If the session type is private, the join screen
warns that others may see the climber’s name and sends.

See [WebSocket architecture](../../backend/websocket-implementation.md),
[workout stages](../../product/workout-stages.md), [rest timer](../../product/rest-timer.md), and
[navigation](01-navigation.md) for the respective contracts.
