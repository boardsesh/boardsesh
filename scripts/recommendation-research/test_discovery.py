import copy
import random
import unittest

from discovery import evaluate_discovery, first_observed_logs, rank_discovery, seed_scores
from evaluate import cooccurrence_scores
from test_evaluate import dataset, tick


class FirstLogTests(unittest.TestCase):
    def test_previous_attempt_at_another_angle_excludes_target(self):
        sample = dataset()
        sample["ticks"].append(tick("chosen", "2026-10-25", angle=25, status="attempt"))
        result = evaluate_discovery(sample)["windows"][0]
        self.assertEqual(result["first_log_targets"], 0)

    def test_later_edit_does_not_erase_previously_logged_candidate(self):
        sample = dataset()
        sample["ticks"].append(tick("chosen", "2026-10-25", status="attempt", updated_at="2026-11-05"))
        result = evaluate_discovery(sample)["windows"][0]
        self.assertEqual(result["first_log_targets"], 0)

    def test_first_attempt_then_send_and_angle_switch_only_count_once(self):
        sample = dataset()
        sample["ticks"][1]["status"] = "attempt"
        sample["ticks"] += [tick("chosen", "2026-11-03"), tick("chosen", "2026-11-04", angle=25)]
        result = evaluate_discovery(sample)["windows"][0]
        self.assertEqual(result["first_log_targets"], 1)
        self.assertEqual(result["evaluated_contexts"], 1)
        self.assertEqual(result["native_first_log_targets"], 1)

    def test_first_backdated_import_prevents_later_row_becoming_first_outcome(self):
        sample = dataset()
        sample["ticks"] += [tick("chosen", "2026-10-20", created_at="2026-11-01", updated_at="2026-11-01", origin="json_import")]
        result = evaluate_discovery(sample)["windows"][0]
        self.assertEqual(result["first_log_targets"], 0)
        self.assertEqual(result["first_ingestion_identities_excluded_by_temporal_gates"], 1)

    def test_simultaneous_multiangle_first_import_is_reported_as_ambiguous(self):
        sample = dataset()
        sample["ticks"].append({**sample["ticks"][1], "angle": 25})
        result = evaluate_discovery(sample)["windows"][0]
        self.assertEqual(result["ambiguous_first_angle_identities_excluded"], 1)
        self.assertEqual(result["first_log_targets"], 0)

    def test_earlier_unique_first_record_clears_later_ambiguity(self):
        logs = [tick("chosen", "2026-11-03"), tick("chosen", "2026-11-03", angle=25), tick("chosen", "2026-11-02")]
        _, ambiguous, _ = first_observed_logs(logs)
        self.assertEqual(ambiguous, set())

    def test_mixed_origin_first_tie_stays_all_target_but_never_native(self):
        sample = dataset()
        sample["ticks"].append({**sample["ticks"][1], "origin": "json_import"})
        result = evaluate_discovery(sample)
        window = result["windows"][0]
        self.assertEqual(window["first_log_targets"], 1)
        self.assertEqual(window["native_first_log_targets"], 0)
        self.assertEqual(window["mixed_origin_first_log_targets_excluded_from_native"], 1)
        self.assertEqual(result["mixed_origin_first_ingestion_identity_count"], 1)
        reversed_sample = {**sample, "ticks": list(reversed(sample["ticks"]))}
        self.assertEqual(window["models"], evaluate_discovery(reversed_sample)["windows"][0]["models"])

    def test_all_native_first_ties_still_count_native(self):
        sample = dataset()
        sample["ticks"].append(copy.deepcopy(sample["ticks"][1]))
        window = evaluate_discovery(sample)["windows"][0]
        self.assertEqual(window["native_first_log_targets"], 1)
        self.assertEqual(window["mixed_origin_first_log_targets_excluded_from_native"], 0)

    def test_other_angle_attempt_removes_candidate_from_a_nonempty_context(self):
        sample = dataset()
        sample["ticks"].append(tick("popular", "2026-10-25", angle=25, status="attempt"))
        window = evaluate_discovery(sample)["windows"][0]
        for summary in window["models"].values():
            self.assertEqual(summary["metrics"]["eligible_candidates"], 1)
            self.assertEqual(summary["metrics"]["ndcg@20"], 1)

    def test_observed_angle_limit_is_explicit(self):
        sample = dataset()
        sample["extraction"] = {"angles": [25, 40], "tickEnd": "2026-11-15"}
        result = evaluate_discovery(sample)
        self.assertFalse(result["angle_scope"]["all_possible_angles_proven"])
        self.assertEqual(result["angle_scope"]["angles_present_in_extract"], [25, 40])

    def test_missing_history_target_stays_in_denominator(self):
        sample = dataset()
        sample["ticks"].append(tick("missing_history", "2026-11-03"))
        result = evaluate_discovery(sample)["windows"][0]
        self.assertEqual(result["target_coverage"], 0.5)
        self.assertEqual(result["models"]["popularity"]["metrics"]["recall@20"], 0.5)

    def test_future_history_cannot_change_metrics(self):
        sample = dataset()
        altered = copy.deepcopy(sample)
        altered["history"].append({**sample["history"][1], "ascensionist_count": 999999, "created_at": "2026-11-03"})
        self.assertEqual(evaluate_discovery(sample)["windows"][0]["models"], evaluate_discovery(altered)["windows"][0]["models"])

    def test_duplicate_logs_cannot_inflate_metrics(self):
        sample = dataset()
        duplicated = copy.deepcopy(sample)
        duplicated["ticks"] += copy.deepcopy(sample["ticks"])
        self.assertEqual(evaluate_discovery(sample)["windows"][0]["models"], evaluate_discovery(duplicated)["windows"][0]["models"])


class SparseRankingTests(unittest.TestCase):
    def test_sparse_ranking_matches_full_ranking_for_randomized_small_graphs(self):
        generator = random.Random(20261212)
        universe = {f"climb-{index}" for index in range(24)}
        for _ in range(50):
            interactions = {
                f"user-{index}": set(generator.sample(sorted(universe), generator.randrange(1, 16)))
                for index in range(8)
            }
            users = {
                climb: {user for user, climbs in interactions.items() if climb in climbs}
                for climb in universe
            }
            candidates = set(generator.sample(sorted(universe), generator.randrange(1, 25)))
            seen = interactions["user-0"] | {generator.choice(sorted(universe))}
            seeds = sorted(interactions["user-0"])[:5]
            popularity = {climb: generator.randrange(1, 100) for climb in candidates}
            order = sorted(candidates, key=lambda climb: (-popularity[climb], climb))
            sparse = lambda seed: seed_scores(seed, users, interactions, candidates)
            limit = generator.randrange(1, 11)
            rankings, _ = rank_discovery(order, popularity, seen, seeds, sparse, limit)
            reference = cooccurrence_scores(seeds, users, interactions, candidates - seen)
            expected = sorted(candidates - seen, key=lambda climb: (-reference.get(climb, 0), -popularity[climb], climb))[:limit]
            self.assertEqual(rankings["item_item"], expected)

    def test_optimized_scores_match_naive_original_for_eligible_candidates(self):
        users = {"seed": {"a", "b"}, "other": {"a", "c"}, "candidate": {"b", "c"}, "seen": {"a", "b"}}
        interactions = {"a": {"seed", "other", "seen"}, "b": {"seed", "candidate", "seen"}, "c": {"other", "candidate"}}
        candidates = {"candidate", "seen", "cold"}
        popularity = {"candidate": 2, "seen": 100, "cold": 4}
        seen = {"seed", "other", "seen"}
        scores = lambda seed: seed_scores(seed, users, interactions, candidates)
        ranking, nonzero = rank_discovery(["seen", "cold", "candidate"], popularity, seen, ["seed", "other"], scores)
        naive = cooccurrence_scores(["seed", "other"], users, interactions, candidates - seen)
        expected = sorted(candidates - seen, key=lambda climb: (-naive.get(climb, 0), -popularity[climb], climb))
        self.assertEqual(ranking["item_item"], expected)
        self.assertEqual(ranking["popularity"], ["cold", "candidate"])
        self.assertEqual(nonzero, 1)

    def test_own_prior_attempts_cannot_contribute_to_unlogged_candidates(self):
        users = {"seed": {"me"}, "project": {"me"}}
        interactions = {"me": {"seed", "project"}}
        scores = lambda seed: seed_scores(seed, users, interactions, {"project", "new"})
        rankings, nonzero = rank_discovery(["project", "new"], {"project": 5, "new": 3}, {"seed", "project"}, ["seed"], scores)
        self.assertEqual(rankings["item_item"], ["new"])
        self.assertEqual(nonzero, 0)

    def test_empty_seed_falls_back_to_popularity(self):
        rankings, nonzero = rank_discovery(["a", "b", "c"], {"a": 3, "b": 2, "c": 1}, {"b"}, [], lambda _: {})
        self.assertEqual(rankings["popularity"], rankings["item_item"])
        self.assertEqual(nonzero, 0)

    def test_sparse_positive_scores_precede_zero_score_popularity_tail(self):
        rankings, _ = rank_discovery(["a", "b", "c", "d"], {"a": 4, "b": 3, "c": 2, "d": 1}, set(), ["seed"], lambda _: {"d": 0.01}, limit=3)
        self.assertEqual(rankings["item_item"], ["d", "a", "b"])


if __name__ == "__main__":
    unittest.main()
