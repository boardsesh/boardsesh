# Discovery follow-up: first-observed logged climbs, 12 December 2026

**Result:** item-item retains a modest advantage over popularity after removing
previously logged climbs, including prior attempts, across the angles present
in the frozen extract. The latest window improves native Recall@20 from 38.48%
to 40.56%: **+2.08 percentage points, paired-user 95% interval 0.81–3.30**.
The middle window is inconclusive. This supports a prospective discovery trial,
not an automatic ranker replacement.

This is a separate, post-hoc follow-up to the
[original recommendation study](recommendation-research-2026-12-11.md).
The original evaluator, protocol and numeric evidence remain unchanged.

## What "first-logged" means here

The earliest surviving `created_at` identifies the first observed log for each
user, board type and canonical climb UUID. Angle and tick status are not part
of that identity. A prior attempt at 25° therefore excludes the same climb from
40° candidates, just as a prior send does. A first attempt followed by a send
or another angle in the outcome window contributes only one first-log target,
at the first row's angle.

An existing record created before the prediction cutoff excludes a candidate
even if the record was edited later: a later update does not erase its previous
existence. Collaborative training retains the original conservative rule that
climb, ingestion and update timestamps all precede the cutoff. The first target
row must pass the original completed 14-day outcome gates. First-ingestion ties
at different angles are ambiguous and excluded from outcomes. A tied first log
counts as native only if every row at that first timestamp is native; mixed
origins remain an all-origin target. No mixed-origin first ties occurred in this
extract.

**The angle limit is material.** The frozen data contains only 25°, 30°, 35°, 40°
and 45°. All five are checked together, but an earlier log at another angle is
unobservable here. The product exclusion must use all angles in its database;
this analysis establishes only first-observed logging within the extracted
angles. Nor does first logging establish first physical attempt or first
exposure. Deleted history and current aliases remain limitations.

## Direct comparison against popularity

Both models rank the same full eligible historical pool and remove the same
previously logged identities. Popularity uses `log1p(as-of ascensionist_count)`.
Item-item uses the original shrunk cosine co-occurrence score over the last
50 distinct context interactions, with popularity as its tie-breaker and cold
fallback. Every eligible candidate is absent from the recipient's extracted
history, so their own prior attempts cannot supply self-co-occurrence for that
candidate. Present-day statistics, lighting, setter aggregates and embeddings
are unused.

Metrics average contexts within each user, then users equally. Native outcomes
have their own support; known-as-of imported history may still train a model.
Intervals directly pair item-item against popularity with 1,000 user-bootstrap
draws. These are exploratory intervals, not multiplicity-adjusted confirmation.

| Outcome window, UTC | Native users | Popularity Recall@20 | Item-item Recall@20 | Difference, percentage points (95% interval) |
|---|---:|---:|---:|---:|
| 30 Oct–13 Nov | 1,278 | 40.13% | 42.34% | +2.20 (0.82 to 3.53) |
| 13–27 Nov | 1,426 | 37.93% | 38.64% | +0.71 (−0.52 to 1.86) |
| 27 Nov–11 Dec | 1,492 | 38.48% | 40.56% | +2.08 (0.81 to 3.30) |

The latest native NDCG@20 is 0.2800 for popularity and 0.2913 for item-item:
difference +0.01129, interval +0.00239 to +0.01981. Its native targets comprise
11,674 first-observed user-climb identities across 1,906 contexts.

The advantage persists without recommending recorded prior projects in this
extract. It therefore cannot be explained solely by resurfacing those projects.
This does not quantify how much of the original study's gain came from project
resurfacing: outcome selection and candidate pools both changed, and the
unobserved-angle caveat remains.

## Where the result is stronger or weaker

Latest-window native results by board:

| Board | Native users | Popularity Recall@20 | Item-item Recall@20 | Difference, percentage points (95% interval) |
|---|---:|---:|---:|---:|
| Kilter | 899 | 28.72% | 31.66% | +2.93 (1.30 to 4.74) |
| MoonBoard | 516 | 53.90% | 55.69% | +1.79 (−0.20 to 3.76) |
| Tension | 223 | 45.32% | 44.97% | −0.36 (−2.08 to 1.57) |

Other boards have only 1–7 native users. The 688 native users represented in
cold contexts get identical popularity fallback from both models. Established
contexts, with at least 20 historical interactions, have 446 native users:
Recall@20 rises from 23.92% to 28.02%, a +4.10-point difference (1.40–6.80).
Users can appear in several board or history-depth cohorts; supports must not
be summed. These comparisons are exploratory and do not establish tuned
per-board winners.

## Coverage and reproducibility

All **1,751 / 2,008 / 2,127** eligible user contexts were evaluated across the
three windows, with no context or negative sampling. Historically eligible
candidates cover 96.81% / 95.88% / 96.47% of known-context first-log targets.
There are 21 / 16 / 37 unknown-current-catalogue targets and 3 / 0 / 2 empty
candidate contexts. The earliest-ingestion index excludes 289 / 425 / 315
ambiguous first-angle identities and 6,778 / 6,125 / 8,439 identities failing
the outcome time gates. The latter includes backdated imports and later edits;
the artifact does not split those causes.

The follow-up reuses the identical private input checksum recorded in the
[original manifest](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/manifest.json).
Static popularity ordering and sparse cached seed-neighbor vectors avoid
rescoring every catalogue row for every user. On the corrected local run,
evaluation took approximately 21 / 26 / 35 seconds per window, excluding input
loading and checksum work. This is an offline implementation observation, not
a production serving-cost benchmark.

```sh
vp exec python3 scripts/recommendation-research/discovery.py \
  --input .boardsesh/research-private/dataset.json \
  --output .boardsesh/research-private/discovery-first-observed-log.json
vp exec python3 -m unittest discover -s scripts/recommendation-research -p 'test_*.py'
```

All 81 focused research tests pass, including 18 new discovery tests and
randomized equivalence checks against full candidate ranking. Independent review
identified and corrected the first-timestamp provenance tie policy; the corrected
run has no such mixed-origin ties and preserves the initial numerical results.
Source, frozen-helper and input checksums are embedded in the
[aggregate artifact](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/discovery-first-observed-log.json).
Raw identities and interaction rows remain private and ignored.

The original catalogue survivorship, oracle context, physical compatibility,
weekly snapshot and exposure limitations still apply. The next ranking trial
should retain a strong popularity control, enforce the real all-angle unlogged
filter, and measure attributed first-log outcomes prospectively. This study
does not authorize changing the production ranking formula.
