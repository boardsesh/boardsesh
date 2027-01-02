# Product event sampling

The mobile app, including its Expo browser target, keeps a deterministic 10%
sample of PostHog sessions for two high-volume impression events and one scan
nobody asked for:

| Event | Collection rate | Purpose |
| --- | --- | --- |
| `Play Drawer Actions Shown` | 10% of sessions | Which drawer actions were visible |
| `Wall Control Shown` | The same 10% of sessions | Which wall-control offer was visible |
| `Board Quickstart Scan Finished`, only with `trigger = 'app_open'` | The same 10% of sessions | How the silent scan when the app opens ended ([gym arrival](../product/gym-arrival.md)). Scans from the board picker stay at full rate |

All other events keep their existing collection rules. In particular, ticks,
successful board sends, signups, purchases and errors are not sampled by this
policy. `$screen` keeps its existing once-per-screen-per-session gate. GPU
diagnostics keep their separate sampling contract in
[Board render analytics](board-render-analytics.md).

The policy targets roughly 90% fewer events of these types, not 90% fewer
events across the project. The exact volume depends on how active the selected
sessions are. It takes effect only on clients running the new JavaScript.

## How the decision works

`createSessionEventSampler` in `@boardsesh/analytics` hashes the existing SDK
session ID with a versioned namespace. All of them use the same decision
for the entire session. It does not draw a new random number on each render,
capture attempt or module reload. Session rotation or the SDK reset creates a
new decision; no extra identifier, storage or feature-flag request is needed.
The sampler does not export the session ID as a new property.

Mobile injects the sampler into the shared `createAnalytics` wrapper. It runs
only after the existing consent gate supplies a client, before the event is
queued in the SDK. A denied or unresolved grant neither emits an event nor
reads the sampling session ID. www does not opt into this policy; it does not
emit any of them.

An intentionally omitted impression returns `true` from `capture`: the event
was handled. The exposure hook can then mark that transition as handled rather
than retrying on every render. A missing client or blocked consent still
returns `false`, preserving the existing capture-readiness retry.

If the SDK session ID is missing, empty or unreadable, the sampler keeps the
impression at full rate and marks it `unavailable`. It must not silently lose
an exposure because the SDK is still loading. Unrelated events keep their
existing properties in this fallback path.

## Event properties

For a known session, mobile events sent through the shared `track` and
`capture` methods carry:

| Property | Meaning |
| --- | --- |
| `analytics_sampling_version` | `1`, the policy and hash namespace version |
| `analytics_sample_cohort` | `included` or `excluded` from the impression sample |
| `analytics_sample_rate` | `0.1` for a retained impression; `1` for a full-rate event |
| `analytics_sample_weight` | `10` for a retained impression; `1` for a full-rate event |

Fallback impressions carry version `1`, cohort `unavailable`, rate `1` and
weight `1`. A caller cannot override the sampler's metadata. The cohort marks
session membership; an `excluded` action is still recorded at full rate.
SDK-generated events, direct SDK captures and the separate screen-tracking path
do not automatically receive these properties.

These are application properties, not a request for PostHog to extrapolate its
charts automatically. Existing event names, timestamps, UUIDs and consent
rules remain unchanged.

## Reading sampled impressions

For an approximate impression-event total, sum `analytics_sample_weight` over
the observed impression rows. Treat older rows without the property as weight
`1`; they were collected at full rate. Keep the sampling version and rollout
population visible when comparing periods. Do not multiply every event by ten.

For drawer or wall-control conversion, restrict both exposure and action rows
to version `1` and cohort `included`, match them by the SDK `$session_id`, and
count sessions with an actual observed qualifying exposure. Preserve the
existing visible-action, layout, source and surface filters. An action earlier
than its qualifying exposure must not count as an exposed conversion.

`trigger` decides whether a `Board Quickstart Scan Finished` was sampled, so sum
its weight rather than counting rows whenever `app_open` is in the series.

Report exposed and converted session counts alongside the conversion rate.
Never divide full-traffic actions by sampled exposures. Cohort filtering alone
does not turn a person-based, multi-session funnel into a session conversion
metric. Do not scale unique people, unique sessions or funnel conversion rates
by the event weight: a person with many sessions has more chances to enter the
sample, and repeated events are not independent observations.

Full-rate product-outcome and growth queries need no sampling adjustment.
Keep `unavailable` and pre-policy events separate from the included session
cohort when evaluating exposure-based conversion.

PostHog's [funnel documentation](https://posthog.com/docs/product-analytics/funnels)
describes its standard event-step conversion model. The session constraints
above are part of Boardsesh's sampled-impression contract.
