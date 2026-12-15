# Mobile profiles

The You/Profile stack is under `packages/mobile/app/(tabs)/profile/`. Shared public
profile routes under `app/users/[userId]/` are also exported inside the tab stacks
so Back returns to the caller's screen.

The implementation lives under `packages/mobile/src/components/you/`: profile
header and board overview, sessions, logbook, authored climbs, beta, connections,
and their filters. Profile statistics use the renderer-independent aggregation
and view models in `@boardsesh/profile-stats`.

Respect the difference between the signed-in account and a viewed public user.
Follow requests, visibility, and available actions are enforced by shared/backend
contracts, not inferred from a profile being reachable. Account-only edits and
settings belong to the account/settings stack.

## Year recap story

`/profile-recap?year=` plays the pages `buildYearRecapPages` (`@boardsesh/profile-stats`)
builds, in this order: the year's sends, the most climbed board, the climbing days,
month by month, the top sends, the grades, the benchmarks (when one was first sent in the
year), and the closing page with Share. A month story has no board page.

The board page (`RecapYearTopBoardPage`) shows only for a year read on every board. Its
unit is the board type plus layout ("Kilter Original"), or the board type alone when the
layout is unknown. It ranks by sends (distinct climbs), then climbing days, then the most
recent send. Every Spraywall counts as one board named "Spraywall", never the wall's own
name, with no angle. A ring (`RecapBoardRing`, geometry from `buildYearBoardRing`) shows each
board's share of the year's sends: the top board in the accent and its share in the middle,
the next two in neutral tones, the rest folded into "Other". The legend under it names every
segment with its sends and share. A year on one board says "Your 2026 was on …" over a full
ring. At large text sizes the ring shrinks, then boards fold into "Other", then the ring and
the legend give way; names wrap and are never cut. VoiceOver reads one sentence for the
page. The ring sweeps in once, and is drawn at once under Reduce Motion. The field
(`yearRecap.recap.topBoard`) is nullable: against a backend from before it, the story keeps
the older boards page.

See [logbook](19-logbook.md) for filters and tick actions,
[privacy](../../product/privacy.md) for public/account visibility, and
[mobile chrome](../../design/mobile-chrome.md) for the header and tab surfaces. Website
`/crusher/` and `/setter/` pages retain their own SSR and metadata requirements;
the old web `/you` dashboard is not the mobile screen specification.
