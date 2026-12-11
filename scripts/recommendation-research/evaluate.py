#!/usr/bin/env python3
"""Past-only recommendation spike; input is private, output contains aggregates only."""

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import hashlib
import heapq
import json
import math
from pathlib import Path
import random
import statistics


MODELS = (
    "popularity",
    "quality_popularity_approximation",
    "bayesian_quality",
    "grade_popularity",
    "item_item",
    "grade_collaborative",
    "grade_collaborative_setter_cap",
)
MODEL_SPEC = {
    "popularity": "log1p(as-of ascensionist_count)",
    "quality_popularity_approximation": "as-of quality (missing=0) * log1p(as-of ascents); NOT production replay",
    "bayesian_quality": "((quality*ascents + 3.5*20)/(ascents+20)) * log1p(ascents); missing quality=3.5",
    "grade_popularity": "exp(-0.5*((grade-user_p75)/2)^2) * log1p(ascents); unknown ability or grade uses fit=1",
    "item_item": "sum of cosine co-user similarity * co-user/(co-user+5), over last 50 distinct context interactions",
    "grade_collaborative": "grade_popularity * (1 + 3*item_item/max_candidate_item_item); zero CF uses multiplier 1",
    "grade_collaborative_setter_cap": "hybrid reranked to at most 2 per known setter; unknown setters treated as distinct; may return fewer than 20",
}
LIMITATIONS = [
    "Observational choice prediction, not causal recommendation lift or enjoyment.",
    "Current public catalogue metadata introduces hindsight and survivor bias; historical visibility, size/set configurations, revisions and deletions are not reconstructed.",
    "Contexts are retrospective held-out board/layout/angle choices, not historically observed recommendation requests; selection of context is therefore oracle information shared by every model.",
    "Weekly history excludes zero-ascent climbs and historical coverage varies; Fresh and cold-item quality cannot be established here.",
    "Requiring updated_at before cutoff/window end conservatively excludes edited rows; current surviving ticks cannot fully reconstruct past state or deleted rows.",
    "Ascensionist count is a quality-weight proxy, not the number of independent quality ratings; Bayesian quality is a ranking heuristic, not a calibrated posterior.",
    "Tick outcomes reflect self-selection and logging propensity; unobserved items are unknown, and failed attempts remain positive evidence of interest.",
    "Imported held-out histories are reported separately; upstream climbing choices need not have used Boardsesh recommendations.",
    "Current physical board configuration is not inferred from a layout. Size/set compatibility is not enforced; these are layout-level upper-bound candidate metrics.",
    "All models use identical eligible historical candidates and no current statistics, embeddings or PostHog aggregates.",
    "Intervals resample users, not individual contexts or ticks; they do not cover logging, cohort-selection or catalogue-hindsight bias.",
    "Grade sigma=2 is measured in catalogue difficulty IDs, not V grades; the mapping to V grades is nonuniform. Ability uses unique successful climbs in the preceding 90 days, while co-occurrence uses all available known-as-of interactions.",
    "Historical snapshots must be at most 28 days old at each cutoff. Supplied extraction may omit older training history; zero observed interactions means cold in this extract, not necessarily a new climber. Canonicalized current aliases introduce further hindsight.",
    "Absent or invalid publication timestamps are admitted when a past stats snapshot proves existence; existence does not prove historical public visibility. Known future publication dates are excluded.",
    "Deterministic context sampling gives users with more contexts greater inclusion probability; user-macro aggregation after sampling does not remove that selection effect.",
]


def timestamp(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    except (ValueError, TypeError):
        return None


def number(value, default=None):
    try:
        parsed = float(value)
        return parsed if math.isfinite(parsed) else default
    except (TypeError, ValueError):
        return default


def eligible_training_tick(tick, cutoff):
    times = [timestamp(tick.get(field)) for field in ("climbed_at", "created_at", "updated_at")]
    return all(moment is not None and moment < cutoff for moment in times)


def eligible_target_tick(tick, cutoff, end):
    climbed = timestamp(tick.get("climbed_at"))
    created = timestamp(tick.get("created_at"))
    updated = timestamp(tick.get("updated_at"))
    return (
        climbed is not None
        and created is not None
        and updated is not None
        and cutoff <= climbed < end
        and cutoff <= created < end
        and created <= updated < end
    )


def latest_history(history, cutoff):
    latest = {}
    for row in history:
        observed = timestamp(row.get("created_at"))
        if observed is None or observed >= cutoff or observed < cutoff - timedelta(days=28):
            continue
        key = (row["board_type"], row["climb_uuid"], int(row["angle"]))
        prior = latest.get(key)
        if prior is None or observed > prior[0]:
            latest[key] = (observed, row)
        elif observed == prior[0] and row != prior[1]:
            raise ValueError("Conflicting history snapshots at identical key and timestamp")
    return {key: entry[1] for key, entry in latest.items()}


def percentile75(grades):
    ordered = sorted(grades)
    position = (len(ordered) - 1) * 0.75
    lower = math.floor(position)
    upper = math.ceil(position)
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower)


def ranking_metrics(ranking, targets, k):
    if not targets:
        return None
    ranked = ranking[:k]
    hits = sum(climb in targets for climb in ranked)
    dcg = sum(1 / math.log2(position + 2) for position, climb in enumerate(ranked) if climb in targets)
    ideal = sum(1 / math.log2(position + 2) for position in range(min(k, len(targets))))
    return {"recall": hits / len(targets), "ndcg": dcg / ideal}


def setter_capped(ranking, catalog, limit=20, cap=2):
    counts = Counter()
    selected = []
    for climb in ranking:
        setter = catalog[climb].get("setter_username")
        key = ("setter", setter.casefold()) if setter else ("unknown", climb)
        if counts[key] >= cap:
            continue
        selected.append(climb)
        counts[key] += 1
        if len(selected) == limit:
            break
    return selected


def context_of(tick, catalog):
    climb = catalog.get((tick["board_type"], tick["climb_uuid"]))
    if climb is None:
        return None
    return (tick["board_type"], climb["layout_id"], int(tick["angle"]))


def context_sample_key(entry):
    return hashlib.sha256(json.dumps(entry, separators=(",", ":")).encode()).hexdigest()


def cooccurrence_scores(seeds, users_by_item, interactions_by_user, eligible):
    scores = defaultdict(float)
    for seed in seeds:
        seed_users = users_by_item.get(seed, set())
        overlaps = Counter()
        for user in seed_users:
            overlaps.update(interactions_by_user[user] & eligible)
        for candidate, common in overlaps.items():
            if candidate == seed:
                continue
            candidate_users = len(users_by_item[candidate])
            cosine = common / math.sqrt(len(seed_users) * candidate_users)
            scores[candidate] += cosine * common / (common + 5)
    return scores


def list_properties(ranking, candidates, catalog, history):
    if not ranking:
        return {"length": 0, "distinct_setter_fraction": 0, "largest_setter_share": 0, "fingerprint_duplicate_fraction": 0, "mean_log_popularity": 0}
    setters = Counter(catalog[climb].get("setter_username") or f"unknown:{climb}" for climb in ranking)
    fingerprints = [catalog[climb].get("hold_fingerprint") for climb in ranking]
    known_fingerprints = [fingerprint for fingerprint in fingerprints if fingerprint]
    duplicates = len(known_fingerprints) - len(set(known_fingerprints))
    return {
        "length": len(ranking),
        "distinct_setter_fraction": len(setters) / len(ranking),
        "largest_setter_share": max(setters.values()) / len(ranking),
        "fingerprint_duplicate_fraction": duplicates / len(ranking),
        "mean_log_popularity": statistics.mean(math.log1p(max(0, number(history[climb].get("ascensionist_count"), 0))) for climb in ranking),
    }


def mean_metrics(rows):
    grouped = defaultdict(list)
    for row in rows:
        grouped[row["user"]].append(row["metrics"])
    per_user = {}
    for user, metrics in grouped.items():
        keys = set().union(*(entry.keys() for entry in metrics))
        per_user[user] = {key: statistics.mean(entry[key] for entry in metrics if key in entry) for key in keys}
    keys = set().union(*(entry.keys() for entry in per_user.values())) if per_user else set()
    return {
        "users": len(per_user),
        "contexts": len(rows),
        "metrics": {key: statistics.mean(entry[key] for entry in per_user.values() if key in entry) for key in sorted(keys)},
        "metric_support": {
            key: {
                "users": sum(key in entry for entry in per_user.values()),
                "contexts": sum(key in row["metrics"] for row in rows),
            }
            for key in sorted(keys)
        },
    }, per_user


def paired_bootstrap(control, treatment, metric, iterations=1000, seed=20261211):
    users = sorted(user for user in control.keys() & treatment.keys() if metric in control[user] and metric in treatment[user])
    if not users:
        return {"users": 0, "delta": None, "ci95": None}
    deltas = [treatment[user][metric] - control[user][metric] for user in users]
    generator = random.Random(seed)
    draws = sorted(statistics.mean(generator.choices(deltas, k=len(deltas))) for _ in range(iterations))
    return {"users": len(users), "delta": statistics.mean(deltas), "ci95": [draws[int(0.025 * iterations)], draws[min(iterations - 1, int(0.975 * iterations))]], "iterations": iterations}


def evaluate_window(dataset, cutoff, max_contexts):
    end = cutoff + timedelta(days=14)
    catalog = {(row["board_type"], row["uuid"]): row for row in dataset["catalog"]}
    snapshots = latest_history(dataset["history"], cutoff)
    set_angle_layouts = {
        (cohort["board_type"], cohort["layout_id"])
        for cohort in dataset.get("cohorts", [])
        if cohort.get("set_angle_only")
    }
    candidates_by_context = defaultdict(dict)
    publication_excluded = 0
    missing_publication_admitted = 0
    set_angle_excluded = 0
    for (board, climb, angle), history in snapshots.items():
        metadata = catalog.get((board, climb))
        if metadata is None:
            continue
        published = timestamp(metadata.get("published_at"))
        if published is not None and published > cutoff:
            publication_excluded += 1
            continue
        set_angle = number(metadata.get("angle"))
        if (board, metadata["layout_id"]) in set_angle_layouts and set_angle is not None and set_angle != angle:
            set_angle_excluded += 1
            continue
        missing_publication_admitted += published is None
        candidates_by_context[(board, metadata["layout_id"], angle)][climb] = history

    trained = [tick for tick in dataset["ticks"] if eligible_training_tick(tick, cutoff)]
    future = [tick for tick in dataset["ticks"] if eligible_target_tick(tick, cutoff, end)]
    update_exclusions = [
        tick for tick in dataset["ticks"]
        if timestamp(tick.get("climbed_at")) is not None
        and timestamp(tick.get("created_at")) is not None
        and timestamp(tick["climbed_at"]) < cutoff
        and timestamp(tick["created_at"]) < cutoff
        and (timestamp(tick.get("updated_at")) is None or timestamp(tick["updated_at"]) >= cutoff)
    ]
    interactions = defaultdict(lambda: defaultdict(set))
    users_by_item = defaultdict(lambda: defaultdict(set))
    recent_by_user = defaultdict(dict)
    successful_by_user = defaultdict(set)
    grades_by_user = defaultdict(dict)
    for tick in trained:
        context = context_of(tick, catalog)
        if context is None:
            continue
        user = tick["user_key"]
        climb = tick["climb_uuid"]
        key = (user, context)
        interactions[context][user].add(climb)
        users_by_item[context][climb].add(user)
        climbed = timestamp(tick["climbed_at"])
        recent_by_user[key][climb] = max(climbed, recent_by_user[key].get(climb, climbed))
        if tick["status"] in ("flash", "send"):
            successful_by_user[key].add(climb)
            snapshot = snapshots.get((context[0], climb, context[2]))
            grade = number(tick.get("difficulty"))
            if grade is None and snapshot:
                grade = number(snapshot.get("display_difficulty"))
            if grade is not None and climbed >= cutoff - timedelta(days=90):
                previous = grades_by_user[key].get(climb)
                if previous is None or climbed > previous[0]:
                    grades_by_user[key][climb] = (climbed, grade)

    targets = defaultdict(set)
    successful_targets = defaultdict(set)
    native_targets = defaultdict(set)
    target_origins = defaultdict(set)
    unknown_catalog_targets = set()
    known_catalog_targets_raw = set()
    excluded_previous_sends = set()
    for tick in future:
        context = context_of(tick, catalog)
        if context is None:
            unknown_catalog_targets.add((tick["user_key"], tick["board_type"], tick["climb_uuid"], tick["angle"]))
            continue
        key = (tick["user_key"], context)
        climb = tick["climb_uuid"]
        known_catalog_targets_raw.add((key, climb))
        if climb in successful_by_user[key]:
            excluded_previous_sends.add((key, climb))
            continue
        targets[key].add(climb)
        target_origins[key].add(tick.get("origin", "unknown"))
        if tick["status"] in ("flash", "send"):
            successful_targets[key].add(climb)
        if tick.get("origin") == "native":
            native_targets[key].add(climb)

    context_keys = sorted(targets, key=context_sample_key)
    total_contexts = len(context_keys)
    selected = context_keys[:max_contexts]
    rows_by_model = defaultdict(list)
    recommendations = defaultdict(set)
    eligible_universe = set()
    target_total = target_eligible = empty_contexts = 0
    all_target_total = sum(map(len, targets.values()))
    all_target_eligible = sum(len(climbs & set(candidates_by_context.get(key[1], {}))) for key, climbs in targets.items())
    for user, context in selected:
        key = (user, context)
        candidate_history = candidates_by_context.get(context, {})
        eligible = set(candidate_history) - successful_by_user[key]
        candidate_catalog = {climb: catalog[(context[0], climb)] for climb in eligible}
        eligible_universe.update((context, climb) for climb in eligible)
        positives = targets[key]
        target_total += len(positives)
        target_eligible += len(positives & eligible)
        empty_contexts += not eligible
        history_count = len(interactions[context].get(user, set()))
        cohort = "cold" if history_count == 0 else "sparse_1_4" if history_count < 5 else "medium_5_19" if history_count < 20 else "established_20_plus"
        origins = target_origins[key]
        provenance = "native_only" if origins == {"native"} else "imported_only" if "native" not in origins else "mixed"
        grade_values = [entry[1] for entry in grades_by_user[key].values()]
        ability = percentile75(grade_values) if grade_values else None
        seeds = [climb for climb, _ in sorted(recent_by_user[key].items(), key=lambda entry: (entry[1], entry[0]), reverse=True)[:50]]
        affinity = cooccurrence_scores(seeds, users_by_item[context], interactions[context], eligible)
        max_affinity = max((affinity.get(climb, 0) for climb in eligible), default=0)
        scores = {model: {} for model in MODELS[:-1]}
        for climb in eligible:
            history = candidate_history[climb]
            ascents = max(0, number(history.get("ascensionist_count"), 0))
            popularity = math.log1p(ascents)
            quality = number(history.get("quality_average"))
            quality = max(1, min(5, quality)) if quality is not None and quality > 0 else None
            grade = number(history.get("display_difficulty"))
            fit = math.exp(-0.5 * ((grade - ability) / 2) ** 2) if grade is not None and ability is not None else 1
            scores["popularity"][climb] = popularity
            scores["quality_popularity_approximation"][climb] = (quality or 0) * popularity
            scores["bayesian_quality"][climb] = (((quality if quality is not None else 3.5) * ascents + 70) / (ascents + 20)) * popularity
            scores["grade_popularity"][climb] = fit * popularity
            scores["item_item"][climb] = affinity.get(climb, 0)
            scores["grade_collaborative"][climb] = fit * popularity * (1 + 3 * affinity.get(climb, 0) / max_affinity if max_affinity else 1)
        rankings = {}
        for model, model_scores in scores.items():
            ordering = lambda climb: (-model_scores[climb], -scores["popularity"][climb], climb)
            rankings[model] = heapq.nsmallest(20, eligible, key=ordering)
        hybrid_order = sorted(eligible, key=lambda climb: (-scores["grade_collaborative"][climb], -scores["popularity"][climb], climb))
        rankings[MODELS[-1]] = setter_capped(hybrid_order, candidate_catalog)
        for model, ranking in rankings.items():
            metrics = {}
            for k in (10, 20):
                for name, metric in ranking_metrics(ranking, positives, k).items():
                    metrics[f"{name}@{k}"] = metric
                success = ranking_metrics(ranking, successful_targets[key], k)
                if success is not None:
                    metrics.update({f"successful_{name}@{k}": metric for name, metric in success.items()})
                native = ranking_metrics(ranking, native_targets[key], k)
                if native is not None:
                    metrics.update({f"native_{name}@{k}": metric for name, metric in native.items()})
            metrics.update(list_properties(ranking, eligible, candidate_catalog, candidate_history))
            metrics["eligible_candidates"] = len(eligible)
            metrics["ability_available"] = int(ability is not None)
            metrics["target_coverage"] = len(positives & eligible) / len(positives)
            metrics["cf_nonzero_candidate_fraction"] = sum(affinity.get(climb, 0) > 0 for climb in eligible) / len(eligible) if eligible else 0
            rows_by_model[model].append({"user": user, "cohort": cohort, "board": context[0], "provenance": provenance, "metrics": metrics})
            recommendations[model].update((context, climb) for climb in ranking)

    summaries = {}
    per_user_by_model = {}
    for model in MODELS:
        summary, per_user = mean_metrics(rows_by_model[model])
        summary["catalog_coverage"] = len(recommendations[model]) / len(eligible_universe) if eligible_universe else 0
        summary["distinct_recommended_context_items"] = len(recommendations[model])
        summary["cohorts"] = {}
        for dimension in ("cohort", "board", "provenance"):
            groups = sorted({row[dimension] for row in rows_by_model[model]})
            summary["cohorts"][dimension] = {group: mean_metrics([row for row in rows_by_model[model] if row[dimension] == group])[0] for group in groups}
        summaries[model] = summary
        per_user_by_model[model] = per_user
    baseline = "quality_popularity_approximation"
    comparisons = {model: {metric: paired_bootstrap(per_user_by_model[baseline], per_user_by_model[model], metric) for metric in ("recall@20", "ndcg@20", "native_recall@20", "native_ndcg@20")} for model in MODELS if model != baseline}
    return {
        "cutoff": cutoff.isoformat(),
        "target_end_exclusive": end.isoformat(),
        "training_rows": len(trained),
        "training_rows_excluded_by_updated_at": len(update_exclusions),
        "users_with_training_rows_excluded_by_updated_at": len({tick["user_key"] for tick in update_exclusions}),
        "users_entirely_excluded_from_training_by_updated_at": len({tick["user_key"] for tick in update_exclusions} - {tick["user_key"] for tick in trained}),
        "target_rows": len(future),
        "as_of_history_keys": len(snapshots),
        "history_keys_excluded_future_publication": publication_excluded,
        "history_keys_admitted_without_valid_publication_timestamp": missing_publication_admitted,
        "history_keys_excluded_by_set_angle_only": set_angle_excluded,
        "unknown_catalog_distinct_targets": len(unknown_catalog_targets),
        "excluded_previously_sent_distinct_targets": len(excluded_previous_sends),
        "available_contexts": total_contexts,
        "evaluated_contexts": len(selected),
        "context_cap": max_contexts,
        "context_sampling": "SHA256(user_key, board/layout/angle), first cap; same sample for every model",
        "all_context_distinct_targets": all_target_total,
        "raw_future_distinct_targets_including_unknown_catalog_and_prior_sends": len(known_catalog_targets_raw) + len(unknown_catalog_targets),
        "raw_future_known_catalog_targets_before_prior_send_exclusion": len(known_catalog_targets_raw),
        "raw_future_known_catalog_target_fraction": len(known_catalog_targets_raw) / (len(known_catalog_targets_raw) + len(unknown_catalog_targets)) if known_catalog_targets_raw or unknown_catalog_targets else None,
        "all_context_eligible_targets": all_target_eligible,
        "evaluated_distinct_targets": target_total,
        "evaluated_eligible_targets": target_eligible,
        "evaluated_native_distinct_targets": sum(len(native_targets[key]) for key in selected),
        "evaluated_native_contexts": sum(bool(native_targets[key]) for key in selected),
        "evaluated_native_users": len({key[0] for key in selected if native_targets[key]}),
        "evaluated_target_coverage": target_eligible / target_total if target_total else None,
        "empty_candidate_contexts": empty_contexts,
        "models": summaries,
        "paired_user_bootstrap_vs_quality_popularity_approximation": comparisons,
    }


def evaluate(dataset, max_contexts=300):
    snapshot = timestamp(dataset.get("snapshotAt"))
    cutoffs = [timestamp(value) for value in dataset["cutoffs"]]
    if snapshot is None or any(cutoff is None for cutoff in cutoffs):
        raise ValueError("snapshotAt and cutoffs must be valid timestamps")
    if not cutoffs or max_contexts < 1:
        raise ValueError("At least one cutoff and a positive context cap are required")
    if any(cutoff + timedelta(days=14) > snapshot for cutoff in cutoffs):
        raise ValueError("Every 14-day target window must end before snapshotAt")
    extraction_end = dataset.get("extraction", {}).get("tickEnd")
    if extraction_end is not None:
        extracted_through = timestamp(extraction_end)
        if extracted_through is None or any(cutoff + timedelta(days=14) > extracted_through for cutoff in cutoffs):
            raise ValueError("Every target window must be fully covered by extraction.tickEnd")
    windows = [evaluate_window(dataset, cutoff, max_contexts) for cutoff in cutoffs]
    for window, cutoff in zip(windows, cutoffs):
        window["evaluation_role"] = "final_holdout" if cutoff == max(cutoffs) else "development"
    return {
        "protocol_version": "1.0",
        "protocol_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "holdout_protocol": "Model formulas fixed before extraction results; newest cutoff designated final holdout. Code hash identifies the executed protocol, but is not itself proof of preregistration.",
        "snapshot_at": snapshot.isoformat(),
        "model_specification": MODEL_SPEC,
        "limitations": LIMITATIONS,
        "metric_definition": "Binary distinct-climb relevance conditional on current-catalogue-identifiable target contexts; known targets missing eligible historical candidates remain in recall/NDCG denominators. Unknown-catalogue targets are separately counted and excluded from ranking metrics because context cannot be inferred. Context metrics averaged within user then across users; successful and native-only target metrics reported separately where present. Native outcome metrics permit known-as-of imported training history.",
        "dataset_counts": {name: len(dataset[name]) for name in ("catalog", "history", "ticks")},
        "windows": windows,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--max-contexts", type=int, default=300)
    args = parser.parse_args()
    dataset = json.loads(args.input.read_text())
    result = evaluate(dataset, args.max_contexts)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2, sort_keys=True, allow_nan=False) + "\n")
    print(json.dumps({"windows": len(result["windows"]), "output": str(args.output)}))


if __name__ == "__main__":
    main()
