# Climbing data federation

[Tracking issue #9686](https://github.com/boardsesh/boardsesh/issues/9686) · [Roadmap](../../ROADMAP.md) · [Existing Partner API](partner-api.md)

This is a proposal for interoperability. The public catalogue, aggregate stats and beta discovery stay free for every app. A climber can skip manufacturer sign-in. Apps need the climber's permission to exchange personal activity.

## One climb across several apps

A climber logs a private send on a Tension problem at 40°. Another app can see the public climb and, in the next batch, the aggregate contribution. It cannot read that tick. A training app with whole-logbook access can read it once, even if the climber connects the same app twice.

Suppose the manufacturer starts publishing the problem directly next month. A reader should still find one climb, keep its saved links and see its full history. Use a stable public ID and publish a mapping to the manufacturer's ID. Each ID includes its source namespace. Keep original IDs and revisions through every import and export.

| Situation | What Boardsesh does |
| --- | --- |
| An approved manufacturer starts publishing existing imports | Match verified source, layout and original ID. Attach the new ID to the existing listing and retain aliases. Treat the legacy feed and AT feed as two transports for one source. |
| A manufacturer adopts a climb first published on Boardsesh | Verify the mapping. Keep the Boardsesh ID and all tick references. Publish the association so readers can converge without adding another copy or counting the same contribution twice. |
| Two records have the same holds | Preserve existing board-specific canonicalisation. Check method variants and shared ownership. Names and holds alone cannot prove a match across sources. Review conflicts. |
| A publisher supplies a change | Verify its current identity, approved source, board, layout, record and action against the existing mapping. Reject any mismatch before writing or publishing. |

**Authority is local to the reader.** A signature establishes which repository published a record. Boardsesh chooses which records it accepts. Other readers can use the same mappings and make their own decisions. A manufacturer can author its own catalogue without controlling another board. Public reading needs no approval.

Prove this with two test sources. Test edits, alias changes, withdrawals and stats separately. Authorise each action on Kilter and verify it succeeds there. Repeat it against Tension with the same local ID and a valid signature. Expect zero changes to Tension listings, aliases, stats or exports. An alias never grants write access.

Test both orders of delivery, including a reader that already holds both IDs. Require one listing, both saved links, all genuine repeat sends, one count per origin and no new editing rights.

## Release order

| Release | Entry conditions | Work in order |
| --- | --- | --- |
| [Federation · Feasibility and demand](https://github.com/boardsesh/boardsesh/milestone/11) | Feasibility and demand can start alongside signed snapshots. No production rollout is implied. | [F16](https://github.com/boardsesh/boardsesh/issues/9687) · [F01](https://github.com/boardsesh/boardsesh/issues/9688) |
| [Federation 1 · Signed public snapshots](https://github.com/boardsesh/boardsesh/milestone/12) | The snapshot release can proceed while private sharing is tested. It needs neither a participating app nor an AT host. | [F02](https://github.com/boardsesh/boardsesh/issues/9689) · [F17](https://github.com/boardsesh/boardsesh/issues/9690) · [F18](https://github.com/boardsesh/boardsesh/issues/9691) · [F04](https://github.com/boardsesh/boardsesh/issues/9692) · [F20](https://github.com/boardsesh/boardsesh/issues/9693) · [F14](https://github.com/boardsesh/boardsesh/issues/9694) · [F05a](https://github.com/boardsesh/boardsesh/issues/9695) · [F07](https://github.com/boardsesh/boardsesh/issues/9696) · [F21](https://github.com/boardsesh/boardsesh/issues/9697) · [F15](https://github.com/boardsesh/boardsesh/issues/9698) |
| [Federation 2 · Public AT catalogue](https://github.com/boardsesh/boardsesh/milestone/13) | Start after signed snapshots pass and a named reader commits in writing to consuming the AT catalogue. | [F02a](https://github.com/boardsesh/boardsesh/issues/9699) · [F03a](https://github.com/boardsesh/boardsesh/issues/9700) · [F06](https://github.com/boardsesh/boardsesh/issues/9701) · [F05b](https://github.com/boardsesh/boardsesh/issues/9702) |
| [Federation 3 · Source-aware statistics](https://github.com/boardsesh/boardsesh/milestone/14) | Start after signed snapshots pass and the team records a decision on #9037. Require an approved live feed before claiming cross-publisher totals. | [F08](https://github.com/boardsesh/boardsesh/issues/9703) · [F09](https://github.com/boardsesh/boardsesh/issues/9704) |
| [Federation 4 · Personal activity](https://github.com/boardsesh/boardsesh/milestone/15) | Start only after a successful two-provider test (F01), delivery of #8482 and a named app’s written commitment to integrate. | [F02b](https://github.com/boardsesh/boardsesh/issues/9705) · [F03b](https://github.com/boardsesh/boardsesh/issues/9706) · [F10](https://github.com/boardsesh/boardsesh/issues/9707) · [F19](https://github.com/boardsesh/boardsesh/issues/9708) · [F11](https://github.com/boardsesh/boardsesh/issues/9709) · [F12](https://github.com/boardsesh/boardsesh/issues/9710) · [F13](https://github.com/boardsesh/boardsesh/issues/9711) |

The feasibility checks and snapshots can run together. At day 14, record separate demand and private feasibility decisions. Use an available 30-day traffic window or finish measuring later. A manifest request or prior API integration cannot stand in for a written commitment. A failed private test keeps personal exchange off. Existing downloads, manufacturer links and the Partner API continue.

## Public records and corrections

Start with a separate signed export alongside the [existing snapshot dataset](../data/board-snapshots-dataset.md). Cover every eligible public climb, including Boardsesh originals. Keep the existing download contract unchanged. A clean rebuild and applying all deltas to a checkpoint must give the same keys and revisions.

- **Eligibility.** Evaluate publication, listing, moderation, model release, wall permission, setter removal and board-specific restrictions at capture, export and delivery. Check geometry, aliases, credit, stats and beta too. Never release drafts, private account IDs or a first ascensionist's identity through this feed.
- **Definition.** Publish stable ID, source, layout, size, applicable hold sets, holds and roles, angle, rules, sequences, timing and revision. Include public descriptions by default. A source setting can withdraw just the text across aliases and old feeds. Preserve rules such as “no match”. Keep credit separately removable.
- **Spray walls.** Only the owner can opt in each public wall. Start off, separately from visibility and training consent. Share only necessary relative hold geometry. Exclude wall photos and exact location. Revoke during a backfill, invalidate stale generations and remove dependent public records on the next sync. A new wall starts off.
- **History.** The first recorded send or flash at any angle establishes the published definition. Private, setter and verified imported ascents count. An attempt alone does not. A later count correction cannot undo this protection. Apply safe, verified metadata corrections automatically. Review changed holds as a revision or new climb. Keep public definition revisions separate from internal source versions. Preserve known tick revisions and mark unknown history explicitly. Never invent a revision for an older send.
- **Publisher controls.** Scope creation, corrections, removals, statistics and beta separately. Rate-limit each publisher, pause unexpected key or host changes, verify rotation and support rollback of one affected batch. Only activate a live publisher after approval and verification.

### When a record disappears

| Signal | Default action |
| --- | --- |
| Confirmed manufacturer withdrawal | Keep the last eligible public version during independent review. Allow per-publisher overrides. Keep draft edits private. Record the decision, evidence and reviewer. |
| Confirmed removal with unclear initiator | Hide the listing, stats and beta pending review. |
| Failed fetch, missing page or partial batch | Retry without changing the listing. Keep bulk safeguards. |
| Setter takedown, privacy restriction, moderation or withdrawn Quantum route | Apply the restriction immediately, even for established climbs. |
| Confirmed duplicate | Retire the redundant listing and redirect where permitted. Preserve genuine sends and independently owned records. |

Keep supplier status separate from local visibility across legacy imports and AT. Issue versioned removals and recheck eligibility on restore. A compliant reader drops withdrawn data and rebuilds if its cursor is too old. Boardsesh cannot recall previously copied data from every independent host.

### Delivery

Write changes in the transaction that updates the source. Process committed changes in bounded chunks and make replay safe. Include policy changes even when no climb was edited. Never rely on the largest allocated sequence alone. Retain removal state across retries, cursor expiry and restore.

Publish per-layout manifests with digests, coverage, revisions and removal cursors. Verify an interrupted rebuild against the signed manifest. For the public AT release, size the layout and record distribution before fixing repository boundaries. Agree relay capacity, test write budgets and isolate the publisher host from personal accounts. Publish on a coarse schedule where appropriate and keep internal upstream versions out of public records.

Offer free external beta links and hosted availability with a Boardsesh watch page. Use live lookup for personal or revocable links. Credit the creator where known. Distinguish a known angle from coverage across all angles. Recheck visibility at watch time. Replicate no video files, playback grants or viewer identifiers.

## What the numbers mean

Keep a separate contribution history per publisher, source climb, angle, metric, unit, scale and coverage. Require cumulative `asOf`, a revision and the denominators behind averages. A newer valid correction can reduce a count. Reject stale reports. Pin one authoritative feed per metric, source and board. Keep the display projection separate so identical displayed results do not force device downloads.

Publish origin-only contributions in batches from the first contribution, including private accounts and “Only me” ticks. Explain that changes in very small counts can reveal activity or account overlap. Keep private evidence out of public records. Publish a query and per-layout export with a signed batch manifest. Avoid a repository write for every count change.

| Reports at 40° | Display |
| --- | --- |
| One source counts 100 distinct climbers and another counts 30, overlap unknown | 100–130 across these reports |
| Same reports, at least ten proven overlaps | 100–120 |
| One person confirmed in three one-person reports | One climber |
| 100 upstream ascents including repeats and 30 distinct people | Two labelled figures |
| Average without a denominator | A separate source average |

Use a new origin count, never the displayed net contribution. A linked account, attempted push or elapsed time cannot prove inclusion in a report. Match only verified membership in the exact revisions. An imported copy cannot cancel a native contribution. Mark missing coverage if the original publisher supplies no report. Retain legitimate votes before a send. Label derived totals so readers cannot add them back as new inputs.

Test merges with synthetic identities first. Require an approved external feed before reporting live combined figures. Use live private evidence only after F11 and policy review. Decide weighting in [#9037](https://github.com/boardsesh/boardsesh/issues/9037).

## Personal exchange

When a climber enables federation, offer Boardsesh hosting by default and a compatible existing AT account as an alternative. Confirm before provisioning. Use existing partner registration for clients Boardsesh serves. An AT publisher grant, an app registration and a climber's consent are separate decisions.

| Scope | Share and import independently |
| --- | --- |
| Logbook | The entire logbook, including private and imported ticks, attempts and notes. Explain current and future recipients before import. Protect restricted climb definitions and other people's private data. |
| Completed sessions | Permitted timing, grouping and duration. No implicit tick, coach note or training plan grant. Preserve the existing Partner API contract. |
| Workouts | Store prescriptions separately from performed plans. Pin the revision when the climber starts. Grant a prescribing app only its own results. Distinguish reported results from results derived from tick references. |

Test [Spaces](https://atproto.com/guides/spaces) on two pinned implementations with disposable records. A reader can see the whole granted Space. Separate writers, recipients and data classes as needed. Require explicit actions and write collections. A grant for A must fail on B. Test wider pre-existing grants, changed defaults and revocation on both hosts. Refuse unsafe transfers. Never fall back to publishing personal records.

Show the recipient, direction and host before provider consent. Verify returned permissions. Show what each connection can still access after revocation. An existing whole-logbook grant covers future imports. A separate provider grant may outlive local disconnection.

Adapt the [existing change feed](integration-platform.md). Preserve the original publisher, immutable event ID and owner across API and AT routes. Quarantine missing origin IDs. Test a duplicate delivered via both routes, a genuine repeat and a delete replayed after 91 days. Keep sufficient removal state to prevent resurrection. Recheck account visibility even without a tick edit.

## Proof before each release

Run an independent reference app against published formats and synthetic fixtures. Require two clean and interrupted runs, full agreement with expected results, zero restricted rows, zero duplicate effects and zero revived removals. Test late commits, rollback, stale caches and an unavailable provider. Measure lag and catch-up under a declared load. The tracking issues contain the proposed test targets.

Rehearse account migration and two isolated restores. Include server and account storage, blobs, private Spaces, revocations and data from other apps. Protect recovery keys separately. Block private access until identities, grants and removals reconcile. A public relay cannot recover private content. Record operating limits, abuse handling, recovery and exit procedures before signup.

Review notices, source permissions, retention and applicable access, correction, restriction, portability and deletion duties before each release. Keep a record of unresolved recipient copies. Update developer and privacy documentation together with each change.
