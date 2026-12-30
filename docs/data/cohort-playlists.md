# Boardsesh-made cohort playlists

Public playlists the nightly `refresh-recommendations` job writes for each common board setup: "Crowd Favorites · MoonBoard 2016 @ 40°", "Hidden Gems · Decoy Dungeon Trainer 12 x 12 @ 40°", "Fresh · Grasshopper 2020 GrandMaster 12 x 12 with Tweeners @ 40°". They give a board with few climber-made public playlists something to open on day one. Issue #5581, epic #8387 slice 5. A climber's own "Fresh" (`RECOMMENDED_FRESH`) is another list, with climbs of the last 30 days: [trending.md](trending.md#the-lists).

Code: the table is `COHORTS` in `packages/db/src/jobs/cohort-playlists.ts`; the job is `packages/db/src/jobs/refresh-recommendations.ts`; the ranking query is `buildRecommendationRefsSql` in `packages/db/src/queries/recommendations/recommendation-query.ts`.

## What a cohort is

One board setup: a layout, a size, an angle, and every hold set that layout ships with at that size. The full set is the setup most climbers on each layout have, and it is the board a playlist page draws when it has no session to read one from (`getBoardDetailsForPlaylist`: largest size, all sets).

The trade-off is on MoonBoard, where the add-on sets matter: on the 2024, Masters 2019 and both Mini lists, most climbs need a wooden or screw-on set (the 2016 lists need none, Masters 2017 a few). A climber whose saved board lacks those sets still sees the climbs; the app dims each row it cannot light (`canAddClimbToBoard`, rule 4: MoonBoard compares the climb's cells with the wall's sets) and leaves it out of the swipe order. Most saved MoonBoard setups have every set of their layout, so per-set cohorts would split the lists for a few climbers.

Each cohort publishes up to three variants, 50 climbs each, ranked by the recommendation engine:

| Variant | Qualifies when | Ranked by |
|---|---|---|
| Crowd Favorites | rated 4.0+ with 20+ ascents at the angle | ascents x rating, then size fit, Boardsesh sends, setter |
| Hidden Gems | rated 4.5+ with 5 to 50 ascents at the angle | rating, then size fit, Boardsesh sends |
| Fresh | published in the last 365 days (no ascents needed) | setter popularity, then newest |

### Which climbs fit

A climb goes in only when it:

- is on the cohort's layout, listed, not a draft and not hidden;
- needs no hold set outside the cohort's (`required_set_ids <@ sets`);
- fits the size (`compatible_size_ids @> size`), on every board but MoonBoard. MoonBoard comes in one size and `compatible_size_ids` is NULL on every MoonBoard climb, so a size test would empty every list. Climb search skips it for the same reason;
- has crowd stats at the cohort's angle (Crowd Favorites and Hidden Gems only);
- on MoonBoard, was set at the cohort's angle, or has no set angle recorded (`setAngleOnly`). Moon grades a problem for one angle. Some 40° problems have stats at 25° because people climbed them there (about 690 on MoonBoard 2016 alone), and they are not 25° problems.

### Attribution

Every cohort playlist is owned by the `system-recommendations` user, whose display name is "Boardsesh", so a playlist's creator reads Boardsesh wherever creators are shown. `generated_recommendation` holds the key `board:layout:size:angle:variant` (for example `moonboard:2:1:40:crowd-favorites`). The job upserts by that key, and Discover matches its `board:layout:size:angle:` prefix, so the key shape must not change.

The new-benchmarks lists (docs/data/new-benchmarks.md) use the same key shape, writer and owner, with size `0` because each one covers every size of its layout and is trimmed to the viewer's size when opened: `kilter:1:0:40:new-benchmarks`.

The name is the variant, the layout, the size and the angle. The size is left out when the layout has one size (MoonBoard, Touchstone). Where two sizes of a layout share a name (Grasshopper 2020 has a Master and a Ninja with and without Tweeners), every size of that layout carries its description too: "Grasshopper 2020 Master 8 x 12", "Grasshopper 2020 GrandMaster 12 x 12 with Tweeners". Kilter and Tension keep their published names (Kilter Homewall also repeats size names, but its names already say which board).

## The threshold

A variant is listed for a cohort only when at least **25 climbs qualify** for it (`COHORT_MIN_QUALIFYING_CLIMBS`); for Fresh, 25 fresh climbs that have at least one ascent at the angle, since a Fresh list of climbs nobody has climbed is not worth opening. The threshold is applied when the table is written, from production counts, not at run time: a cohort that later dips below it keeps refreshing, and a run that finds no climbs keeps the previous list (as before).

The counts behind the table, measured on the read-only replica on 2026-12-05 (climbs that fit the cohort and qualify; MoonBoard Fresh counted without the set-angle test):

| Board | Layout | Size | Angle | Crowd | Gems | Fresh with ascents | Listed |
|---|---|---|---:|---:|---:|---:|---|
| MoonBoard | 2016 | | 40 | 10,263 | 6,416 | 6 | Crowd, Gems |
| MoonBoard | 2016 | | 25 | 319 | 424 | 0 | Crowd, Gems |
| MoonBoard | 2024 | | 40 | 3,068 | 5,506 | 0 | Crowd, Gems |
| MoonBoard | 2024 | | 25 | 683 | 820 | 4 | Crowd, Gems |
| MoonBoard | Masters 2017 | | 40 | 9,925 | 3,697 | 0 | Crowd, Gems |
| MoonBoard | Masters 2017 | | 25 | 3,724 | 1,696 | 1 | Crowd, Gems |
| MoonBoard | Masters 2019 | | 40 | 6,104 | 4,358 | 13 | Crowd, Gems |
| MoonBoard | Masters 2019 | | 25 | 1,714 | 1,428 | 9 | Crowd, Gems |
| MoonBoard | Mini 2020 | | 40 | 2,560 | 1,164 | 0 | Crowd, Gems |
| MoonBoard | Mini 2025 | | 40 | 1,256 | 1,330 | 21 | Crowd, Gems |
| Grasshopper | 2020 | GrandMaster with Tweeners | 40 | 344 | 730 | 77 | all three |
| Grasshopper | 2020 | GrandMaster with Tweeners | 30 | 407 | 934 | 110 | Crowd, Gems |
| Grasshopper | 2020 | Master | 40 | 321 | 508 | 15 | Crowd, Gems |
| Decoy | Dungeon Trainer | 12 x 12 | 40 | 313 | 886 | 101 | all three |
| Decoy | Dungeon Trainer | 8 x 12 | 40 | 296 | 829 | 82 | all three |
| Touchstone | Winter 2020 | | 35 | 124 | 138 | 23 | Crowd, Gems |
| So iLL | Summer 2024 | 12 x 12 | 30 | 28 | 73 | 0 | Crowd, Gems |
| So iLL | Summer 2024 | 12 x 12 | 40 | 13 | 39 | 0 | Gems |

Left out:

- **Woods**: no climb has 20 ascents at any angle and 8 qualify as hidden gems. Revisit when the Woods catalogue has more logged ascents.
- **MoonBoard 2010**: 4 crowd favourites, 23 hidden gems.
- **The Mini MoonBoards at 25°**: no problem is set at 25°.
- **Fresh at a second angle of one setup** (Grasshopper GrandMaster at 30°): Fresh has no stats bounds, so its climbs do not depend on the angle, and the 30° list would be the 40° list again, same climbs in the same order. The original Kilter Homewall 10x12 rows already publish Fresh at both 40° and 45° (identical lists); they are left as they are, because a row dropped from the table stops refreshing but stays published.
- **MoonBoard Fresh**: most MoonBoard problems carry no publish date, and under 100 are dated this year. Add Fresh when the MoonBoard catalogue import brings new problems in.
- **Touchstone at 40°**: the board is climbed at 35°; 40° has 15 climbs with any ascent.
- **Spray walls**: one climber's own wall, mostly private. Never a cohort; `CohortBoardType` excludes `spray`.
- **Quantum**: no climb has more than one ascent.

The nine Kilter and Tension cohorts are unchanged (same keys, same names). Two of their lists come up short of 50 (Kilter Homewall 10x12 at 45°: 17 crowd favourites, 48 hidden gems).

To add a cohort, count what qualifies on the read-only replica, add the row, and check `cohort-playlists.test.ts` still passes: it fails a row whose layout, size, hold sets or angle the board catalogue does not have. The counting query, for one candidate (drop the size test on MoonBoard, add the set-angle test there):

```sql
SELECT count(*) FILTER (WHERE s.quality_average >= 4.0 AND s.ascensionist_count >= 20) AS crowd,
       count(*) FILTER (WHERE s.quality_average >= 4.5 AND s.ascensionist_count BETWEEN 5 AND 50) AS gems,
       count(*) FILTER (WHERE bc.published_at ~ '^\d{4}-\d{2}-\d{2}'
                          AND bc.published_at::timestamptz > now() - interval '365 days'
                          AND s.ascensionist_count >= 1) AS fresh_with_ascents
FROM board_climbs bc
LEFT JOIN board_climb_stats s
  ON s.board_type = bc.board_type AND s.climb_uuid = bc.uuid AND s.angle = 40
WHERE bc.board_type = 'decoy' AND bc.layout_id = 2
  AND bc.is_listed AND NOT bc.is_draft AND NOT bc.is_hidden
  AND bc.compatible_size_ids @> ARRAY[1]
  AND bc.required_set_ids <@ ARRAY[2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20];
```

## When it runs

The `refresh-recommendations` batch family, daily at 06:00 UTC on the homelab batch worker (docs/backend/background-workers.md). A cohort's climbs and its grade band are swapped in one transaction (docs/data/playlist-grade-summaries.md). The playlists have a layout, so Discover's layout filter places them on their own layout; the majority-layout rule for playlists with no layout does not apply to them.

On first deploy, nothing changes until the first 06:00 UTC run after the new `boardsesh-worker` image reaches the homelab (docs/operations/homelab-deploys.md). That run creates the new playlists. To create them sooner, enqueue the family by hand (`node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-recommendations`).

## Where they show

- Web `/playlists`: the curated section lists the 12 most popular generated playlists across every board (`cachedCommunityPlaylists`, cached 300 s). "Popular" is pins plus follows, then climb count, then `updated_at`. Almost no cohort list has a pin, most hold 50 climbs, and the job rewrites them in table order, so the last full lists the job wrote (the Grasshopper and Decoy rows) take most of the 12 places; MoonBoard lists rarely reach them. Giving each board its own slot is a display change, not a job change.
- `discoverPlaylists` with `generatedRecommendation: true` and a layout returns the lists for that layout; with `sizeId` and `angle` it narrows to one cohort.
- The mobile Discover shelves ask for `generatedRecommendation: false`, so they do not show cohort playlists today. Kilter and Tension climbers get the same three lists computed live for their own board ("For you" smart cards); other boards get nothing there yet (`RECOMMENDABLE_BOARDS`, and issue #8256).

## Cost

20 more ranked queries on MoonBoard and 18 on the other boards, plus one small write transaction per list (at most 50 climbs replaced and a grade band recomputed).

Measured on the replica, warm: the 27 existing queries take about 8.2 s in total, the 38 new ones about 7.2 s (MoonBoard 2016 at 40° is the slowest at about 0.65 s per variant; every non-MoonBoard query is under 0.2 s).

Each MoonBoard query walks its whole layout: a bitmap scan of the layout's `board_climbs` rows (MoonBoard 2016: 17,400 heap pages) and one `board_climb_stats` primary-key probe per climb. On a cold cache the new queries read at most the MoonBoard part of `board_climbs` (about 50,000 8 kB pages) and the MoonBoard stats rows (about 9,300 pages plus 3,900 index pages), roughly 500 MB. The 25° pass of a layout runs right after its 40° pass and finds those `board_climbs` pages warm. A stats-driven plan (qualifying stats rows first, as `buildRecommendationCountSql` does for counts) would read far fewer pages and is the next step if this run gets slow.
