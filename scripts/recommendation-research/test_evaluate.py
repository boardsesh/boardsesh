import copy
from datetime import timedelta
import math
import unittest

from evaluate import (
    cooccurrence_scores,
    eligible_target_tick,
    eligible_training_tick,
    evaluate,
    latest_history,
    mean_metrics,
    paired_bootstrap,
    ranking_metrics,
    setter_capped,
    timestamp,
)


CUTOFF = timestamp("2026-11-01T00:00:00Z")


def tick(climb, day, **overrides):
    result = {
        "user_key": "user-a",
        "board_type": "kilter",
        "climb_uuid": climb,
        "angle": 40,
        "status": "send",
        "difficulty": 20,
        "quality": 4,
        "climbed_at": day,
        "created_at": day,
        "updated_at": day,
        "origin": "native",
    }
    result.update(overrides)
    return result


def dataset():
    return {
        "catalog": [
            {"uuid": climb, "board_type": "kilter", "layout_id": 8, "setter_username": "setter", "published_at": "2026-01-01", "hold_fingerprint": climb}
            for climb in ("seen", "chosen", "popular", "missing_history")
        ],
        "history": [
            {"climb_uuid": climb, "board_type": "kilter", "angle": 40, "display_difficulty": 20, "quality_average": 4, "ascensionist_count": ascents, "created_at": "2026-10-30"}
            for climb, ascents in (("seen", 200), ("chosen", 10), ("popular", 100))
        ],
        "ticks": [tick("seen", "2026-10-29"), tick("chosen", "2026-11-02")],
        "cutoffs": ["2026-11-01"],
        "snapshotAt": "2026-11-20",
    }


class TemporalTests(unittest.TestCase):
    def test_late_import_and_post_cutoff_edit_are_not_training(self):
        valid = tick("one", "2026-10-20")
        self.assertTrue(eligible_training_tick(valid, CUTOFF))
        self.assertFalse(eligible_training_tick({**valid, "created_at": "2026-11-02"}, CUTOFF))
        self.assertFalse(eligible_training_tick({**valid, "updated_at": "2026-11-02"}, CUTOFF))
        self.assertFalse(eligible_training_tick({**valid, "updated_at": None}, CUTOFF))

    def test_target_requires_ingestion_and_climbing_in_window(self):
        end = CUTOFF + timedelta(days=14)
        self.assertTrue(eligible_target_tick(tick("one", "2026-11-02"), CUTOFF, end))
        self.assertFalse(eligible_target_tick(tick("one", "2026-10-29", created_at="2026-11-02", updated_at="2026-11-02"), CUTOFF, end))
        self.assertFalse(eligible_target_tick(tick("one", "2026-11-02", created_at="2026-11-17", updated_at="2026-11-17"), CUTOFF, end))
        self.assertFalse(eligible_target_tick(tick("one", "2026-11-15"), CUTOFF, end))

    def test_future_snapshot_never_changes_ranking(self):
        original = dataset()
        altered = copy.deepcopy(original)
        altered["history"].append({**altered["history"][1], "ascensionist_count": 10000000, "quality_average": 5, "created_at": "2026-11-03"})
        before = evaluate(original)["windows"][0]
        after = evaluate(altered)["windows"][0]
        self.assertEqual(before, after)
        self.assertEqual(latest_history(altered["history"], CUTOFF)[("kilter", "chosen", 40)]["ascensionist_count"], 10)

    def test_history_age_is_rechecked_for_every_cutoff(self):
        sample = dataset()
        row = {**sample["history"][0], "created_at": "2026-10-10"}
        self.assertEqual(len(latest_history([row, copy.deepcopy(row)], CUTOFF)), 1)
        self.assertEqual(len(latest_history([row], CUTOFF + timedelta(days=14))), 0)

    def test_repeated_ticks_do_not_inflate_targets_or_cf(self):
        original = dataset()
        repeated = copy.deepcopy(original)
        repeated["ticks"] += [copy.deepcopy(original["ticks"][0]), copy.deepcopy(original["ticks"][1])]
        before = evaluate(original)["windows"][0]
        after = evaluate(repeated)["windows"][0]
        self.assertEqual(before["models"], after["models"])
        self.assertEqual(after["evaluated_distinct_targets"], 1)

    def test_prior_success_excluded_but_prior_attempt_remains_positive(self):
        sample = dataset()
        sample["ticks"] += [tick("seen", "2026-11-03"), tick("chosen", "2026-10-28", status="attempt")]
        result = evaluate(sample)["windows"][0]
        self.assertEqual(result["excluded_previously_sent_distinct_targets"], 1)
        self.assertEqual(result["evaluated_distinct_targets"], 1)

    def test_missing_history_target_stays_in_denominator(self):
        sample = dataset()
        sample["ticks"].append(tick("missing_history", "2026-11-02", status="attempt"))
        result = evaluate(sample)["windows"][0]
        self.assertEqual(result["evaluated_target_coverage"], 0.5)
        self.assertEqual(result["models"]["popularity"]["metrics"]["recall@20"], 0.5)
        self.assertEqual(result["models"]["popularity"]["metrics"]["successful_recall@20"], 1)

    def test_future_publication_excluded(self):
        sample = dataset()
        sample["catalog"][1]["published_at"] = "2026-11-02"
        result = evaluate(sample)["windows"][0]
        self.assertEqual(result["evaluated_eligible_targets"], 0)
        self.assertEqual(result["models"]["popularity"]["metrics"]["recall@20"], 0)

    def test_missing_publication_admitted_by_past_snapshot(self):
        sample = dataset()
        sample["catalog"][1]["published_at"] = None
        result = evaluate(sample)["windows"][0]
        self.assertEqual(result["evaluated_eligible_targets"], 1)
        self.assertEqual(result["history_keys_admitted_without_valid_publication_timestamp"], 1)

    def test_fixed_set_angle_filters_different_angle_stats(self):
        sample = dataset()
        sample["cohorts"] = [{"board_type": "kilter", "layout_id": 8, "set_angle_only": True}]
        sample["catalog"][1]["angle"] = 25
        result = evaluate(sample)["windows"][0]
        self.assertEqual(result["evaluated_eligible_targets"], 0)
        self.assertEqual(result["history_keys_excluded_by_set_angle_only"], 1)

    def test_incomplete_target_window_rejected(self):
        sample = dataset()
        sample["snapshotAt"] = "2026-11-10"
        with self.assertRaises(ValueError):
            evaluate(sample)

    def test_truncated_extraction_rejected_even_with_recent_snapshot(self):
        sample = dataset()
        sample["extraction"] = {"tickEnd": "2026-11-10"}
        with self.assertRaises(ValueError):
            evaluate(sample)

    def test_cold_users_and_native_target_support_are_reported(self):
        sample = dataset()
        sample["ticks"] = [tick("chosen", "2026-11-02")]
        result = evaluate(sample)["windows"][0]
        self.assertEqual(result["evaluated_native_users"], 1)
        self.assertEqual(result["models"]["popularity"]["cohorts"]["cohort"]["cold"]["users"], 1)
        self.assertEqual(result["models"]["popularity"]["metrics"]["ability_available"], 0)

    def test_updated_at_exclusion_support_is_reported(self):
        sample = dataset()
        sample["ticks"][0]["updated_at"] = "2026-11-02"
        result = evaluate(sample)["windows"][0]
        self.assertEqual(result["training_rows_excluded_by_updated_at"], 1)
        self.assertEqual(result["users_entirely_excluded_from_training_by_updated_at"], 1)


class MetricTests(unittest.TestCase):
    def test_binary_recall_ndcg(self):
        result = ranking_metrics(["irrelevant", "hit", "other"], {"hit", "missing"}, 3)
        self.assertEqual(result["recall"], 0.5)
        self.assertAlmostEqual(result["ndcg"], (1 / math.log2(3)) / (1 + 1 / math.log2(3)))
        self.assertIsNone(ranking_metrics([], set(), 20))

    def test_user_macro_does_not_weight_heavy_context_users(self):
        rows = [{"user": "a", "metrics": {"recall@20": 1}}] * 20 + [{"user": "b", "metrics": {"recall@20": 0}}]
        summary, _ = mean_metrics(rows)
        self.assertEqual(summary["metrics"]["recall@20"], 0.5)

    def test_native_and_success_metric_support_is_not_full_population(self):
        rows = [
            {"user": "a", "metrics": {"recall@20": 1, "native_recall@20": 1}},
            {"user": "a", "metrics": {"recall@20": 0, "successful_recall@20": 0}},
            {"user": "b", "metrics": {"recall@20": 0}},
        ]
        summary, _ = mean_metrics(rows)
        self.assertEqual(summary["metric_support"]["recall@20"], {"users": 2, "contexts": 3})
        self.assertEqual(summary["metric_support"]["native_recall@20"], {"users": 1, "contexts": 1})
        self.assertEqual(summary["metric_support"]["successful_recall@20"], {"users": 1, "contexts": 1})

    def test_bootstrap_pairs_users_deterministically(self):
        control = {"a": {"recall": 0}, "b": {"recall": 0.2}}
        treatment = {"a": {"recall": 0.1}, "b": {"recall": 0.3}}
        first = paired_bootstrap(control, treatment, "recall", iterations=100)
        self.assertEqual(first, paired_bootstrap(control, treatment, "recall", iterations=100))
        self.assertAlmostEqual(first["delta"], 0.1)

    def test_setter_cap_and_unknown_setters(self):
        catalog = {"a": {"setter_username": "same"}, "b": {"setter_username": "Same"}, "c": {"setter_username": "same"}, "d": {"setter_username": None}, "e": {"setter_username": None}}
        self.assertEqual(setter_capped(["a", "b", "c", "d", "e"], catalog), ["a", "b", "d", "e"])

    def test_cf_shrinkage_has_no_target_tick_input(self):
        users = {"seed": {"a", "b"}, "candidate": {"b"}}
        interactions = {"a": {"seed"}, "b": {"seed", "candidate"}}
        result = cooccurrence_scores(["seed"], users, interactions, {"candidate"})
        self.assertAlmostEqual(result["candidate"], 1 / math.sqrt(2) / 6)


if __name__ == "__main__":
    unittest.main()
