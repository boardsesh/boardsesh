import copy
import unittest

from ability import PREPLANNED_MODELS, centers, difficulty_to_v, evaluate_ability, grade_mapping, outcome_metrics
from test_evaluate import dataset, tick


GRADES = [{"difficulty_id": difficulty, "v_grade": f"V{v}"} for difficulty, v in ((10, 0), (11, 0), (12, 0), (13, 1), (16, 3), (18, 4), (20, 5), (22, 6), (23, 7), (24, 8), (26, 9))]


class AbilityTests(unittest.TestCase):
    def test_shared_mapping_rounding_is_not_linear_or_bankers_rounding(self):
        mapping = grade_mapping(GRADES)
        self.assertEqual(difficulty_to_v(12.5, mapping), 1)
        self.assertEqual(difficulty_to_v(16, mapping), 3)
        self.assertEqual(difficulty_to_v(20, mapping), 5)
        self.assertIsNone(difficulty_to_v(99, mapping))

    def test_moonboard_offset_is_two_v_not_two_difficulty_ids(self):
        sample = dataset()
        sample["ticks"][0].update({"board_type": "moonboard", "difficulty": 16})
        result = evaluate_ability(sample, GRADES)["windows"][0]["outcomes"]["all"]
        baseline = result["models"]["lifetime_global_max_moonboard_plus2"]["metrics"]
        self.assertEqual(baseline["center_v"], 5)
        self.assertEqual(result["crossboard_fallback_contexts"], 1)

    def test_recent_shrinkage_and_returning_fallback(self):
        predicted = centers(9, [3, 5], [9])
        self.assertAlmostEqual(predicted["recent_board_p90_shrunk"], 9 / 11 + 4.8 * 10 / 11)
        returning = centers(9, [3, 5], [])
        self.assertEqual(returning["recent_board_p90"], 4.8)
        self.assertEqual(returning["recent_board_p90_shrunk"], 4.8)

    def test_max_ablations_separate_board_and_recent_history(self):
        predicted = centers(12, [3, 5], [3], lifetime_max=8, recent_max=4)
        self.assertEqual(predicted["lifetime_board_max"], 8)
        self.assertEqual(predicted["recent_board_max"], 4)
        self.assertEqual(predicted["lifetime_global_max_moonboard_plus2"], 12)
        returning = centers(12, [3, 5], [], lifetime_max=8)
        self.assertEqual(returning["recent_board_max"], 8)

    def test_original_models_unchanged_by_max_ablation_inputs(self):
        before = centers(12, [3, 5], [3])
        after = centers(12, [3, 5], [3], lifetime_max=8, recent_max=4)
        self.assertEqual({model: before[model] for model in PREPLANNED_MODELS}, {model: after[model] for model in PREPLANNED_MODELS})

    def test_new_maximum_models_never_claim_untouched_holdout(self):
        result = evaluate_ability(dataset(), GRADES)
        window = result["windows"][0]
        self.assertEqual(window["evaluation_roles_by_model"]["lifetime_board_max"], "posthoc_exploratory")
        self.assertEqual(window["evaluation_roles_by_model"]["recent_board_max"], "posthoc_exploratory")
        self.assertEqual(window["evaluation_roles_by_model"]["recent_board_p75"], "final_holdout")

    def test_repeated_sends_do_not_inflate_fit_or_target_weight(self):
        sample = dataset()
        repeated = copy.deepcopy(sample)
        repeated["ticks"] += [copy.deepcopy(sample["ticks"][0])] * 8
        repeated["ticks"] += [copy.deepcopy(sample["ticks"][1])] * 8
        before = evaluate_ability(sample, GRADES)["windows"][0]
        after = evaluate_ability(repeated, GRADES)["windows"][0]
        self.assertEqual(before["outcomes"], after["outcomes"])
        self.assertEqual(after["training_distinct_graded_items"], 1)
        self.assertEqual(after["target_distinct_graded_items"], 1)

    def test_future_personal_grade_only_labels_outcome(self):
        sample = dataset()
        sample["ticks"][1]["difficulty"] = 26
        result = evaluate_ability(sample, GRADES)["windows"][0]["outcomes"]["all"]
        baseline = result["models"]["lifetime_global_max_moonboard_plus2"]["metrics"]
        self.assertEqual(baseline["center_v"], 5)
        self.assertEqual(baseline["absolute_center_error"], 4)
        self.assertEqual(baseline["above_band"], 1)

    def test_ungraded_target_uses_past_snapshot_not_future_snapshot(self):
        sample = dataset()
        sample["ticks"][1]["difficulty"] = None
        sample["history"].append({**sample["history"][1], "display_difficulty": 26, "created_at": "2026-11-03"})
        result = evaluate_ability(sample, GRADES)["windows"][0]["outcomes"]["all"]
        baseline = result["models"]["lifetime_global_max_moonboard_plus2"]["metrics"]
        self.assertEqual(baseline["absolute_center_error"], 0)
        self.assertEqual(result["evaluated_target_grade_sources"]["historical_stats"], 1)

    def test_missing_target_grade_is_reported(self):
        sample = dataset()
        sample["ticks"][1].update({"climb_uuid": "no-grade", "difficulty": None})
        result = evaluate_ability(sample, GRADES)["windows"][0]
        self.assertEqual(result["target_distinct_items_missing_grade"], 1)
        self.assertEqual(result["outcomes"]["all"]["evaluated_distinct_targets"], 0)

    def test_unmappable_raw_maximum_is_disclosed_without_changing_original_model(self):
        sample = dataset()
        sample["ticks"].append(tick("bad-grade", "2026-10-28", difficulty=99))
        result = evaluate_ability(sample, GRADES)["windows"][0]
        self.assertFalse(result["baseline_parity"]["max_before_mapping_matches_on_observed_board_maxima"])
        self.assertEqual(result["baseline_parity"]["unmappable_user_board_maxima"], 1)
        self.assertEqual(result["outcomes"]["all"]["models"]["lifetime_global_max_moonboard_plus2"]["metrics"]["center_v"], 5)

    def test_native_outcomes_have_separate_support(self):
        sample = dataset()
        sample["ticks"] += [tick("another", "2026-11-03", origin="aurora_pull")]
        result = evaluate_ability(sample, GRADES)["windows"][0]["outcomes"]
        self.assertEqual(result["all"]["evaluated_distinct_targets"], 2)
        self.assertEqual(result["native"]["evaluated_distinct_targets"], 1)

    def test_ungraded_past_success_is_not_a_new_item(self):
        sample = dataset()
        sample["history"] = [row for row in sample["history"] if row["climb_uuid"] != "chosen"]
        sample["ticks"].append(tick("chosen", "2026-10-28", difficulty=None))
        result = evaluate_ability(sample, GRADES)["windows"][0]["outcomes"]["all"]
        self.assertEqual(result["evaluated_distinct_targets"], 1)
        self.assertEqual(result["evaluated_new_distinct_targets"], 0)

    def test_band_boundaries_partition_all_outcomes(self):
        metrics = outcome_metrics(5, [1, 2, 5, 6, 7])
        self.assertEqual(metrics["band_coverage"], 0.6)
        self.assertAlmostEqual(metrics["band_coverage"] + metrics["below_band"] + metrics["above_band"], 1)

    def test_late_import_and_updated_history_cannot_fit(self):
        sample = dataset()
        sample["ticks"][0]["created_at"] = "2026-11-02"
        sample["ticks"][0]["updated_at"] = "2026-11-02"
        result = evaluate_ability(sample, GRADES)["windows"][0]
        self.assertEqual(result["training_distinct_graded_items"], 0)
        self.assertEqual(result["outcomes"]["all"]["users_excluded_no_graded_training"], 1)

    def test_truncated_extraction_rejected(self):
        sample = dataset()
        sample["extraction"] = {"tickEnd": "2026-11-10"}
        with self.assertRaises(ValueError):
            evaluate_ability(sample, GRADES)


if __name__ == "__main__":
    unittest.main()
