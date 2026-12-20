from copy import deepcopy
import unittest

from playlists import candidates, prepare
from sessions import compose, grade_lookup, list_summary, run, session_pool
from test_playlists import fixture_climb, fixture_snapshot, fixture_stats


GRADES = [{"difficulty_id": grade + 10, "v_number": grade} for grade in range(13)]


def balanced_snapshot():
    climbs = []
    stats = []
    for role, grade, count in (("warmup", 2, 3), ("volume", 4, 6), ("project", 6, 3)):
        for index in range(count):
            uuid = f"private-{role}-{index}"
            climbs.append(fixture_climb(uuid, setter=uuid))
            stats.append(fixture_stats(uuid, grade=grade + 10))
    return fixture_snapshot(climbs, stats)


class SessionCompositionTests(unittest.TestCase):
    def test_empty_grade_mapping_fails_instead_of_reporting_no_feasible_sessions(self):
        with self.assertRaisesRegex(ValueError, "no finite numeric V mapping"):
            grade_lookup([])
        with self.assertRaisesRegex(ValueError, "no finite numeric V mapping"):
            grade_lookup([{"difficulty_id": 10, "v_number": None}])

    def test_full_session_has_exact_roles_and_constraints(self):
        snapshot = balanced_snapshot()
        pool, counts = session_pool(prepare(snapshot), snapshot["cohorts"][0], grade_lookup(GRADES))
        selected, roles, _ = compose(pool, 4)
        self.assertEqual(len(selected), 12)
        self.assertEqual(counts["known_grade_eligible_count"], 12)
        self.assertEqual({role: details["selected_count"] for role, details in roles.items()}, {"warmup": 3, "volume": 6, "project": 3})
        summary = list_summary(selected, grade_lookup(GRADES), 4)
        self.assertLessEqual(summary["largest_setter_count"], 2)
        self.assertEqual(summary["within_scenario_bands_fraction"], 1)
        self.assertEqual(summary["duplicate_known_fingerprint_count"], 0)
        self.assertEqual([climb["v_grade"] for climb in selected], [2] * 3 + [4] * 6 + [6] * 3)

    def test_short_role_never_backfills_from_other_grade(self):
        snapshot = balanced_snapshot()
        snapshot["stats"][0]["display_difficulty"] = 16  # Move one warm-up to project.
        pool, _ = session_pool(prepare(snapshot), snapshot["cohorts"][0], grade_lookup(GRADES))
        selected, roles, _ = compose(pool, 4)
        self.assertEqual(len(selected), 11)
        self.assertEqual(roles["warmup"]["shortage"], 1)
        self.assertEqual(roles["project"]["selected_count"], 3)

    def test_strict_setter_cap_and_unknown_identity(self):
        snapshot = balanced_snapshot()
        for climb in snapshot["catalog"]:
            climb["setter_username"] = "only-setter"
        prepared = prepare(snapshot)
        pool, _ = session_pool(prepared, snapshot["cohorts"][0], grade_lookup(GRADES))
        selected, _, _ = compose(pool, 4)
        self.assertEqual(len(selected), 2)
        for climb in snapshot["catalog"]:
            climb["setter_username"] = None
        pool, _ = session_pool(prepare(snapshot), snapshot["cohorts"][0], grade_lookup(GRADES))
        selected, _, _ = compose(pool, 4)
        self.assertEqual(len(selected), 12)

    def test_known_fingerprint_dedup_spans_roles_unknowns_stay_distinct(self):
        snapshot = balanced_snapshot()
        for climb in snapshot["catalog"]:
            climb["hold_fingerprint"] = "same"
        pool, _ = session_pool(prepare(snapshot), snapshot["cohorts"][0], grade_lookup(GRADES))
        selected, _, _ = compose(pool, 4)
        self.assertEqual(len(selected), 1)
        for climb in snapshot["catalog"]:
            climb["hold_fingerprint"] = None
        pool, _ = session_pool(prepare(snapshot), snapshot["cohorts"][0], grade_lookup(GRADES))
        selected, _, _ = compose(pool, 4)
        self.assertEqual(len(selected), 12)

    def test_session_common_gate_contract_includes_five_ascent_four_star_old_climb(self):
        snapshot = fixture_snapshot([fixture_climb("old", age=500)], [fixture_stats("old", quality=4, ascents=5, grade=14)])
        original = deepcopy(snapshot)
        prepared = prepare(snapshot)
        self.assertEqual(len(candidates(prepared, snapshot["cohorts"][0], "session")), 1)
        self.assertEqual(candidates(prepared, snapshot["cohorts"][0], "crowd-favorites"), [])
        pool, _ = session_pool(prepared, snapshot["cohorts"][0], grade_lookup(GRADES))
        self.assertEqual(pool[0]["ascents"], 5)
        self.assertEqual(pool[0]["quality"], 4)
        self.assertEqual(snapshot, original)

    def test_physical_gates_and_own_quality_thresholds(self):
        climbs = [
            fixture_climb("good"), fixture_climb("low-quality"), fixture_climb("few-ascents"),
            fixture_climb("wrong-sets", sets=[99]), fixture_climb("wrong-size", sizes=[7]),
            {**fixture_climb("wrong-layout"), "layout_id": 8},
            {**fixture_climb("hidden"), "is_hidden": True},
            fixture_climb("wrong-stats-angle"),
        ]
        snapshot = fixture_snapshot(climbs)
        snapshot["stats"][1]["quality_average"] = 3.99
        snapshot["stats"][2]["ascensionist_count"] = 4
        snapshot["stats"][-1]["angle"] = 45
        pool, _ = session_pool(prepare(snapshot), snapshot["cohorts"][0], grade_lookup(GRADES))
        self.assertEqual([climb["uuid"] for climb in pool], ["good"])

    def test_moonboard_size_bypass_and_bound_angle_remain_physical_constraints(self):
        snapshot = fixture_snapshot([fixture_climb("match"), {**fixture_climb("wrong-angle"), "angle": 25}])
        snapshot["cohorts"][0].update(board_type="moonboard", set_angle_only=True)
        for climb in snapshot["catalog"]:
            climb.update(board_type="moonboard", compatible_size_ids=None)
        for stats in snapshot["stats"]:
            stats["board_type"] = "moonboard"
        pool, _ = session_pool(prepare(snapshot), snapshot["cohorts"][0], grade_lookup(GRADES))
        self.assertEqual([climb["uuid"] for climb in pool], ["match"])
        self.assertEqual(pool[0]["v_grade"], 10)  # Raw mapping, no MoonBoard shift.

    def test_unknown_grade_excluded_from_composition_but_baseline_denominator_retained(self):
        snapshot = fixture_snapshot([fixture_climb("known"), fixture_climb("unknown")], [
            fixture_stats("known", grade=14), fixture_stats("unknown", grade=None),
        ])
        report = run(snapshot, GRADES)
        scenario = next(result for result in report["results"] if result["ability_v"] == 4)
        self.assertEqual(scenario["pool"]["unknown_or_unmapped_grade_count"], 1)
        self.assertEqual(scenario["baseline_crowd_top12"]["within_scenario_bands_fraction"], 0.5)
        self.assertEqual(scenario["baseline_crowd_top12"]["unknown_or_unmapped_grade_count"], 1)

    def test_summary_rates_and_aggregate_only_output(self):
        report = run(balanced_snapshot(), GRADES)
        self.assertEqual(report["summary"]["scenarios"], 4)
        self.assertEqual(report["summary"]["by_ability"]["V4"]["full_session_rate"], 1)
        self.assertNotIn("private-warmup", str(report))
        empty = run(fixture_snapshot([]), GRADES)
        self.assertEqual(empty["summary"]["full_session_rate"], 0)
        self.assertIsNone(empty["results"][0]["baseline_crowd_top12"]["within_scenario_bands_fraction"])


if __name__ == "__main__":
    unittest.main()
