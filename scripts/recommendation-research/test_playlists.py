"""Meaningful synthetic contracts for the offline playlist comparison."""

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import unittest

import playlists


SNAPSHOT_AT = datetime(2026, 12, 11, tzinfo=timezone.utc)


def fixture_climb(uuid, *, setter="setter", age=10, sizes=None, sets=None):
    return {
        "uuid": uuid,
        "board_type": "kilter",
        "layout_id": 1,
        "setter_username": setter,
        "compatible_size_ids": [10] if sizes is None else sizes,
        "required_set_ids": [1] if sets is None else sets,
        "published_at": (SNAPSHOT_AT - timedelta(days=age)).isoformat(),
        "hold_fingerprint": uuid,
    }


def fixture_stats(uuid, *, quality=4.7, ascents=30, angle=40, grade=20):
    return {
        "climb_uuid": uuid,
        "board_type": "kilter",
        "angle": angle,
        "display_difficulty": grade,
        "quality_average": quality,
        "ascensionist_count": ascents,
    }


def fixture_snapshot(climbs, stats=None):
    return {
        "snapshotAt": SNAPSHOT_AT.isoformat(),
        "cohorts": [{
            "board_type": "kilter", "layout_id": 1, "size_id": 10, "angle": 40,
            "set_ids": [1, 20], "shorter_size_ids": [7], "narrower_size_ids": [9],
        }],
        "catalog": climbs,
        "stats": [fixture_stats(climb["uuid"]) for climb in climbs] if stats is None else stats,
        "setters": [],
        "lights": [],
    }


def eligible(snapshot, variant="crowd-favorites"):
    return playlists.candidates(playlists.prepare(snapshot), snapshot["cohorts"][0], variant)


def rank(snapshot, variant="crowd-favorites", options=None):
    return sorted(eligible(snapshot, variant), key=lambda climb: playlists.rank_key(climb, variant, options or {}))


class PlaylistExperimentTests(unittest.TestCase):
    def test_hard_board_layout_size_set_visibility_and_angle_constraints(self):
        good = fixture_climb("good")
        wrong_board = {**fixture_climb("board"), "board_type": "tension"}
        wrong_layout = {**fixture_climb("layout"), "layout_id": 8}
        wrong_size = fixture_climb("size", sizes=[7])
        wrong_sets = fixture_climb("sets", sets=[99])
        hidden = {**fixture_climb("hidden"), "is_hidden": True}
        draft = {**fixture_climb("draft"), "is_draft": True}
        unlisted = {**fixture_climb("unlisted"), "is_listed": False}
        wrong_angle = fixture_climb("angle")
        snapshot = fixture_snapshot([good, wrong_board, wrong_layout, wrong_size, wrong_sets, hidden, draft, unlisted, wrong_angle])
        snapshot["stats"][-1]["angle"] = 45
        self.assertEqual([climb["uuid"] for climb in eligible(snapshot)], ["good"])
        # Fresh is deliberately allowed without stats at this angle.
        self.assertEqual({climb["uuid"] for climb in eligible(snapshot, "fresh")}, {"good", "angle"})

    def test_variant_thresholds_are_inclusive_and_gems_upper_bound_is_real(self):
        names = ["crowd-edge", "gem-low", "gem-high", "over", "low-quality"]
        snapshot = fixture_snapshot([fixture_climb(name) for name in names], [
            fixture_stats("crowd-edge", quality=4, ascents=20),
            fixture_stats("gem-low", quality=4.5, ascents=5),
            fixture_stats("gem-high", quality=4.5, ascents=50),
            fixture_stats("over", quality=5, ascents=51),
            fixture_stats("low-quality", quality=3.99, ascents=100),
        ])
        self.assertEqual({climb["uuid"] for climb in eligible(snapshot)}, {"crowd-edge", "gem-high", "over"})
        self.assertEqual({climb["uuid"] for climb in eligible(snapshot, "hidden-gems")}, {"gem-low", "gem-high"})

    def test_moonboard_size_bypass_set_angle_rule_and_variant_subset(self):
        snapshot = fixture_snapshot([
            {**fixture_climb("matches"), "angle": 40},
            {**fixture_climb("null-angle"), "angle": None},
            {**fixture_climb("wrong-angle"), "angle": 25},
        ])
        cohort = snapshot["cohorts"][0]
        cohort.update(board_type="moonboard", set_angle_only=True, variants=["crowd-favorites", "hidden-gems"])
        for climb in snapshot["catalog"]:
            climb.update(board_type="moonboard", compatible_size_ids=None)
        for stats in snapshot["stats"]:
            stats["board_type"] = "moonboard"
        self.assertEqual({climb["uuid"] for climb in eligible(snapshot)}, {"matches", "null-angle"})
        self.assertEqual({result["variant"] for result in playlists.run(snapshot)["results"]}, {"crowd-favorites", "hidden-gems"})

    def test_null_required_sets_does_not_pass_sql_subset_filter(self):
        snapshot = fixture_snapshot([{**fixture_climb("null-sets"), "required_set_ids": None}])
        self.assertEqual(eligible(snapshot), [])
        snapshot["cohorts"][0]["set_ids"] = []
        self.assertEqual(len(eligible(snapshot)), 1)

    def test_fresh_strict_boundary_missing_dates_and_future_reporting(self):
        snapshot = fixture_snapshot([
            fixture_climb("inside", age=364.99), fixture_climb("boundary", age=365),
            fixture_climb("future", age=-1), {**fixture_climb("bad"), "published_at": "garbage"},
        ], [])
        selected = eligible(snapshot, "fresh")
        self.assertEqual({climb["uuid"] for climb in selected}, {"inside", "future"})
        measured = playlists.metrics(selected)
        self.assertEqual(measured["unknown_grade_count"], 2)
        self.assertIsNone(measured["grade_p10"])
        self.assertEqual(measured["future_publication_count"], 1)
        self.assertEqual(measured["published_within_30d_pct"], 0)

    def test_baseline_fresh_is_setter_then_date_then_quality_then_uuid(self):
        snapshot = fixture_snapshot([
            fixture_climb("old-star", setter="star", age=300),
            fixture_climb("new-other", setter="other", age=1),
            fixture_climb("tie-b", setter="star", age=1),
            fixture_climb("tie-a", setter="star", age=1),
        ])
        snapshot["setters"] = [{"board_type": "kilter", "setter_username": "star", "setter_score": 100}]
        self.assertEqual([climb["uuid"] for climb in rank(snapshot, "fresh")], ["tie-a", "tie-b", "old-star", "new-other"])
        decayed = rank(snapshot, "fresh", {"fresh_half_life": 30})
        self.assertLess([climb["uuid"] for climb in decayed].index("new-other"), [climb["uuid"] for climb in decayed].index("old-star"))

    def test_fresh_requires_production_date_prefix_and_rejects_invalid_iso(self):
        snapshot = fixture_snapshot([
            {**fixture_climb("compact"), "published_at": "20261201"},
            {**fixture_climb("whitespace"), "published_at": " 2026-12-01"},
            fixture_climb("valid"),
        ])
        self.assertEqual([climb["uuid"] for climb in eligible(snapshot, "fresh")], ["valid"])
        snapshot["catalog"][0]["published_at"] = "2026-99-99"
        with self.assertRaisesRegex(ValueError, "ISO-prefixed publication"):
            eligible(snapshot, "fresh")

    def test_unknown_quality_is_separate_from_zero_coalesced_ranking_input(self):
        snapshot = fixture_snapshot([fixture_climb("unrated")], [])
        measured = playlists.metrics(eligible(snapshot, "fresh"))
        self.assertEqual(measured["mean_quality"], 0)
        self.assertEqual(measured["known_quality_count"], 0)
        self.assertIsNone(measured["mean_known_quality"])

    def test_fullness_and_ablation_preserve_deterministic_ties(self):
        snapshot = fixture_snapshot([
            fixture_climb("a-short", sizes=[7, 10]), fixture_climb("b-narrow", sizes=[9, 10]), fixture_climb("c-full"),
        ])
        self.assertEqual([climb["uuid"] for climb in rank(snapshot)], ["c-full", "b-narrow", "a-short"])
        self.assertEqual([climb["uuid"] for climb in rank(snapshot, options={"no_fullness": True})], ["a-short", "b-narrow", "c-full"])

    def test_unique_senders_prevents_one_person_lighting_spam_dominating(self):
        snapshot = fixture_snapshot([fixture_climb("repeat"), fixture_climb("crew")])
        snapshot["lights"] = [
            {"board_type": "kilter", "climb_uuid": "repeat", "send_count_30d": 1000, "sender_count_30d": 1},
            {"board_type": "kilter", "climb_uuid": "crew", "send_count_30d": 20, "sender_count_30d": 20},
        ]
        self.assertEqual(rank(snapshot)[0]["uuid"], "repeat")
        self.assertEqual(rank(snapshot, options={"unique_senders": True})[0]["uuid"], "crew")

    def test_shrinkage_can_change_gem_order_without_changing_candidates(self):
        snapshot = fixture_snapshot([fixture_climb("tiny"), fixture_climb("supported")], [
            fixture_stats("tiny", quality=5, ascents=5), fixture_stats("supported", quality=4.8, ascents=50),
        ])
        self.assertEqual(rank(snapshot, "hidden-gems")[0]["uuid"], "tiny")
        shrunk = rank(snapshot, "hidden-gems", {"shrink_quality": True})
        self.assertEqual(shrunk[0]["uuid"], "supported")
        self.assertEqual(len(shrunk), 2)

    def test_setter_caps_with_adequate_supply_do_not_relax(self):
        climbs = [fixture_climb(f"{setter:02}-{index:02}", setter=str(setter)) for setter in range(12) for index in range(10)]
        selected, notes = playlists.select(rank(fixture_snapshot(climbs)), {"setter_caps": True})
        self.assertEqual(len(selected), 50)
        self.assertEqual(playlists.metrics(selected[:12])["max_setter_share_pct"], 16.6667)
        self.assertLessEqual(playlists.metrics(selected)["max_setter_share_pct"], 10)
        self.assertEqual(notes["setter_cap_relaxations"], [])

    def test_insufficient_setter_supply_relaxes_only_with_explicit_evidence(self):
        climbs = [fixture_climb(str(index), setter="only") for index in range(30)]
        selected, notes = playlists.select(rank(fixture_snapshot(climbs)), {"setter_caps": True})
        self.assertEqual(len(selected), 30)
        self.assertEqual(len(notes["setter_cap_relaxations"]), 2)
        self.assertEqual(notes["setter_cap_relaxations"][0]["available_with_cap"], 2)
        self.assertEqual(notes["setter_cap_relaxations"][0]["relaxed_slots"], 10)

    def test_fingerprint_dedup_does_not_merge_unknowns_or_relax(self):
        climbs = [
            {**fixture_climb("a"), "hold_fingerprint": "same"},
            {**fixture_climb("b"), "hold_fingerprint": "same"},
            {**fixture_climb("c"), "hold_fingerprint": None},
            {**fixture_climb("d"), "hold_fingerprint": None},
        ]
        selected, notes = playlists.select(rank(fixture_snapshot(climbs)), {"hold_dedup": True, "setter_caps": True})
        self.assertEqual([climb["uuid"] for climb in selected], ["a", "c", "d"])
        self.assertEqual(notes["fingerprint_drops"], 1)

    def test_empty_report_and_grade_rounding_and_no_identifiers_in_output(self):
        empty = playlists.run(fixture_snapshot([]))
        self.assertTrue(all(result["top50"]["count"] == 0 for result in empty["results"]))
        self.assertTrue(all(result["production_refresh_would_retain_previous"] for result in empty["results"]))
        snapshot = fixture_snapshot([fixture_climb("private-test-identifier")], [fixture_stats("private-test-identifier", grade=20.5)])
        report = playlists.run(snapshot)
        self.assertEqual(report["results"][0]["top50"]["grade_p10"], 21)
        self.assertNotIn("private-test-identifier", str(report))
        self.assertEqual(report["results"][0]["overlap_baseline_top50"]["jaccard"], 1)
        self.assertTrue(report["results"][0]["set_filter_applied"])
        del snapshot["cohorts"][0]["set_ids"]
        self.assertFalse(playlists.run(snapshot)["results"][0]["set_filter_applied"])

    def test_duplicate_snapshot_rows_fail_instead_of_silently_biasing_rank(self):
        snapshot = fixture_snapshot([fixture_climb("a")])
        snapshot["stats"].append(deepcopy(snapshot["stats"][0]))
        with self.assertRaisesRegex(ValueError, "Duplicate snapshot key"):
            playlists.run(snapshot)

    def test_optional_private_baseline_matches_recomputed_order_and_count(self):
        snapshot = fixture_snapshot([fixture_climb("b"), fixture_climb("a")])
        private_baseline = []
        report = playlists.run(snapshot, private_baseline)
        self.assertEqual(private_baseline[0], {
            "cohort": "kilter:1:10:40", "variant": "crowd-favorites", "ids": ["a", "b"], "candidateCount": 2,
        })
        self.assertNotIn("'ids':", str(report))


if __name__ == "__main__":
    unittest.main()
