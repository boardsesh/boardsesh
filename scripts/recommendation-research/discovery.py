#!/usr/bin/env python3
"""First-observed-log discovery follow-up on a frozen, angle-limited extract."""

import argparse
from collections import Counter, defaultdict
from datetime import timedelta
from functools import lru_cache
import hashlib
import heapq
import json
import math
from pathlib import Path
import time

from evaluate import (
    context_of,
    eligible_target_tick,
    eligible_training_tick,
    latest_history,
    mean_metrics,
    number,
    paired_bootstrap,
    ranking_metrics,
    timestamp,
)


MODELS = ("popularity", "item_item")
LIMITATIONS = [
    "This is a post-hoc discovery follow-up motivated by inspecting the original study; every historical window is exploratory, not an untouched confirmatory holdout.",
    "The frozen extract includes only its declared angles. First-observed-log and unlogged exclusions span all angles PRESENT in that extract, not every possible angle. Production exclusion must span all angles; these results do not prove that stronger condition.",
    "First-logged means earliest available ingestion (created_at), not first physical attempt, first ascent, or first exposure. Deleted history, current aliases and edited identities cannot be reconstructed.",
    "Candidate exclusion uses any existing record created before the cutoff, regardless of status, angle, climbed_at or later update. An edit cannot erase the fact that a record existed. CF training still requires climb, ingestion and update timestamps before cutoff.",
    "Only the earliest ingestion record can define a target. It must satisfy the original completed 14-day climb/ingestion/update gates. Simultaneous first-ingestion records at different angles are ambiguous and excluded from outcomes.",
    "A first-log target counts as native only when EVERY tied earliest-ingestion row has native origin. Mixed-origin ties remain one all-origin target and are counted separately, never assigned native status by lexical tie-breaking.",
    "First records are deduplicated by user, board type and climb UUID across observed angles. A first attempt followed by a send contributes one first-log target, at the first row's angle.",
    "Current public catalogue, current aliases and future-known board/layout/angle context remain hindsight assumptions. Historical physical size/hold-set state is unavailable. Candidate metrics have no guaranteed numerical bias direction.",
    "Both models use identical full as-of candidate pools and exclude the same already-logged identities. Current statistics, setter aggregates, lighting and embeddings are unused; history rows are at most 28 days old.",
    "Known catalogue targets missing eligible historical candidates remain metric misses. Unknown catalogue targets lack a reconstructible context and are separately counted.",
    "First native targets may train on imported history. Native outcomes remain observational choices, not recommendation attribution, causal lift or preference satisfaction.",
    "Intervals resample users after within-user context averaging and quantify user sampling variability only. They do not address exposure, catalogue or angle-coverage bias.",
]


def identity(tick):
    return tick["user_key"], tick["board_type"], tick["climb_uuid"]


def first_observed_logs(ticks):
    first = {}
    ambiguous_angles = set()
    invalid_ingestion_rows = 0
    for tick in ticks:
        created = timestamp(tick.get("created_at"))
        if created is None:
            invalid_ingestion_rows += 1
            continue
        key = identity(tick)
        previous = first.get(key)
        if previous is None or created < previous[0]:
            first[key] = (created, tick, {tick.get("origin", "unknown")})
            ambiguous_angles.discard(key)
        elif created == previous[0]:
            previous[2].add(tick.get("origin", "unknown"))
            if int(tick["angle"]) != int(previous[1]["angle"]):
                ambiguous_angles.add(key)
            # Same-angle duplicate ingestion is resolved deterministically. This
            # never makes multiple targets and does not change candidate history.
            ordering = lambda row: (
                str(row.get("climbed_at", "")), int(row["angle"]),
                str(row.get("origin", "")), str(row.get("status", "")),
                str(row.get("updated_at", "")),
            )
            if ordering(tick) < ordering(previous[1]):
                first[key] = (created, tick, previous[2])
    return first, ambiguous_angles, invalid_ingestion_rows


def historical_candidates(dataset, catalog, cutoff):
    snapshots = latest_history(dataset["history"], cutoff)
    fixed_layouts = {
        (cohort["board_type"], cohort["layout_id"])
        for cohort in dataset.get("cohorts", []) if cohort.get("set_angle_only")
    }
    candidates = defaultdict(dict)
    counters = Counter()
    for (board, climb, angle), history in snapshots.items():
        metadata = catalog.get((board, climb))
        if metadata is None:
            counters["history_keys_missing_current_catalogue"] += 1
            continue
        published = timestamp(metadata.get("published_at"))
        if published is not None and published > cutoff:
            counters["history_keys_excluded_future_publication"] += 1
            continue
        set_angle = number(metadata.get("angle"))
        if (board, metadata["layout_id"]) in fixed_layouts and set_angle is not None and set_angle != angle:
            counters["history_keys_excluded_set_angle"] += 1
            continue
        if published is None:
            counters["history_keys_admitted_without_publication"] += 1
        candidates[(board, metadata["layout_id"], angle)][climb] = history
    return candidates, {"as_of_history_keys": len(snapshots), **counters}


def seed_scores(seed, users_by_item, interactions_by_user, candidate_ids):
    seed_users = users_by_item.get(seed, set())
    overlaps = Counter()
    for peer in seed_users:
        overlaps.update(interactions_by_user[peer] & candidate_ids)
    return {
        candidate: common / math.sqrt(len(seed_users) * len(users_by_item[candidate])) * common / (common + 5)
        for candidate, common in overlaps.items() if candidate != seed
    }


def rank_discovery(popularity_order, popularity, seen, seeds, get_seed_scores, limit=20):
    popularity_top = []
    for climb in popularity_order:
        if climb not in seen:
            popularity_top.append(climb)
            if len(popularity_top) == limit:
                break
    affinity = defaultdict(float)
    for seed in seeds:
        for candidate, score in get_seed_scores(seed).items():
            if candidate not in seen:
                affinity[candidate] += score
    collaborative_top = heapq.nsmallest(
        limit, affinity, key=lambda climb: (-affinity[climb], -popularity[climb], climb),
    )
    if len(collaborative_top) < limit:
        selected = set(collaborative_top)
        for climb in popularity_top:
            if climb not in selected:
                collaborative_top.append(climb)
                if len(collaborative_top) == limit:
                    break
    return {"popularity": popularity_top, "item_item": collaborative_top}, len(affinity)


def summarize(rows_by_model):
    models = {}
    users_by_model = {}
    for model in MODELS:
        summary, users_by_model[model] = mean_metrics(rows_by_model[model])
        summary["cohorts"] = {}
        for dimension in ("board", "history_depth"):
            groups = sorted({row[dimension] for row in rows_by_model[model]})
            summary["cohorts"][dimension] = {
                group: mean_metrics([row for row in rows_by_model[model] if row[dimension] == group])[0]
                for group in groups
            }
        models[model] = summary
    compared_metrics = ("recall@20", "ndcg@20", "native_recall@20", "native_ndcg@20")
    paired = {
        metric: paired_bootstrap(users_by_model["popularity"], users_by_model["item_item"], metric)
        for metric in compared_metrics
    }
    cohort_paired = {}
    for dimension in ("board", "history_depth"):
        cohort_paired[dimension] = {}
        for group in models["popularity"]["cohorts"][dimension]:
            grouped_users = {
                model: mean_metrics([row for row in rows_by_model[model] if row[dimension] == group])[1]
                for model in MODELS
            }
            cohort_paired[dimension][group] = {
                metric: paired_bootstrap(grouped_users["popularity"], grouped_users["item_item"], metric)
                for metric in compared_metrics
            }
    return models, paired, cohort_paired


def evaluate_window(dataset, catalog, first_logs, ambiguous, cutoff, cache_size, progress):
    started = time.monotonic()
    end = cutoff + timedelta(days=14)
    candidates, candidate_counts = historical_candidates(dataset, catalog, cutoff)
    seen_by_user_board = defaultdict(set)
    for (user, board, climb), (created, _, _) in first_logs.items():
        if created < cutoff:
            seen_by_user_board[(user, board)].add(climb)
    interactions = defaultdict(lambda: defaultdict(set))
    users_by_item = defaultdict(lambda: defaultdict(set))
    recent = defaultdict(dict)
    training_rows = 0
    for tick in dataset["ticks"]:
        if not eligible_training_tick(tick, cutoff):
            continue
        training_rows += 1
        context = context_of(tick, catalog)
        if context is None:
            continue
        user, _, climb = identity(tick)
        interactions[context][user].add(climb)
        users_by_item[context][climb].add(user)
        climbed = timestamp(tick["climbed_at"])
        recent[(user, context)][climb] = max(climbed, recent[(user, context)].get(climb, climbed))

    targets = defaultdict(set)
    native_targets = defaultdict(set)
    unknown_catalog_targets = 0
    first_log_keys_in_window = 0
    ambiguous_in_window = 0
    mixed_origin_in_window = 0
    mixed_origin_targets = 0
    temporal_gate_exclusions = 0
    for key, (created, tick, first_origins) in first_logs.items():
        if not cutoff <= created < end:
            continue
        first_log_keys_in_window += 1
        mixed_origin_in_window += len(first_origins) > 1
        if key in ambiguous:
            ambiguous_in_window += 1
            continue
        if not eligible_target_tick(tick, cutoff, end):
            temporal_gate_exclusions += 1
            continue
        context = context_of(tick, catalog)
        if context is None:
            unknown_catalog_targets += 1
            continue
        user, board, climb = key
        assert climb not in seen_by_user_board[(user, board)]
        targets[(user, context)].add(climb)
        mixed_origin_targets += len(first_origins) > 1
        if first_origins == {"native"}:
            native_targets[(user, context)].add(climb)

    users_by_context = defaultdict(list)
    for user, context in targets:
        users_by_context[context].append(user)
    rows_by_model = defaultdict(list)
    target_count = eligible_target_count = empty_contexts = processed = 0
    cache_hits = cache_misses = 0
    for context in sorted(users_by_context):
        histories = candidates.get(context, {})
        candidate_ids = set(histories)
        popularity = {
            climb: math.log1p(max(0, number(history.get("ascensionist_count"), 0)))
            for climb, history in histories.items()
        }
        popularity_order = sorted(candidate_ids, key=lambda climb: (-popularity[climb], climb))

        @lru_cache(maxsize=cache_size)
        def get_seed_scores(seed):
            return seed_scores(seed, users_by_item[context], interactions[context], candidate_ids)

        for user in sorted(users_by_context[context]):
            key = (user, context)
            seen = seen_by_user_board[(user, context[0])]
            eligible_count = len(candidate_ids) - len(candidate_ids & seen)
            seeds = [climb for climb, _ in sorted(recent[key].items(), key=lambda entry: (entry[1], entry[0]), reverse=True)[:50]]
            ranks, affinity_count = rank_discovery(popularity_order, popularity, seen, seeds, get_seed_scores)
            positives = targets[key]
            eligible_positives = len(positives & candidate_ids)
            target_count += len(positives)
            eligible_target_count += eligible_positives
            empty_contexts += eligible_count == 0
            history_count = len(interactions[context].get(user, set()))
            cohort = "cold" if history_count == 0 else "sparse_1_4" if history_count < 5 else "medium_5_19" if history_count < 20 else "established_20_plus"
            for model, ranking in ranks.items():
                assert not set(ranking) & seen
                metrics = {}
                for k in (10, 20):
                    metrics.update({f"{name}@{k}": value for name, value in ranking_metrics(ranking, positives, k).items()})
                    native = ranking_metrics(ranking, native_targets[key], k)
                    if native is not None:
                        metrics.update({f"native_{name}@{k}": value for name, value in native.items()})
                metrics.update({
                    "list_length": len(ranking),
                    "eligible_candidates": eligible_count,
                    "first_log_target_coverage": eligible_positives / len(positives),
                    "nonzero_collaborative_candidate_fraction": affinity_count / eligible_count if eligible_count else 0,
                    "previously_logged_candidates_excluded": len(candidate_ids & seen),
                })
                rows_by_model[model].append({"user": user, "board": context[0], "history_depth": cohort, "metrics": metrics})
            processed += 1
            if progress and processed % 50 == 0:
                progress({"cutoff": cutoff.isoformat(), "contexts_done": processed, "contexts_total": len(targets), "elapsed_seconds": round(time.monotonic() - started, 1)})
        cache = get_seed_scores.cache_info()
        cache_hits += cache.hits
        cache_misses += cache.misses
        get_seed_scores.cache_clear()
    models, paired, cohort_paired = summarize(rows_by_model)
    return {
        "cutoff": cutoff.isoformat(),
        "target_end_exclusive": end.isoformat(),
        "evaluation_role": "posthoc_discovery_followup",
        "first_ingestion_identities_in_window": first_log_keys_in_window,
        "ambiguous_first_angle_identities_excluded": ambiguous_in_window,
        "mixed_origin_first_ingestion_identities_in_window": mixed_origin_in_window,
        "mixed_origin_first_log_targets_excluded_from_native": mixed_origin_targets,
        "first_ingestion_identities_excluded_by_temporal_gates": temporal_gate_exclusions,
        "unknown_catalogue_first_log_targets": unknown_catalog_targets,
        "training_rows": training_rows,
        "all_contexts": len(targets),
        "evaluated_contexts": processed,
        "first_log_targets": target_count,
        "eligible_first_log_targets": eligible_target_count,
        "target_coverage": eligible_target_count / target_count if target_count else None,
        "native_first_log_targets": sum(map(len, native_targets.values())),
        "native_contexts": sum(bool(climbs) for climbs in native_targets.values()),
        "native_users": len({user for (user, _), climbs in native_targets.items() if climbs}),
        "empty_candidate_contexts": empty_contexts,
        "candidate_history": candidate_counts,
        "seed_cache": {"hits": cache_hits, "misses": cache_misses, "maximum_entries_per_context": cache_size},
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "models": models,
        "paired_user_bootstrap_item_item_minus_popularity": paired,
        "cohort_paired_user_bootstrap_item_item_minus_popularity": cohort_paired,
    }


def evaluate_discovery(dataset, cache_size=512, progress=None):
    snapshot = timestamp(dataset.get("snapshotAt"))
    cutoffs = [timestamp(value) for value in dataset["cutoffs"]]
    extraction = dataset.get("extraction", {})
    extracted_through = timestamp(extraction.get("tickEnd")) if extraction.get("tickEnd") is not None else snapshot
    if snapshot is None or extracted_through is None or not cutoffs or any(cutoff is None for cutoff in cutoffs):
        raise ValueError("Valid snapshot, extraction end and nonempty cutoffs required")
    if cache_size < 1 or any(cutoff + timedelta(days=14) > min(snapshot, extracted_through) for cutoff in cutoffs):
        raise ValueError("Positive seed cache and completed target windows required")
    catalog = {(row["board_type"], row["uuid"]): row for row in dataset["catalog"]}
    first, ambiguous, invalid = first_observed_logs(dataset["ticks"])
    return {
        "protocol_version": "discovery-followup-1.0",
        "protocol_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "frozen_helpers_sha256": hashlib.sha256(Path(__file__).with_name("evaluate.py").read_bytes()).hexdigest(),
        "snapshot_at": snapshot.isoformat(),
        "model_specification": {
            "popularity": "log1p(as-of ascensionist count), then UUID",
            "item_item": "Original shrunk cosine co-user score over last50 distinct same-context interactions; ties/fallback by popularity then UUID. All previously logged identities excluded across observed angles, so the recipient cannot contribute self-cooccurrence to any eligible candidate.",
        },
        "first_log_definition": "Earliest created_at among surviving extracted rows per (user,board,climb), across observed angles; first row must pass temporal outcome gates. Previously logged means any earlier created_at, regardless status/angle/update.",
        "angle_scope": {"angles_present_in_extract": extraction.get("angles"), "all_possible_angles_proven": False, "label": "observed-angle first-logged sensitivity; not full all-angle proof"},
        "dataset_counts": {name: len(dataset[name]) for name in ("catalog", "history", "ticks")},
        "first_observed_identity_count": len(first),
        "ambiguous_first_angle_identity_count": len(ambiguous),
        "mixed_origin_first_ingestion_identity_count": sum(len(entry[2]) > 1 for entry in first.values()),
        "invalid_ingestion_rows": invalid,
        "limitations": LIMITATIONS,
        "metric_definition": "Binary distinct first-log targets in current-catalogue-identifiable contexts; absent historical candidates remain misses. Context metrics averaged within user, then across users; native metrics have separate support. No context sampling or sampled negatives.",
        "windows": [evaluate_window(dataset, catalog, first, ambiguous, cutoff, cache_size, progress) for cutoff in cutoffs],
    }


def file_digest(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--seed-cache-size", type=int, default=512)
    args = parser.parse_args()
    print(json.dumps({"stage": "load_dataset", "input_bytes": args.input.stat().st_size}), flush=True)
    dataset = json.loads(args.input.read_text())
    progress = lambda event: print(json.dumps({"stage": "evaluate", **event}), flush=True)
    result = evaluate_discovery(dataset, args.seed_cache_size, progress)
    result["input_sha256"] = file_digest(args.input)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2, sort_keys=True, allow_nan=False) + "\n")
    print(json.dumps({"stage": "complete", "output": str(args.output), "windows": len(result["windows"])}), flush=True)


if __name__ == "__main__":
    main()
