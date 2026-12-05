# Boardsesh × Strava: review packet and launch gates

Research checked December 5, 2026. Boardsesh has no confirmed developer tier or
approved capacity. This packet accompanies the implementation; it is not evidence
of a live release or approval. Deployment and review submission remain separate.

## The pitch

Boardsesh helps climbers record sessions on compatible Kilter, Tension and
MoonBoard climbing boards. We want those sessions to sit alongside the athlete's
other training on Strava. A climber finishes a session and shares a personal
RockClimbing activity containing elapsed time, sends, flashes, hardest climb,
grade distribution, and their completed workout summary when available.

Boardsesh creates the climbing record. We do not need Strava activity history,
GPS tracks, social graphs, or other athletes' data to deliver this experience.
Connection asks for basic identity and activity creation access. Automatic sharing
requires an explicit opt-in; manual sharing remains available. In a group session,
each climber shares only their own climbing.

The accompanying image makes indoor climbing understandable in a Strava feed:
what board, how long, how many sends, and the grades climbed. It contains no GPS
route or fabricated training metrics. The current product lets the climber save
the image and attach it manually. We would like Strava to assess whether Boardsesh
qualifies for partner activity-media access so that the same image can accompany
the activity automatically, with athlete consent.

Our initial request is a small controlled pilot followed by reviewed capacity
matching measured demand. We can provide a test account, an end-to-end recording,
this card, privacy controls, and operational evidence. Requested capacity and
expected API volume will come from the pilot; neither is invented here.

## Card example

![Actual Boardsesh renderer output with synthetic demonstration statistics](../images/strava/session-card-example.png)

This PNG is produced by the implementation, using synthetic example statistics.
It is not an athlete's session, a live Strava screenshot, or AI-generated artwork.
The current card uses English labels and dual Font/V grades. The surrounding app
controls have all six supported locale catalogs.

## What Strava currently permits

| Need | Current route | Implication for Boardsesh |
| --- | --- | --- |
| Start testing | New apps start with one athlete; dashboard self-upgrade allows ten without review | Verify the owner's subscription and dashboard, then configure the exact capacity |
| More than ten athletes | Submit Developer Program review; Standard can grow to 9,999 | Prepare evidence during the pilot and request a justified next capacity |
| Extended Access | Reviewed commercial access; typically 10,000+ athletes | Discuss eligibility when demand supports it; no automatic approval claim |
| Automatic activity image | Partner capability, absent from the documented public create-activity API | Ask Strava specifically; ordinary athlete-capacity approval does not grant it |
| Manual image attachment | Save the PNG, then Strava → Edit Activity → Add Photos/Videos | Useful launch experience while partner eligibility remains unresolved |

Sources: [athlete capacity and review requirements](https://developers.strava.com/docs/rate-limits/),
[developer tiers and subscription FAQ](https://communityhub.strava.com/developers-knowledge-base-14/strava-api-faq-12906),
[Strava partner program](https://www.strava.com/connected-partnerships),
[public activity API](https://developers.strava.com/docs/reference/#api-Activities-createActivity),
and [manual media attachment](https://support.strava.com/en-us/articles/15401859-how-do-i-add-videos-and-photos-to-my-activity).

## How to shorten the rollout

1. **Use the ten-athlete self-upgrade.** Verify the real API dashboard first. Set
   the backend's cap to that number and invite only the pilot. There is no need
   to wait for a larger-capacity review to test the full experience.
2. **Prepare the submission during the pilot.** Record connect/consent, personal
   recap, successful Strava activity, saved card, and disconnect. Include all
   surfaces displaying Strava identity/data and the official Connect button.
3. **Measure a defensible request.** Report pilot athletes, recorded sessions,
   successful/failed/uncertain uploads, requests per activity, and expected active
   athletes. API capacity and API request limits are separate requests.
4. **Ask about media in parallel.** Send the concrete card and a short product
   recording with the partner inquiry. Ask for eligibility and technical
   requirements; keep normal activity export usable while awaiting that answer.
5. **Submit one complete packet.** Include a reachable support contact, public
   privacy/deletion information, test access, callback domain, requested capacity,
   request-volume estimates, and permission/retention explanations.

Strava reviews access case by case and does not publish a guaranteed fast-track
SLA in these sources. A commercial conversation may establish an appropriate path,
but paying, submitting duplicates, or asking for a speculative large quota is not
a documented shortcut. The meaningful acceleration available now is the
self-service pilot and a reviewable working product.
[Developer announcement](https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428),
[review criteria](https://communityhub.strava.com/developers-knowledge-base-14/strava-api-faq-12906).

## Implementation and acceptance evidence

| Area | Implemented behavior | Evidence still required before release |
| --- | --- | --- |
| Connect and consent | Official Connect artwork, signed one-use handoff, actual granted scopes checked, server-side pilot/capacity admission, auto-sharing off by default | Real iOS and Android OAuth round trip with the registered app |
| Personal activity | Ended-session facts, timezone, own visible ticks, workout, immutable accepted snapshot | Compare one real session's numbers and timezone with Strava |
| Reliable delivery | Atomic enqueue, bounded retries, persisted progress, no blind retry after ambiguous create, connection-generation fencing | Run real worker with restricted role and exercise failure recovery |
| Offline participation | Per-user finalization intent, local/remote session-end capture, pending and failed tick/workout writes block export | Close recap, restart offline, reconnect, and verify exactly one activity |
| Card | Authenticated preview and PNG share sheet, manual Strava instructions | Save image on both platforms; attach and inspect Strava's feed crop |
| Disconnect | Local token use stops first; provider revocation; deletion of cached provider details/export copies; late-write fences | Revoke from Boardsesh and Strava, verify no further uploads |
| Scope and privacy | Athlete identity/activity creation only; source climbing facts remain in Boardsesh; no Strava data fed to AI or other athletes | Review public consent/privacy text and retention confirmation |

The automated suite covers database admission races, opt-in cutoff, credential
rotation/replacement, forged webhook events, durable claims/rollback, 429 retries,
ambiguous outcomes, privacy, Unicode snapshots, mobile readiness and finalization.
These checks do not substitute for live OAuth, platform share-sheet testing, or a
Strava review decision. See [integration operations](./integrations.md) for config,
consumer-before-producer launch order, stop switches and reconciliation commands.

## Evidence checklist for the actual submission

1. **Application identity:** real app ID, owner contact, working callback, current
   dashboard capacity, subscription status and requested next capacity.
2. **Product recording:** connect, consent toggle, finish a short real climbing
   session, compare personal stats, inspect the activity and manually attach card.
3. **Control recording:** opt out, disconnect, provider-side revoke, reconnect,
   offline recovery, and an uncertain upload without automatic duplication.
4. **Demand and API budget:** measured pilot figures and a named request-volume
   model, including token refresh and webhook verification; no historical polling.
5. **Support and data handling:** public support/privacy/deletion links, official
   branding, retention explanation, and a test account with a recorded session.

Unfilled account facts remain launch gates. No external submission or partner
message has been sent by this change.

## Questions for Strava

- Can a board-climbing recording app qualify for automatic activity-media upload
  before reaching Extended Access scale? Which review, credentials and restrictions
  apply to this specific card?
- Is our requested pilot-to-public capacity appropriate for the measured audience,
  and what additional evidence would make review complete?
- We delete API-origin identity/tokens/links and exported snapshot copies when
  access is revoked. We retain independently recorded Boardsesh sessions and a
  minimal internal outcome marker to avoid duplicate creation. Does Strava require
  a different retention approach for those records?

These questions belong in the actual review/partner correspondence; the packet
does not claim Strava has approved their answers. Relevant obligations include
[consent, deletion and data-use policy](https://www.strava.com/legal/api_policy)
and the [API Agreement](https://www.strava.com/legal/api).

## Dated compatibility follow-up

`/oauth/revoke` and bearer request headers are implemented now. The new API host
is not available until January 4, 2027. Schedule validation after that date and
migrate before June 1, 2027; do not change to the future host before availability.
[Strava's migration dates](https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428).
