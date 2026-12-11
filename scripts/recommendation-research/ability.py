#!/usr/bin/env python3
"""Fixed ability-band hypotheses; evaluates chosen successful grades, not ability."""

import argparse
from collections import defaultdict
from datetime import timedelta
import hashlib
import json
import math
from pathlib import Path
import statistics

from evaluate import (
    eligible_target_tick,
    eligible_training_tick,
    latest_history,
    mean_metrics,
    number,
    paired_bootstrap,
    timestamp,
)


PREPLANNED_MODELS = (
    "lifetime_global_max_moonboard_plus2",
    "lifetime_board_p90",
    "recent_board_p75",
    "recent_board_p90",
    "recent_board_p90_shrunk",
)
EXPLORATORY_MODELS = ("lifetime_board_max", "recent_board_max")
MODELS = PREPLANNED_MODELS + EXPLORATORY_MODELS
SPECIFICATION = {
    "lifetime_global_max_moonboard_plus2": "Maximum shared V number of all past successful graded ticks, plus 2 V for MoonBoard inputs. Target raw V band directly uses this center, including for MoonBoard; reproduces production's adjustment asymmetry.",
    "lifetime_board_p90": "90th percentile of distinct latest graded successful climb-angle observations on target board type; no target-board history falls back to global maximum.",
    "recent_board_p75": "75th percentile of distinct successful climb-angle observations whose latest graded success was within 90 days; empty recent history falls back to lifetime board p90.",
    "recent_board_p90": "90th percentile of distinct successful climb-angle observations whose latest graded success was within 90 days; empty recent history falls back to lifetime board p90.",
    "recent_board_p90_shrunk": "recent p90*n/(n+10) + lifetime board p90*10/(n+10), n=distinct recent graded climb-angle successes; empty recent history uses lifetime board p90.",
    "lifetime_board_max": "POST-HOC: maximum shared raw V over all known-as-of graded successful ticks on target board; no board history falls back to global maximum. Changes board pooling and removes the MoonBoard +2 calibration; those effects cannot be separated by this comparison.",
    "recent_board_max": "POST-HOC: maximum shared raw V over all known-as-of graded successful ticks on target board in the preceding 90 days; empty recent history falls back to lifetime board maximum.",
}
LIMITATIONS = [
    "This predicts grades a user chose and successfully logged. Absolute center error is not an estimate of latent maximum ability, climbing safety, or enjoyment.",
    "All models share a [center-3,center+1] raw V band. This asymmetry can make a maximum look well calibrated to typical choices despite worse center error; coverage and below/above rates must be read together.",
    "Personal tick difficulty is preferred; missing personal difficulty falls back only to the latest pre-cutoff stats snapshot at most 28 days old. Target grades mix future personal reports with pre-cutoff community values; source coverage is reported.",
    "Shared BOULDER_GRADES mapping is used for every board to reproduce production semantics; it differs from MoonBoard's displayed V label at difficulty 16. Only the global-max baseline adds the production MoonBoard +2 V offset.",
    "Input ticks are conservative known-as-of rows: climbed_at, created_at and updated_at precede cutoff. Post-cutoff edits and deleted rows cannot reconstruct historical beliefs.",
    "Percentiles count each user/board/climb/angle once using its latest graded successful observation. Repeats cannot increase fitting weight, but a recent repeat can move that item into the recent window. Global maximum considers every graded tick because repeated values cannot increase its weight.",
    "Future outcomes deduplicate user/board/climb/angle successes within each window and include repeats of previously sent climbs; new-to-user outcome metrics are reported separately.",
    "Native-only outcome analysis may train on known imported history. Imported outcome choices need not have involved Boardsesh. Native and all-outcome analyses have different support.",
    "Extraction covers selected board types and angles only, so lifetime means the available extract, and the global maximum can miss a harder send outside those angles or board types.",
    "Board type is broader than board layout or angle. Recent board-specific estimates can mix different physical layouts and angles; sparse and returning cohorts must be inspected.",
    "The preplanned global-max model takes the maximum of valid mapped V observations. Production instead takes each board's maximum raw difficulty before mapping. They differ if a board's raw maximum is unmappable; baseline_parity reports this edge without changing the preplanned formula after results were inspected.",
    "The original five models were specified before inspecting ability outcomes; their newest cutoff is a final holdout. lifetime_board_max and recent_board_max were added after initial ability results and are post-hoc exploratory on EVERY cutoff, including the newest. No confirmatory holdout claim applies to those two additions.",
]


def grade_mapping(payload):
    rows = payload.get("grades", []) if isinstance(payload, dict) else payload
    mapping = {}
    for row in rows:
        raw_v = row.get("v_number", row.get("v_grade"))
        if isinstance(raw_v, str) and raw_v.startswith("V"):
            raw_v = raw_v[1:]
        numeric_v = number(raw_v)
        if numeric_v is not None:
            mapping[int(row["difficulty_id"])] = numeric_v
    if not mapping:
        raise ValueError("Grade table contains no numeric V mapping")
    return mapping


def difficulty_to_v(difficulty, mapping):
    numeric = number(difficulty)
    # Math.round compatibility for the positive production difficulty scale;
    # Python round uses ties-to-even, which would disagree at e.g. 12.5.
    return mapping.get(math.floor(numeric + 0.5)) if numeric is not None else None


def observed_v(tick, history, mapping):
    if tick.get("difficulty") is not None:
        grade = difficulty_to_v(tick["difficulty"], mapping)
        return grade, "personal" if grade is not None else "missing"
    snapshot = history.get((tick["board_type"], tick["climb_uuid"], int(tick["angle"])))
    grade = difficulty_to_v(snapshot.get("display_difficulty"), mapping) if snapshot else None
    return grade, "historical_stats" if grade is not None else "missing"


def raw_effective_difficulty(tick, history):
    if tick.get("difficulty") is not None:
        return number(tick["difficulty"])
    snapshot = history.get((tick["board_type"], tick["climb_uuid"], int(tick["angle"])))
    numeric = number(snapshot.get("display_difficulty")) if snapshot else None
    return math.floor(numeric + 0.5) if numeric is not None else None


def percentile(numbers, proportion):
    if not numbers:
        return None
    ordered = sorted(numbers)
    position = (len(ordered) - 1) * proportion
    lower, upper = math.floor(position), math.ceil(position)
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower)


def centers(global_max, lifetime, recent, lifetime_max=None, recent_max=None):
    lifetime_p90 = percentile(lifetime, 0.9) if lifetime else global_max
    recent_p75 = percentile(recent, 0.75) if recent else lifetime_p90
    recent_p90 = percentile(recent, 0.9) if recent else lifetime_p90
    weight = len(recent) / (len(recent) + 10)
    board_max = lifetime_max if lifetime_max is not None else max(lifetime) if lifetime else global_max
    board_recent_max = recent_max if recent_max is not None else max(recent) if recent else board_max
    return {
        MODELS[0]: global_max,
        MODELS[1]: lifetime_p90,
        MODELS[2]: recent_p75,
        MODELS[3]: recent_p90,
        MODELS[4]: recent_p90 * weight + lifetime_p90 * (1 - weight),
        "lifetime_board_max": board_max,
        "recent_board_max": board_recent_max,
    }


def outcome_metrics(center, grades):
    if not grades:
        return None
    return {
        "band_coverage": statistics.mean(center - 3 <= grade <= center + 1 for grade in grades),
        "below_band": statistics.mean(grade < center - 3 for grade in grades),
        "above_band": statistics.mean(grade > center + 1 for grade in grades),
        "absolute_center_error": statistics.mean(abs(grade - center) for grade in grades),
        "signed_center_error": statistics.mean(center - grade for grade in grades),
    }


def interaction_key(tick):
    return (tick["user_key"], tick["board_type"], tick["climb_uuid"], int(tick["angle"]))


def observation_order(observation):
    tick, grade, _ = observation
    return (timestamp(tick["climbed_at"]), timestamp(tick["created_at"]), grade)


def latest_distinct(observations):
    distinct = {}
    for observation in observations:
        key = interaction_key(observation[0])
        if key not in distinct or observation_order(observation) > observation_order(distinct[key]):
            distinct[key] = observation
    return distinct


def evaluate_window(dataset, cutoff, mapping):
    end = cutoff + timedelta(days=14)
    history = latest_history(dataset["history"], cutoff)
    train = [tick for tick in dataset["ticks"] if tick["status"] in ("flash", "send") and eligible_training_tick(tick, cutoff)]
    targets = [tick for tick in dataset["ticks"] if tick["status"] in ("flash", "send") and eligible_target_tick(tick, cutoff, end)]
    training_observations = []
    raw_maximum_by_board = {}
    training_missing = set()
    target_observations = []
    target_missing = set()
    for tick in train:
        raw_difficulty = raw_effective_difficulty(tick, history)
        if raw_difficulty is not None:
            board_key = (tick["user_key"], tick["board_type"])
            raw_maximum_by_board[board_key] = max(raw_difficulty, raw_maximum_by_board.get(board_key, raw_difficulty))
        grade, source = observed_v(tick, history, mapping)
        if grade is None:
            training_missing.add(interaction_key(tick))
        else:
            training_observations.append((tick, grade, source))
    for tick in targets:
        grade, source = observed_v(tick, history, mapping)
        if grade is None:
            target_missing.add(interaction_key(tick))
        else:
            target_observations.append((tick, grade, source))
    training_distinct = latest_distinct(training_observations)
    seen_successful_items = {interaction_key(tick) for tick in train}
    target_distinct = latest_distinct(target_observations)
    native_distinct = latest_distinct([entry for entry in target_observations if entry[0].get("origin") == "native"])
    # A key with an ungraded repeat but another graded observation is covered.
    training_missing -= training_distinct.keys()
    target_missing -= target_distinct.keys()
    invalid_board_maxima = {
        key for key, raw_maximum in raw_maximum_by_board.items()
        if difficulty_to_v(raw_maximum, mapping) is None
    }
    global_max_by_user = {}
    maximum_by_board = {}
    recent_maximum_by_board = {}
    for tick, grade, _ in training_observations:
        adjusted = grade + (2 if tick["board_type"] == "moonboard" else 0)
        user = tick["user_key"]
        global_max_by_user[user] = max(adjusted, global_max_by_user.get(user, adjusted))
        board_key = (user, tick["board_type"])
        maximum_by_board[board_key] = max(grade, maximum_by_board.get(board_key, grade))
        if timestamp(tick["climbed_at"]) >= cutoff - timedelta(days=90):
            recent_maximum_by_board[board_key] = max(grade, recent_maximum_by_board.get(board_key, grade))
    lifetime_by_board = defaultdict(list)
    recent_by_board = defaultdict(list)
    for tick, grade, _ in training_distinct.values():
        key = (tick["user_key"], tick["board_type"])
        lifetime_by_board[key].append(grade)
        if timestamp(tick["climbed_at"]) >= cutoff - timedelta(days=90):
            recent_by_board[key].append(grade)

    result = {}
    for outcome_name, observations in (("all", target_distinct), ("native", native_distinct)):
        raw_outcome_keys = {
            interaction_key(tick) for tick in targets
            if outcome_name == "all" or tick.get("origin") == "native"
        }
        by_context = defaultdict(list)
        for entry in observations.values():
            by_context[(entry[0]["user_key"], entry[0]["board_type"])].append(entry)
        rows = defaultdict(list)
        skipped_no_history = set()
        fallback_contexts = returning_contexts = sparse_contexts = 0
        evaluated_target_count = personal_targets = historical_targets = new_targets = 0
        for (user, board), target_entries in by_context.items():
            if user not in global_max_by_user:
                skipped_no_history.add(user)
                continue
            lifetime = lifetime_by_board[(user, board)]
            recent = recent_by_board[(user, board)]
            estimates = centers(
                global_max_by_user[user], lifetime, recent,
                maximum_by_board.get((user, board)), recent_maximum_by_board.get((user, board)),
            )
            cohort = "crossboard_only" if not lifetime else "returning_no_recent" if not recent else "sparse_recent_1_4" if len(recent) < 5 else "established_recent_5_plus"
            fallback_contexts += not lifetime
            returning_contexts += bool(lifetime) and not recent
            sparse_contexts += 0 < len(recent) < 5
            target_grades = [entry[1] for entry in target_entries]
            new_grades = [entry[1] for entry in target_entries if interaction_key(entry[0]) not in seen_successful_items]
            evaluated_target_count += len(target_entries)
            new_targets += len(new_grades)
            personal_targets += sum(entry[2] == "personal" for entry in target_entries)
            historical_targets += sum(entry[2] == "historical_stats" for entry in target_entries)
            for model, center in estimates.items():
                metrics = outcome_metrics(center, target_grades)
                new_metrics = outcome_metrics(center, new_grades)
                if new_metrics:
                    metrics.update({f"new_item_{name}": value for name, value in new_metrics.items()})
                metrics.update({"center_v": center, "recent_distinct_graded_sends": len(recent), "lifetime_distinct_graded_sends": len(lifetime)})
                rows[model].append({"user": user, "board": board, "cohort": cohort, "metrics": metrics})
        summaries = {}
        per_user = {}
        for model in MODELS:
            summary, per_user[model] = mean_metrics(rows[model])
            summary["cohorts"] = {}
            for dimension in ("cohort", "board"):
                groups = sorted({row[dimension] for row in rows[model]})
                summary["cohorts"][dimension] = {group: mean_metrics([row for row in rows[model] if row[dimension] == group])[0] for group in groups}
            summaries[model] = summary
        comparisons = {
            model: {
                metric: paired_bootstrap(per_user[MODELS[0]], per_user[model], metric)
                for metric in ("band_coverage", "absolute_center_error", "new_item_band_coverage", "new_item_absolute_center_error")
            }
            for model in MODELS[1:]
        }
        result[outcome_name] = {
            "distinct_successful_targets_before_grade_filter": len(raw_outcome_keys),
            "distinct_targets_missing_grade": len(raw_outcome_keys - observations.keys()),
            "available_graded_target_users": len({entry[0]["user_key"] for entry in observations.values()}),
            "users_excluded_no_graded_training": len(skipped_no_history),
            "evaluated_distinct_targets": evaluated_target_count,
            "evaluated_new_distinct_targets": new_targets,
            "evaluated_target_grade_sources": {"personal": personal_targets, "historical_stats": historical_targets},
            "crossboard_fallback_contexts": fallback_contexts,
            "returning_without_recent_sends_contexts": returning_contexts,
            "sparse_recent_contexts": sparse_contexts,
            "models": summaries,
            "paired_user_bootstrap_vs_lifetime_global_max": comparisons,
            "paired_user_bootstrap_recent_p75_vs_lifetime_board_p90": {
                metric: paired_bootstrap(per_user["lifetime_board_p90"], per_user["recent_board_p75"], metric)
                for metric in ("band_coverage", "absolute_center_error", "new_item_band_coverage", "new_item_absolute_center_error")
            },
        }
    return {
        "cutoff": cutoff.isoformat(),
        "target_end_exclusive": end.isoformat(),
        "training_success_rows": len(train),
        "baseline_parity": {
            "max_before_mapping_matches_on_observed_board_maxima": not invalid_board_maxima,
            "unmappable_user_board_maxima": len(invalid_board_maxima),
            "users_with_unmappable_board_maximum": len({key[0] for key in invalid_board_maxima}),
            "unmappable_board_maxima_by_board": {
                board: sum(key[1] == board for key in invalid_board_maxima)
                for board in sorted({key[1] for key in invalid_board_maxima})
            },
        },
        "training_distinct_graded_items": len(training_distinct),
        "training_distinct_items_missing_grade": len(training_missing),
        "target_success_rows": len(targets),
        "target_distinct_graded_items": len(target_distinct),
        "target_distinct_items_missing_grade": len(target_missing),
        "outcomes": result,
    }


def evaluate_ability(dataset, grades):
    mapping = grade_mapping(grades)
    snapshot = timestamp(dataset.get("snapshotAt"))
    cutoffs = [timestamp(value) for value in dataset["cutoffs"]]
    if snapshot is None or not cutoffs or any(cutoff is None for cutoff in cutoffs):
        raise ValueError("Valid snapshotAt and nonempty cutoffs required")
    extraction_end = dataset.get("extraction", {}).get("tickEnd")
    extracted_through = timestamp(extraction_end) if extraction_end is not None else snapshot
    if extracted_through is None or any(cutoff + timedelta(days=14) > min(snapshot, extracted_through) for cutoff in cutoffs):
        raise ValueError("All target windows must be fully observed by snapshot and tick extraction")
    windows = [evaluate_window(dataset, cutoff, mapping) for cutoff in cutoffs]
    for window, cutoff in zip(windows, cutoffs):
        original_role = "final_holdout" if cutoff == max(cutoffs) else "development"
        window["evaluation_role"] = f"{original_role}_with_posthoc_ablations"
        window["evaluation_roles_by_model"] = {
            model: original_role if model in PREPLANNED_MODELS else "posthoc_exploratory"
            for model in MODELS
        }
    return {
        "protocol_version": "1.0",
        "protocol_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "temporal_helpers_sha256": hashlib.sha256(Path(__file__).with_name("evaluate.py").read_bytes()).hexdigest(),
        "grade_mapping_sha256": hashlib.sha256(json.dumps(mapping, sort_keys=True).encode()).hexdigest(),
        "snapshot_at": snapshot.isoformat(),
        "model_specification": SPECIFICATION,
        "preplanned_models": PREPLANNED_MODELS,
        "preplanned_model_specification_sha256": hashlib.sha256(json.dumps({model: SPECIFICATION[model] for model in PREPLANNED_MODELS}, sort_keys=True).encode()).hexdigest(),
        "exploratory_added_models": {
            "names": EXPLORATORY_MODELS,
            "timing": "Added after inspecting the original ability results; newest window is not an untouched holdout for these two models.",
            "purpose": "Distinguish board-specific raw maxima from percentile aggregation and recency. Global-vs-board comparisons also change MoonBoard calibration, so do not isolate pooling alone; no comparison establishes causal effects.",
        },
        "limitations": LIMITATIONS,
        "extraction_scope": dataset.get("extraction", {}),
        "metric_definition": "Within user-board, average distinct successful item-angle outcomes; average board contexts within user, then users equally. Paired bootstrap resamples users. Positive coverage delta is better; negative absolute-center-error delta is better. New-item subset excludes items with any successful training observation, including ungraded sends.",
        "windows": windows,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--grades", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    dataset = json.loads(args.input.read_text())
    grades = json.loads(args.grades.read_text())
    result = evaluate_ability(dataset, grades)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2, sort_keys=True, allow_nan=False) + "\n")
    print(json.dumps({"windows": len(result["windows"]), "output": str(args.output)}))


if __name__ == "__main__":
    main()
