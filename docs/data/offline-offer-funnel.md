# Offline offer attribution (#8876)

A visible card emits `Offline Nudge Shown` once per route, surface, offline scope
and set of offered actions. The route must have focus and the app must be active.
At least half the width and half the height must fall inside the window, and
inside the Play viewport for Similar Climbs. A direct tap also proves exposure
if measurement is still pending. Remounting a deferred section or swiping to
another climb on the same board does not add an impression. Changing board
scope, available actions, route instance or account can start a new exposure.

For `board_card` and `onboarding` the offer is the size dialog. Count it when
the dialog settles, including Cancel. Opening the carousel, a failed size lookup
or joining a dialog queue cannot establish visibility. A killed or abandoned app
can therefore leave no observation for an open dialog. This proxy cannot measure
how many people saw the menu row.

The primary action appears on Shown as `primaryAction`. Only an offer with
`offersAllBoards` also contributes to the all-boards denominator. Accepted carries
`action` and the existing `armedOnly` boolean. Dismissed carries `dismissKind`.

| Action | What the climber did |
| --- | --- |
| `single_board` | Confirmed the size dialog for one board |
| `all_boards` | Confirmed the post-session offer and chose to keep all boards offline |
| `armed` | Asked to queue a board while connectivity was unavailable |
| `handoff` | Opened My Boards from What's New without requesting a board |

A random `nudgeExposureId` joins Shown, Accepted and Dismissed to each
`Offline Board Download Requested` caused by that offer. The active board
and additional boards can have separate batches. Requested may precede
Accepted because confirmation enables the board synchronously. The existing
account-scoped `requestId` and `batchId` then join starts and resolutions across a
restart. The app keeps the exposure ID in memory and sends these events through
the existing consent gate. Missing events or identifiers leave attribution
unknown. Never infer consent, success or failure from silence.

For private spray walls the nudge and request events retain only the board
type and opaque IDs for attribution. The wall scope and layout stay out of
these events. A missing spray scope cannot support comparisons across
requests for the same wall.

## Unique people by surface and action

Use the [bulk validation filters](offline-bulk-validation.md) for the native
production cohort and exclude internal accounts. Substitute fixed UTC dates,
with an observation cutoff at least seven days after enrollment ends. Apply
the receiving bundle restrictions to the Shown cohort. Preserve later events
across upgrades on the same platform. Run inside the controlled analysis
environment. Keep aggregate results in the private science repository.

```sql
WITH observations AS (
  SELECT event, timestamp, person_id, properties.$os AS os,
         properties.nudgeExposureId AS exposure_id,
         properties.surface AS surface, properties.primaryAction AS primary_action,
         properties.offersAllBoards AS includes_all, properties.action AS chosen,
         properties.requestId AS request_id, properties.outcome AS outcome
  FROM events
  WHERE timestamp >= toDateTime('ENROLLMENT_START_UTC')
    AND timestamp <= toDateTime('OBSERVATION_CUTOFF_UTC')
    AND event IN ('Offline Nudge Shown', 'Offline Nudge Accepted',
                  'Offline Board Download Requested', 'Offline Board Download Request Resolved')
    AND {filters}
),
offers AS (
  SELECT DISTINCT person_id, os, surface, exposure_id,
    arrayJoin(if(includes_all = true, [primary_action, 'all_boards'], [primary_action])) AS offered
  FROM observations
  WHERE event = 'Offline Nudge Shown'
    AND timestamp < toDateTime('ENROLLMENT_END_UTC')
    AND notEmpty(exposure_id) AND notEmpty(primary_action)
),
accepts AS (
  SELECT DISTINCT person_id, os, surface, exposure_id, chosen
  FROM observations WHERE event = 'Offline Nudge Accepted' AND notEmpty(exposure_id)
),
requests AS (
  SELECT person_id, os, exposure_id, request_id, min(timestamp) AS requested_at
  FROM observations WHERE event = 'Offline Board Download Requested'
    AND notEmpty(request_id) AND notEmpty(exposure_id)
  GROUP BY person_id, os, exposure_id, request_id
),
resolutions AS (
  SELECT person_id, os, request_id, min(timestamp) AS resolved_at, any(outcome) AS result
  FROM observations WHERE event = 'Offline Board Download Request Resolved' AND notEmpty(request_id)
  GROUP BY person_id, os, request_id HAVING uniqExact(outcome) = 1
)
SELECT shown.os, shown.surface, shown.offered,
       uniqExact(shown.person_id) AS shown_people,
       uniqExactIf(shown.person_id, notEmpty(accepted.chosen)) AS accepted_people,
       uniqExactIf(shown.person_id, notEmpty(requested.request_id)) AS requested_people,
       uniqExactIf(shown.person_id, resolved.result = 'completed'
         AND resolved.resolved_at BETWEEN requested.requested_at AND requested.requested_at + INTERVAL 7 DAY) AS fresh_people,
       uniqExactIf(shown.person_id, resolved.result = 'already_available'
         AND resolved.resolved_at BETWEEN requested.requested_at AND requested.requested_at + INTERVAL 7 DAY) AS cached_people
FROM offers AS shown
LEFT JOIN accepts AS accepted ON shown.person_id = accepted.person_id AND shown.os = accepted.os
  AND shown.surface = accepted.surface AND shown.exposure_id = accepted.exposure_id AND shown.offered = accepted.chosen
LEFT JOIN requests AS requested ON accepted.person_id = requested.person_id AND accepted.os = requested.os
  AND accepted.exposure_id = requested.exposure_id
LEFT JOIN resolutions AS resolved ON requested.person_id = resolved.person_id AND requested.os = resolved.os
  AND requested.request_id = resolved.request_id
GROUP BY shown.os, shown.surface, shown.offered
```

Each person counts once per platform, surface and offered action. A post-session
card with both choices contributes to both denominators. Fresh and cached
populations can overlap across multiple requests. The query counts people with
at least one qualifying scope. Check every requested board and age-censor late
requests separately under [bulk validation](offline-bulk-validation.md).
Historical releases without the exposure ID cannot populate this funnel.
