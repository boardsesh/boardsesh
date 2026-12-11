# Recommendation and generated-playlist research, 11 December 2026

**Decision:** prioritize correct board context, complete trending ingestion, and
board-specific grade targeting. Trial recency plus setter diversity for Fresh.
Test simple item-item personalization against a strong popularity control once
exposure and outcome attribution exist; defer neural models.

This is a research spike with executable models and aggregate evidence, not a
production rollout. No production data or PostHog configuration was changed.
Three independent agents examined ranking, climber experience, and evaluation
validity, then cross-reviewed implementation and fixes.

The [first-log follow-up](recommendation-discovery-followup-2026-12-12.md) applies the
subsequent product decision that recommendations should help climbers discover
a climb they have never logged. It tests the rankers against that outcome.

## Scope and evidence

The study uses source commit `dcf62e7f7e` and a replica snapshot from
**2026-12-11 12:48:22 UTC / 23:48:22 Sydney**. Earlier code-audit notes from the
initial checkout were superseded by checks against this commit.

The private extract contains 821,013 public catalogue climbs, 790,906 current
climb-angle statistics, 1,792,794 deduplicated historical observations, and
575,730 ticks from 5,445 pseudonymous accounts. It spans seven board types and
angles 25°, 30°, 35°, 40° and 45°. These angles cover current public cohorts;
they do not cover every angle people climb. The current catalogue and aliases
are not historical snapshots.

The generated-playlist inventory has 94 lists: **65 ranked lists across 27
configurations**, plus 29 new-benchmark lists. The static experiment covers all
65 ranked lists. Benchmark lists use a different selection mechanism and were
inventoried, not retuned. Personalized At Your Level was investigated through
code and separate grade/ranking experiments.

Every database read required the dedicated readonly login, standby recovery and
a repeatable-read read-only transaction. Replay lag was approximately 1–4
seconds in recorded guards. A parallel-query shared-memory error was resolved
with a transaction-local serial planner setting; server configuration was not
changed. The temporary SSH tunnel was closed after SQL checks.

The extract omits email addresses, private account-profile fields and free-text
notes. Public setter handles are retained privately for diversity analysis. User IDs
were replaced by keyed pseudonyms with the key discarded. Those interaction
rows remain private in an ignored mode-0700 directory, with the dataset mode
0600. The private science repository retains the aggregate evidence linked below.

Evidence: [manifest](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/manifest.json),
[inventory](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/inventory.json),
[replica health](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/replica-health.json),
[reproduction instructions](../../scripts/recommendation-research/README.md).

## 1. Correctness and data plumbing come first

### Recommendations can ignore the selected wall

The mobile smart-list initial request omits board UUID, size and angle. Although
it passes `activeBoardInput`, the shared hook only serializes that input with a
view, and recommendation views are disabled. Queue pagination passes board name
but omits the overrides used by recommendation target resolution. Card counts
also lack board context and cache by authentication token only.

The backend consequently falls back to the largest owned or inferred board.
This is established by the current code path, not a measurement of affected
users. A more accurate score on the wrong wall remains the wrong recommendation.
Forwarding only a board UUID is insufficient for gym/shared boards that the
current user does not own; define and validate current geometry consistently
across counts, first page and subsequent pages.

References: mobile `app/(tabs)/discover/smart/[type].tsx`,
`packages/shared/playlists-react/src/use-smart-playlist.ts`,
`use-smart-playlist-counts.ts`, backend
`graphql/resolvers/playlists/queries/smart-playlists.ts` and
`helpers/recommendation-board-target.ts`.

### Trending coverage is severely incomplete

The live `board_climb_send_stats` table contains **100 rows**. PostHog records
**37,656 distinct climb UUIDs** and 334,301 lighting events during the comparable
90-day window ending 11 December at 06:01 UTC. That is before catalogue matching,
so it is not an exact eligible-climb coverage percentage.

The refresh query has no explicit limit/order, ignores completeness metadata,
and replaces the table using only the returned `results`. PostHog's query tool
documents a default 100-row result limit for its tool; that alone does not
prove the direct HTTP endpoint's limit. These observations strongly implicate
truncation, but the raw production HTTP response and its truncation fields were
not captured. Treat the coverage discrepancy as proven and the precise failure
mechanism as a high-confidence hypothesis needing a response-level regression.

Repair with a fixed time window, deterministic complete retrieval, validated
response shapes, and an atomic replacement only after all pages are confirmed.
A truncated response must retain the previous table and fail visibly. Track
rows returned, matched, aliased, excluded and written, plus aggregate age.

The stored 100 rows represent only 313 lighting events in their 30-day columns.
Replacing raw counts with unique people against this incomplete table barely
changes current lists; that does not establish that a complete unique-person
signal would have no value.

Evidence: [PostHog completeness query](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/posthog_completeness.json),
[replica health](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/replica-health.json).

### Lighting events are not climbing sends

In the fixed 30-day diagnostic window, 111,628 events had a climb UUID. They
collapse to 69,194 person–climb pairs and 83,112 person–climb–day observations.
Deduplicating per person removes **38.0%** of raw volume; person-day deduplication
removes **25.5%**. Yet raw-count and distinct-person top-50 lists share **44
climbs**, and the leading person's mean share in the raw top 50 is only 5.54%.
Repeat lights are a real distortion, but this evidence does not support claiming
that a few individuals dominate the most popular climbs.

Use lighting as a weak interest signal, with bounded influence and expiry.
Angle is absent from the aggregation. Consent, controlling-phone/shared-session
bias, and incomplete sampling metadata remain. No captured event with a
sampling rate below one appeared in this window, but most events lack the rate
property; absence of sampling cannot be proven for them.

Evidence: [repeat-light analysis](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/posthog_repeats.json),
[rank comparison](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/posthog_ranking.json),
[telemetry provenance](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/posthog_provenance.json).

## 2. Fresh needs recency, diversity and honest supply limits

The current Fresh order is lexicographic: setter score first, publication date
second, quality third. A climb from a higher-scoring setter always wins against
one from a lower-scoring setter, even when nearly a year older.

Ten current-catalogue models compare the production baseline, unique people,
quality shrinkage, removal of the fullness multiplier, setter caps, exact hold
fingerprint deduplication, recency half-lives of 14/30/60 days, and a combined
model. The combined model enables unique people, quality shrinkage, removal of
fullness, setter caps, fingerprint deduplication and 30-day decay. For Fresh,
unique people and fullness do not enter the score, but quality shrinkage does;
the combined table is not an isolated recency-plus-diversity ablation.
Eligibility is identical within each cohort/variant. The Fresh score
bounds the setter prior and multiplies it by age decay. Setter limits are two
in the first 12 and five in the first 50, with explicit supply-based relaxation.

| Fresh configuration | Baseline median age | Combined median age | Largest setter share, before → after |
|---|---:|---:|---:|
| Kilter Original 12×12, 40° | 300.5 days | 7.7 days | 22% → 10% |
| Kilter Homewall 10×12, 40° | 310.5 days | 75.3 days | 10% → 10% |
| Tension TB2 Mirror, 40° | 305.4 days | 247.6 days | 76% → 10% |
| Grasshopper GrandMaster, 40° | 333.2 days | 316.4 days | 16% → 10% |

Across 12 Fresh lists, the mean fraction published within 30 days increases
from 1.17% to 25.0% under the combined scenario. These configurations overlap,
so this is an equally weighted configuration summary, not a count of unique
climbs or users. The 14/30/60-day variants produce similar broad freshness
results; no outcome evidence selects an optimal half-life.

**Supply limits matter.** Some configurations remain old even under strong
recency scoring. Fresh also has sparse angle-specific grades: for TB2 Mirror,
the combined list has 34 ungraded climbs versus 11 in the baseline. Only `mean_known_quality` describes rated survivors; the separate
`mean_quality` field is the production score input with missing ratings set to
zero. Neither a change in that imputed mean nor the rated-survivor mean proves
that newer unrated climbs are better. Do not fill a beginner's session with unknown-grade
Fresh climbs merely to meet a freshness quota. Consider a shorter honest list,
an explicit “recent additions” label, or a different shelf when recent supply
is thin.

Setter caps alone reduce mean top-50 maximum setter share from 20.6% to 10.5%
for Crowd Favorites, retaining 88.2% of baseline membership. Hidden Gems retains
97.3%; Fresh retains 87.2%. This is a controlled composition tradeoff, not a
validated user-preference gain. Exact fingerprint deduplication changes none of
the tested top-50 memberships; many boards have no fingerprints, so that does
not establish movement diversity. Removing fullness changes roughly one fifth
of Crowd/Gems membership without outcome evidence; do not ship that ablation
independently yet.

SQL verification ran the actual production query builder for all 65 cases:
**65/65 top-50 memberships matched**, 54/65 orders matched, and 63/65 candidate
counts matched. Eleven Hidden Gems cases differed in ordering; a sampled tie
was confirmed as PostgreSQL `en_US.utf8` collation. Two Fresh pools changed by
one candidate across snapshots five minutes apart, with unchanged top-50
membership. First-12 parity is not universally established. The model baseline
is a recomputation, not a reconstruction of materialized lists kept after an
empty refresh. In this sequential replica probe, ranked-query median latency
was 180 ms, p95 867 ms and maximum 2.11 s; count-query median was 126 ms. These
include tunnel overhead and mixed cache conditions, not production latency
benchmarks or a serving-cost estimate for new models.

Evidence: [methods](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/playlist-methods.json),
[baseline](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/playlists-baseline.json),
[combined](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/playlists-combined.json),
[setter-only](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/playlists-setter-diversity.json),
[SQL parity](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/parity.json).

## 3. Grade targeting

Three non-overlapping 14-day outcome windows start 30 October, 13 November and
27 November, with the latest ending 11 December 00:00 UTC. Features require
climb, ingestion and update timestamps before the cutoff. Current community
grades never fill historical gaps; the latest historical row must be at most
28 days old. Successful repeats are deduplicated for percentile estimates.

The five initial hypotheses were fixed before reading their results: current
cross-board lifetime maximum including MoonBoard's +2 V adjustment;
board-specific lifetime p90; recent 90-day board p75; recent board p90; and p90
shrunk toward lifetime board p90 with weight `n/(n+10)`. The current global
maximum is applied directly to target-board raw grade bands, reproducing the
existing lack of inverse MoonBoard adjustment. This is an as-of approximation
within the extracted angles, not an exact replay of every production send.
The artifact separately counts invalid raw-grade maxima that can make the
production max-before-conversion rule differ from the initial model.

Latest-window native outcomes, macro-averaged over **1,089 users**:

| Grade-band centre | Coverage of later chosen send grades | Mean absolute centre error |
|---|---:|---:|
| Global-max approximation on extracted scope | 73.0% | 2.565 V |
| Lifetime board p90 | 89.4% | 1.365 V |
| Recent board p75 | 89.1% | 1.150 V |
| Recent board p90 | 89.0% | 1.345 V |
| Shrunk recent board p90 | 88.6% | 1.348 V |

The global-max baseline covers only extracted board types and angles. Exactly
one user-board maximum in each window is unmappable; production max-before-
conversion can differ from the initial mapped-maximum model for that case.
The baseline is therefore not exact production parity.

All use the band `[centre−3, centre+1]`. Fractional percentile centres are kept,
so the count of integer grades admitted can differ from an integer maximum.
Coverage is agreement with later self-selected logged grades, **not** estimated
strength, send probability, recommendation conversion or enjoyment.

Recent p75 improves band coverage by 16.1 percentage points versus the current
approximation, with a paired user-bootstrap 95% interval of **13.7–18.6 points**.
The result persists for previously unsent target items. It does not establish
that recency is the winning ingredient: lifetime board p90 is at least as good
on coverage. Lowering the centre also excludes more of the hardest later
choices. Preserve an explicit project/stretch control instead of treating one
estimated level as every session's goal.

Two additional max-based ablations were added **after** observing these results
to distinguish board/scale handling from percentile reduction and recency.
They are exploratory, not untouched-holdout confirmation. In the latest native
window, lifetime board max covers 82.5% and recent board max 85.6%. Comparing
global and board maxima changes both board pooling and MoonBoard's offset;
it does not isolate pooling alone. Within-board maxima hold that scale choice
fixed and suggest some recency benefit, while percentiles provide larger gains.
The recent-p75 versus lifetime-board-p90 coverage difference is −0.27 points
(95% interval −1.20 to +0.72): there is no demonstrated coverage advantage for
recent p75 in this comparison. It places more later sends above the band
(6.46% versus 3.50%), illustrating the comfortable-versus-project tradeoff.

The native comparison excludes 428 target users lacking graded training.
Kilter, MoonBoard and Tension have 680, 380 and 151 user-board observations;
users can appear on multiple boards. Other boards have negligible support.
Do not generalize this result to cold starts or every board.

Evidence: [ability models and all windows](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/ability.json).

## 4. Temporal ranking and session composition

The temporal ranker compares seven fixed formulas: popularity, a quality ×
log-popularity approximation, shrunk quality, grade-fit popularity, item-item
co-occurrence, a grade/co-occurrence hybrid, and a setter-capped hybrid. All
eligible historical candidates are scored; the main run includes every context
rather than the default 300-context cap. Predictions are evaluated against
distinct future choices of previously unsent climbs, including logged attempts.
Success and native-tick subsets have their own support counts. User-level macro
averages and paired bootstrap intervals prevent prolific loggers from directly
dominating the headline metric. The baseline is explicitly not the exact
production ranker: its physical fullness, current setter and lighting inputs
cannot be reconstructed safely from current aggregates. Its research candidate
universe includes all valid as-of statistical rows, rather than imposing each
production shelf's quality/ascent thresholds or At Your Level band. Consequently
its absolute Recall/NDCG are not measurements of the shipped product.

The run completed all **1,798 / 2,065 / 2,189 contexts** in the three windows;
none were sampled. Its protocol hash matches the frozen evaluator. The final
window contains 12,682 distinct native user-context-climb targets across 1,949
contexts and **1,521 users**. These are previously unsent climbs, which may
already have been attempted. Native metrics include native targets in mixed-
origin contexts and can use known-as-of imported training history.

| Fixed ranking formula | Native Recall@20 | Native NDCG@20 |
|---|---:|---:|
| Quality × log-popularity approximation | 32.34% | 0.2023 |
| Shrunk quality × log-popularity | 32.41% | 0.2028 |
| Popularity | 38.03% | 0.2797 |
| Grade-fit popularity | 37.08% | 0.2752 |
| Item-item co-occurrence | 40.14% | 0.2906 |
| Grade/co-occurrence hybrid | 39.52% | 0.2876 |
| Setter-capped hybrid | 37.23% | 0.2795 |

Recall is the share of those later choices found in the top 20; NDCG also
rewards placing them earlier. Item-item improves native recall by **7.80
percentage points** versus the quality/popularity approximation (paired-user
95% interval **6.30–9.26 points**). The hybrid improves it by 7.18 points
(5.48–8.78). However, plain popularity already gains 5.69 points (4.56–6.78).
Item-item's additional 2.11-point advantage over popularity is a point
comparison; the recorded intervals do not test that pair. Do not attribute the
whole baseline difference to personalization.

Earlier-window item-item recall is 41.14% and 38.12%, versus popularity's
39.33% and 37.99%. The second window shows almost no incremental gain.
Grade-fit alone underperforms plain popularity in all three windows, despite
the separate V-grade band experiment's strong result. The temporal kernel uses
nonuniform difficulty IDs with sigma 2, so it does not test the proposed V-scale
band policy. Quality shrinkage has negligible impact on these head rankings.

Board differences matter. In the final window, item-item versus popularity is
31.12% versus 28.13% for Kilter (916 native users), 55.31% versus 53.44% for
MoonBoard (526), and **44.41% versus 45.60% for Tension (227)**. The hybrid
reaches 55.90% on MoonBoard, while item-item is stronger on Kilter. Users can
appear on several boards; other boards have only 1–7 native users each. These
are exploratory cohort comparisons, not evidence for tuned per-board winners.

Cold contexts include 694 native users; popularity, grade-fit, item-item and
the uncapped hybrid agree there, as expected from their fallback rules.
Among established contexts (at least 20 distinct previous interactions, 457
native users), the hybrid reaches 27.95% recall versus popularity's 22.30%.
Across all users, graded recent history is available for a macro-average 55.9%
of contexts. The user-macro average of within-context candidate fractions with
nonzero collaborative scores is 8.45%; this is not pooled catalogue coverage.
An explicit cold-start path remains essential.

Across all evaluated users, the setter cap lowers mean maximum setter share
from 22.85% to 10.01%, but
also lowers native recall from 39.52% to 37.23%. Mean list length changes only
from 19.9668 to 19.9660, also over all users. The Tension recall drop is particularly large:
43.59% to 34.33%. A cap is a diversity tradeoff, not a free accuracy improvement;
do not copy the Fresh composition rule indiscriminately into personalized lists.

Historical candidates cover 96.84%, 96.00% and 96.57% of known-context targets.
The windows separately exclude 23/19/39 unknown-catalogue targets and contain
3/0/1 empty candidate contexts. The update-time guard excludes
43,411/28,023/16,140 training rows, leaving 97/63/33 users entirely without
training rows because of that guard. These conservative exclusions and the
catalogue/context assumptions limit interpretation; bootstrap intervals do not
cover them or adjustment for multiple model comparisons.

**Next ranking experiment:** compare a strong popularity control with item-item
and the hybrid after exposure instrumentation, stratified by board and history
depth. Keep fallback behavior identical and verify physical compatibility before
serving. The offline evidence supports a collaborative candidate for a trial;
it does not yet justify neural embeddings or a universal replacement ranker.

Evidence: [all temporal windows, cohorts and intervals](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/temporal.json).

A separate constructive session experiment uses 27 board configurations × four
hypothetical grade levels (V2/V4/V6/V8). Each 12-climb scenario requests three
warm-ups, six volume climbs and three projects, with fixed non-overlapping grade
bands, quality ≥4, ≥5 ascensionists, at most two climbs per known setter and no
repeated known fingerprint. Physical fit remains a hard gate, and shortages
never fill from a different grade band.

| Scenario | Complete 12-climb sessions | Configurations tested |
|---|---:|---:|
| V2 | 15 | 27 |
| V4 | 21 | 27 |
| V6 | 25 | 27 |
| V8 | 22 | 27 |

The constructor fills **83/108 scenarios**. It is a greedy feasibility test:
a complete list proves an assignment exists, but an incomplete one is not proof
of impossibility. Unknown grades are excluded, and some boards have thin easy
or hard supply. These quotas are product hypotheses, not validated training
prescriptions. Before offering “build my session,” allow explicit comfortable
and project bands, show a truthful smaller list when needed, and evaluate user
choices prospectively. No fatigue, movement style or actual session outcomes
were modeled.

Evidence: [session feasibility](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/sessions.json).

## 5. What to implement and how to decide

1. **Make all recommendation requests use the selected wall.** Validate geometry
   for owned, gym and shared boards; bind counts, cache keys, page one and queue
   continuation to the same context. Regression: switch board/angle/hold sets
   and verify every returned climb fits the visible configuration.
2. **Make trending refresh complete and observable.** Prove the response-level
   truncation mechanism; test over 100 and multiple pages, duplicate/aliased
   UUIDs, malformed pages, partial failures and atomic replacement. A refresh
   must report complete coverage or retain the prior aggregate with an error.
   Collect the complete aggregate in shadow first: activating a previously
   incomplete boost can materially reorder recommendations. Compare slates by
   board and grade, bound its influence and expiry, and provide a rollback flag
   before enabling its score contribution.
3. **Trial a board-specific level instead of one global lifetime maximum.**
   Start with the simpler robust board estimate. Without graded history, offer
   user-chosen comfortable/project bands on the selected board, with public
   quality/popularity inside those bands; missing history is not low ability.
   Keep comfortable climbing and projects distinct. Validate raw
   grade scales and clamp/round policy before changing eligibility. Items 3 and
   4 require item 5's exposure instrumentation before a user-facing experiment.
4. **Trial bounded recency plus setter diversity for Fresh.** Preserve physical
   fit and hide/label unknown-grade items when a grade-constrained session needs
   them. Retain the current ranker behind a flag; monitor candidate supply,
   empty/short lists, grade coverage, concentration and latency.
5. **Instrument exposure before claiming a recommendation win.** Record request
   ID, model/version, geometry, returned slate, actual visible ranks and action
   attribution. Keep consent rules; never record personal notes. Randomize
   consistently by user and account for shared-session spillover. Predeclare
   the primary proxy as at least one native logged attempt/send/flash within seven
   days on a previously unlogged climb from an actually visible recommendation,
   matching request, board and angle. Lighting alone does not qualify. Use all
   randomized eligible users in the denominator, including those with no action;
   freeze attribution for repeated exposures before the trial. Queueing,
   favorites and enjoyment ratings are secondary. Size the test from measured
   eligible exposures, not invented traffic assumptions.

PostHog currently has only 29 Fresh opens in the 30-day diagnostic window
(17 home, 12 Discover); unique people across sources cannot be summed. At Your
Level has 310 opens (232 home, 78 Discover). There is no verified full
recommendation-slate/rank exposure event. `Set Active Climb.source` is just
`mobile` in inspected values. A simple open→tick association would therefore
mix unrelated climbs, existing choices and recommendation effects. No causal
conversion rate is claimed here.

Evidence: [smart-list opens](https://github.com/boardsesh/boardsesh-science/blob/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence/recommendations-2026-12-11/posthog_opens.json).

## Method limits and follow-up research

Current catalogue survivorship, current aliases, mutable/deleted ticks, weekly
snapshot lag and unobserved exposure remain. Historical contexts are derived
from future board/layout/angle choices, an oracle context shared by all models.
The historical ranker does not reconstruct size/hold-set state and is a
layout-level comparison, not exact physical recommendation replay. The frozen
evaluator's phrase "upper-bound candidate metrics" does not imply a numerical
upper bound: oracle context and incompatible extra candidates can bias metrics
in opposite directions. Unknown
current-catalogue targets are counted separately; missing historical candidates
inside known contexts remain misses. Native outcomes are reported separately
from imported histories. Attempts are positive evidence of interest, never
negative preference labels.

Full candidate ranking avoids sampled-negative metric distortion, which can
change algorithm ordering even in expectation ([Krichene and Rendle, 2020](https://research.google/pubs/on-sampled-metrics-for-item-recommendation/)).
Observed interaction logs also reflect prior recommendation exposure and choice,
so offline comparisons cannot establish causal gains ([De Myttenaere et al., 2015](https://arxiv.org/abs/1511.01280)).
Bootstrap intervals cover user sampling variability, not those structural biases
or selection among multiple tested formulas.

Embeddings/neural recommenders were not trained: the current similarity serving
path uses hold-overlap neighbors, and the older embedding table has a paused
refresh. First establish a complete signal pipeline and prospective benchmark.
Geometry can support duplicate avoidance and exploration candidates, but hold
overlap alone is not a validated movement-style preference signal.

## Verification

Reproduction commands and privacy constraints live in the
[research README](../../scripts/recommendation-research/README.md). Independent
review covered temporal leakage, denominators, private extracts, candidate
constraints, SQL parity, model formulas and session feasibility. All actionable
findings were fixed and re-reviewed. All 63 focused tests and the full repository
typecheck passed. The completed temporal artifact passed independent checks of
protocol identity, complete-context coverage, matched denominators and fallback
behavior. PR/CI status accompanies the handoff.
