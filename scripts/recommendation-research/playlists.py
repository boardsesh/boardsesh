#!/usr/bin/env python3
"""Offline public-playlist ranking experiments; no network or database access.

Input is a catalogue snapshot, not a history suitable for causal evaluation.
The production baseline follows recommendation-query.ts and the public refresh
job. Candidate eligibility is unchanged across models. Set filtering needs
cohort.set_ids; absent/empty sets match production's unfiltered behavior.
"""

import argparse
from collections import Counter
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import re
import statistics


VARIANTS = ("crowd-favorites", "hidden-gems", "fresh")
MODELS = {
    "baseline": {},
    "unique-senders": {"unique_senders": True},
    "quality-shrinkage": {"shrink_quality": True},
    "no-fullness": {"no_fullness": True},
    "setter-diversity": {"setter_caps": True},
    "hold-dedup": {"hold_dedup": True},
    "fresh-half-life-14": {"fresh_half_life": 14},
    "fresh-half-life-30": {"fresh_half_life": 30},
    "fresh-half-life-60": {"fresh_half_life": 60},
    "combined": {
        "unique_senders": True,
        "shrink_quality": True,
        "no_fullness": True,
        "setter_caps": True,
        "hold_dedup": True,
        "fresh_half_life": 30,
    },
}


def timestamp(raw):
    """Return UTC datetime, or None for absent/invalid publication metadata."""
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        parsed = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    except ValueError:
        return None


def numeric(raw, default=0.0):
    if raw is None:
        return default
    parsed = float(raw)
    if not math.isfinite(parsed):
        raise ValueError("Snapshot numeric fields must be finite")
    return parsed


def index_unique(rows, fields):
    indexed = {}
    for row in rows:
        key = tuple(row.get(field) for field in fields)
        if key in indexed:
            raise ValueError("Duplicate snapshot key in " + ",".join(fields))
        indexed[key] = row
    return indexed


def prepare(snapshot):
    observed_at = timestamp(snapshot["snapshotAt"])
    if observed_at is None:
        raise ValueError("snapshotAt must be an ISO date/time")
    catalog = list(index_unique(snapshot["catalog"], ("board_type", "uuid")).values())
    return {
        "observed_at": observed_at,
        "catalog": catalog,
        "stats": index_unique(snapshot["stats"], ("board_type", "climb_uuid", "angle")),
        "setters": index_unique(snapshot.get("setters", []), ("board_type", "setter_username")),
        "lights": index_unique(snapshot.get("lights", []), ("board_type", "climb_uuid")),
    }


def candidates(prepared, cohort, variant):
    """Build physically eligible candidates and apply shipped variant bounds."""
    chosen = []
    sets = set(cohort.get("set_ids") or [])
    shorter = set(cohort.get("shorter_size_ids") or [])
    narrower = set(cohort.get("narrower_size_ids") or [])
    for climb in prepared["catalog"]:
        if climb["board_type"] != cohort["board_type"] or climb["layout_id"] != cohort["layout_id"]:
            continue
        sizes = set(climb.get("compatible_size_ids") or [])
        if cohort["board_type"] != "moonboard" and cohort["size_id"] not in sizes:
            continue
        if cohort.get("set_angle_only") and climb.get("angle") not in (None, cohort["angle"]):
            continue
        if sets and (climb.get("required_set_ids") is None or not set(climb["required_set_ids"]).issubset(sets)):
            continue
        # Extractors should already filter these. Enforce them if provided.
        if climb.get("is_listed") is False or climb.get("is_draft") is True or climb.get("is_hidden") is True:
            continue
        stats = prepared["stats"].get((climb["board_type"], climb["uuid"], cohort["angle"]))
        quality = numeric((stats or {}).get("quality_average"))
        ascents = numeric((stats or {}).get("ascensionist_count"))
        published = timestamp(climb.get("published_at"))
        age = (prepared["observed_at"] - published).total_seconds() / 86400 if published else None
        if variant == "crowd-favorites" and (stats is None or quality < 4 or ascents < 20):
            continue
        if variant == "hidden-gems" and (stats is None or quality < 4.5 or not 5 <= ascents <= 50):
            continue
        # Production uses strictly newer than the 365-day boundary, and does
        # not reject future publication dates. Preserve that, report them.
        if variant == "fresh":
            raw_publication = climb.get("published_at")
            if not isinstance(raw_publication, str) or not re.match(r"^\d{4}-\d{2}-\d{2}", raw_publication):
                continue
            if published is None:
                raise ValueError("ISO-prefixed publication cannot be parsed; compare PostgreSQL timestamp parsing before replay")
            if age >= 365:
                continue
        setter = prepared["setters"].get((climb["board_type"], climb.get("setter_username")), {})
        lights = prepared["lights"].get((climb["board_type"], climb["uuid"]), {})
        chosen.append({
            "uuid": climb["uuid"],
            "setter": climb.get("setter_username") or "__unknown_setter__",
            "fingerprint": climb.get("hold_fingerprint") or None,
            "quality": quality,
            "quality_known": stats is not None and stats.get("quality_average") is not None,
            "ascents": ascents,
            "grade": numeric(stats["display_difficulty"]) if stats and stats.get("display_difficulty") is not None else None,
            "published": published.timestamp() if published else None,
            "age": age,
            "setter_score": numeric(setter.get("setter_score")),
            "lights": numeric(lights.get("send_count_30d")),
            "senders": numeric(lights.get("sender_count_30d")),
            "fullness": 0.3 if sizes & shorter else 0.6 if sizes & narrower else 1.0,
        })
    return chosen


def rank_key(climb, variant, options):
    quality = climb["quality"]
    if options.get("shrink_quality"):
        # Ascensionists are a proxy for rating count, not independent ratings.
        quality = (quality * climb["ascents"] + 4.0 * 20) / (climb["ascents"] + 20)
    fullness = 1.0 if options.get("no_fullness") else climb["fullness"]
    lights = min(climb["senders"], 20) if options.get("unique_senders") else climb["lights"]
    send_boost = 1 + 0.5 * math.log1p(max(0, lights))
    setter_light = 1 + 0.15 * math.log1p(max(0, climb["setter_score"]))
    if variant == "crowd-favorites":
        score = math.log1p(max(0, climb["ascents"])) * quality * fullness * send_boost * setter_light
        return (-score, -climb["ascents"], climb["uuid"])
    if variant == "hidden-gems":
        return (-quality * fullness * send_boost, -climb["ascents"], climb["uuid"])
    half_life = options.get("fresh_half_life")
    if half_life:
        setter_score = max(0, climb["setter_score"])
        setter_prior = 1 + 0.25 * setter_score / (setter_score + 100)
        quality_factor = 0.75 + 0.25 * min(5, max(0, quality)) / 5
        # Future dates get age zero, never an unbounded recency reward.
        score = math.pow(0.5, max(0, climb["age"]) / half_life) * setter_prior * quality_factor
        return (-score, -climb["published"], climb["uuid"])
    return (-climb["setter_score"], -climb["published"], -quality, climb["uuid"])


def select(ranked, options, limit=50):
    """Apply optional strict fingerprint dedup and feasibility-aware setter caps.

    Caps relax only if remaining setter supply cannot fill the next stage.
    Every relaxation records the shortfall and the resulting cap violations.
    Fingerprint dedup never relaxes. Unknown fingerprints remain independent.
    """
    pool = []
    seen_fingerprints = set()
    fingerprint_drops = 0
    for climb in ranked:
        fingerprint = climb["fingerprint"]
        if options.get("hold_dedup") and fingerprint is not None:
            if fingerprint in seen_fingerprints:
                fingerprint_drops += 1
                continue
            seen_fingerprints.add(fingerprint)
        pool.append(climb)
    wanted = min(limit, len(pool))
    if not options.get("setter_caps"):
        return pool[:wanted], {"fingerprint_drops": fingerprint_drops, "setter_cap_relaxations": []}
    selected = []
    selected_ids = set()
    counts = Counter()
    relaxations = []
    for stage_target, cap, stage in ((min(12, wanted), 2, "first12"), (wanted, 5, "top50")):
        remaining = [climb for climb in pool if climb["uuid"] not in selected_ids]
        supply = Counter(climb["setter"] for climb in remaining)
        available = sum(min(count, max(0, cap - counts[setter])) for setter, count in supply.items())
        needed = stage_target - len(selected)
        must_relax = available < needed
        for climb in remaining:
            if len(selected) >= stage_target:
                break
            if counts[climb["setter"]] >= cap:
                continue
            selected.append(climb)
            selected_ids.add(climb["uuid"])
            counts[climb["setter"]] += 1
        if must_relax:
            shortfall = stage_target - len(selected)
            for climb in remaining:
                if len(selected) >= stage_target:
                    break
                if climb["uuid"] in selected_ids:
                    continue
                selected.append(climb)
                selected_ids.add(climb["uuid"])
                counts[climb["setter"]] += 1
            relaxations.append({
                "stage": stage,
                "cap": cap,
                "reason": "insufficient_remaining_setter_supply",
                "distinct_remaining_setters": len(supply),
                "required_slots": needed,
                "available_with_cap": available,
                "relaxed_slots": shortfall,
            })
    return selected, {"fingerprint_drops": fingerprint_drops, "setter_cap_relaxations": relaxations}


def percentile_disc(numbers, quantile):
    if not numbers:
        return None
    ordered = sorted(numbers)
    return ordered[max(0, math.ceil(quantile * len(ordered)) - 1)]


def metrics(selected):
    count = len(selected)
    setters = Counter(climb["setter"] for climb in selected)
    ages = [climb["age"] for climb in selected if climb["age"] is not None]
    # Grade IDs follow PostgreSQL positive-grade ROUND, not Python banker's rounding.
    grades = [math.floor(climb["grade"] + 0.5) for climb in selected if climb["grade"] is not None]
    fingerprints = [climb["fingerprint"] for climb in selected if climb["fingerprint"] is not None]
    known_qualities = [climb["quality"] for climb in selected if climb["quality_known"]]
    def percentage(numerator):
        return round(100 * numerator / count, 4) if count else None
    return {
        "count": count,
        "median_age_days": round(statistics.median(ages), 4) if ages else None,
        "published_within_30d_pct": percentage(sum(0 <= age <= 30 for age in ages)),
        "published_within_90d_pct": percentage(sum(0 <= age <= 90 for age in ages)),
        "future_publication_count": sum(age < 0 for age in ages),
        "unknown_publication_count": count - len(ages),
        "unique_setters": len(setters),
        "unknown_setter_count": setters.get("__unknown_setter__", 0),
        "max_setter_share_pct": percentage(max(setters.values(), default=0)),
        "grade_p10": percentile_disc(grades, 0.1),
        "grade_p90": percentile_disc(grades, 0.9),
        "unknown_grade_count": count - len(grades),
        "known_fingerprint_count": len(fingerprints),
        "duplicate_known_fingerprint_count": len(fingerprints) - len(set(fingerprints)),
        "mean_quality": round(statistics.mean(climb["quality"] for climb in selected), 4) if count else None,
        "known_quality_count": len(known_qualities),
        "mean_known_quality": round(statistics.mean(known_qualities), 4) if known_qualities else None,
        "median_ascents": statistics.median(climb["ascents"] for climb in selected) if count else None,
    }


def overlap(selected, reference):
    chosen = {climb["uuid"] for climb in selected}
    baseline = {climb["uuid"] for climb in reference}
    union = chosen | baseline
    return {
        "shared_count": len(chosen & baseline),
        "jaccard": round(len(chosen & baseline) / len(union), 6) if union else None,
        "baseline_retained_pct": round(100 * len(chosen & baseline) / len(baseline), 4) if baseline else None,
    }


def run(snapshot, baseline_sink=None):
    prepared = prepare(snapshot)
    results = []
    cross_shelf = []
    for cohort in snapshot["cohorts"]:
        cohort_key = ":".join(str(cohort[field]) for field in ("board_type", "layout_id", "size_id", "angle"))
        lists = {}
        variants = cohort.get("variants", VARIANTS)
        if any(variant not in VARIANTS for variant in variants):
            raise ValueError("Unknown cohort variant")
        for variant in variants:
            eligible = candidates(prepared, cohort, variant)
            baseline = sorted(eligible, key=lambda climb: rank_key(climb, variant, {}))[:50]
            if baseline_sink is not None:
                baseline_sink.append({
                    "cohort": cohort_key,
                    "variant": variant,
                    "ids": [climb["uuid"] for climb in baseline],
                    "candidateCount": len(eligible),
                })
            for model, options in MODELS.items():
                ranked = sorted(eligible, key=lambda climb: rank_key(climb, variant, options))
                selected, selection_notes = select(ranked, options)
                lists[(variant, model)] = selected
                first12 = metrics(selected[:12])
                top50 = metrics(selected)
                baseline_metrics = metrics(baseline)
                results.append({
                    "cohort": cohort_key,
                    "variant": variant,
                    "model": model,
                    "set_filter_applied": bool(cohort.get("set_ids")),
                    "candidate_count": len(eligible),
                    "production_refresh_would_retain_previous": len(eligible) == 0,
                    "first12": first12,
                    "top50": top50,
                    "overlap_baseline_first12": overlap(selected[:12], baseline[:12]),
                    "overlap_baseline_top50": overlap(selected, baseline),
                    "max_setter_share_change_pp": round(top50["max_setter_share_pct"] - baseline_metrics["max_setter_share_pct"], 4) if selected and baseline else None,
                    "mean_quality_change": round(top50["mean_quality"] - baseline_metrics["mean_quality"], 4) if selected and baseline else None,
                    **selection_notes,
                })
        for model in MODELS:
            for first_index, first_variant in enumerate(variants):
                for second_variant in variants[first_index + 1:]:
                    cross_shelf.append({
                        "cohort": cohort_key,
                        "model": model,
                        "first_variant": first_variant,
                        "second_variant": second_variant,
                        **overlap(lists[(first_variant, model)], lists[(second_variant, model)]),
                    })
    return {
        "snapshotAt": snapshot["snapshotAt"],
        "evaluation": "current_catalogue_descriptive_spike_not_outcome_validation",
        "baseline_definition": "recomputed production candidate ranking, not currently materialized playlist membership",
        "models": MODELS,
        "parameters": {
            "top_n": 50,
            "fresh_window_days_strict": 365,
            "unique_sender_cap": 20,
            "quality_prior_mean": 4.0,
            "quality_prior_strength": 20,
            "quality_sample_size": "ascensionist_count_proxy_not_rating_count",
            "fresh_score": "2^(-max(age_days,0)/half_life) * (1+0.25*setter_score/(setter_score+100)) * (0.75+0.25*clamp(quality,0,5)/5)",
            "setter_caps": {"first12": 2, "top50": 5},
            "candidate_rules": "production public cohorts; no personal grade band or sent exclusion",
            "missing_publication": "excluded from Fresh; retained and counted unknown elsewhere",
            "missing_grade": "retained for Fresh; counted unknown, never imputed",
            "mean_quality": "production score input with null quality coalesced to zero; mean_known_quality reports non-null observations only",
            "unknown_setter": "one conservative unknown bucket for diversity",
            "fresh_future_dates": "production candidates retained; experimental decay clamps age to zero",
        },
        "limitations": [
            "Current snapshot metrics cannot establish user preference or causal improvement.",
            "Quality shrinkage uses ascent counts as a proxy, not actual rating counts.",
            "Only exact known hold fingerprints deduplicate; unknowns remain distinct.",
            "Set compatibility is unchecked when cohort.set_ids is absent or empty.",
            "Lighting activity is not a completed ascent and is aggregated across angles.",
            "Python UUID tie ordering may differ from PostgreSQL text collation; compare exact SQL boundaries before claiming parity.",
            "Production retains existing playlist membership when recomputation has zero candidates; this report shows the empty recomputation and cannot reconstruct retained membership.",
            "ISO-prefixed dates rejected by Python fail explicitly; PostgreSQL accepts some timestamp formats Python does not.",
        ],
        "results": results,
        "cross_shelf_overlap": cross_shelf,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--baseline-output", type=Path, help="Optional private SQL-parity IDs, under .boardsesh/research-private")
    args = parser.parse_args()
    if args.baseline_output:
        parts = args.baseline_output.resolve().parts
        if not any(parts[index:index + 2] == (".boardsesh", "research-private") for index in range(len(parts) - 1)):
            parser.error("--baseline-output must be under .boardsesh/research-private")
    baseline = [] if args.baseline_output else None
    with args.input.open(encoding="utf-8") as source:
        snapshot = json.load(source)
        report = run(snapshot, baseline)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8") as destination:
        json.dump(report, destination, indent=2, allow_nan=False)
        destination.write("\n")
    if args.baseline_output:
        args.baseline_output.parent.mkdir(parents=True, exist_ok=True)
        descriptor = os.open(args.baseline_output, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as destination:
            os.fchmod(destination.fileno(), 0o600)
            json.dump({"snapshotAt": snapshot["snapshotAt"], "baseline": baseline}, destination, allow_nan=False)
            destination.write("\n")


if __name__ == "__main__":
    main()
