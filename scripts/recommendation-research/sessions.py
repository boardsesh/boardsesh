#!/usr/bin/env python3
"""Constructive session-composition feasibility spike, not a training prescription.

Uses the exact shared physical catalogue gates. No personal data, network,
database writes, or claims about enjoyment/training outcomes.
"""

import argparse
from collections import Counter
import json
import math
from pathlib import Path

from playlists import candidates, prepare, rank_key


ABILITIES = (2, 4, 6, 8)
ROLES = {
    "warmup": {"count": 3, "offset_min": -3, "offset_max": -2},
    "volume": {"count": 6, "offset_min": -1, "offset_max": 0},
    "project": {"count": 3, "offset_min": 1, "offset_max": 2},
}


def grade_lookup(document):
    rows = document.get("grades", []) if isinstance(document, dict) else document
    lookup = {}
    for row in rows:
        difficulty_id = row["difficulty_id"]
        raw_v = row.get("v_number")
        if raw_v is None:
            continue
        v_number = float(raw_v)
        if not math.isfinite(v_number):
            raise ValueError("Grade mapping must contain finite v_number values")
        if difficulty_id in lookup and lookup[difficulty_id] != v_number:
            raise ValueError("Conflicting difficulty_id mappings")
        lookup[difficulty_id] = v_number
    if not lookup:
        raise ValueError("Grade table contains no finite numeric V mapping")
    return lookup


def mapped_grade(climb, grades):
    difficulty = climb.get("grade")
    if difficulty is None or not math.isfinite(difficulty):
        return None
    # Catalogue grade IDs use PostgreSQL's positive-number ROUND convention.
    return grades.get(math.floor(difficulty + 0.5))


def session_pool(prepared, cohort, grades):
    # The shared builder's explicit variant cases add score thresholds. A
    # private "session" variant deliberately requests only common physical
    # gates, then this experiment applies its own thresholds. Contract tests
    # protect this behavior; no source statistics are altered to gain admission.
    physical = candidates(prepared, cohort, "session")
    quality_pool = [climb for climb in physical if climb["quality"] >= 4 and climb["ascents"] >= 5]
    known = []
    for climb in quality_pool:
        v_grade = mapped_grade(climb, grades)
        if v_grade is not None:
            known.append({**climb, "v_grade": v_grade})
    return known, {
        "physically_eligible_count": len(physical),
        "quality_and_ascent_eligible_count": len(quality_pool),
        "known_grade_eligible_count": len(known),
        "unknown_or_unmapped_grade_count": len(quality_pool) - len(known),
    }


def role_for_grade(v_grade, ability):
    if v_grade is None:
        return None
    for role, config in ROLES.items():
        if ability + config["offset_min"] <= v_grade <= ability + config["offset_max"]:
            return role
    return None


def setter_key(climb):
    # Unknown names represent unknown identity, not evidence of one shared setter.
    return ("unknown", climb["uuid"]) if climb["setter"] == "__unknown_setter__" else ("setter", climb["setter"])


def compose(pool, ability):
    ranked = sorted(pool, key=lambda climb: rank_key(climb, "crowd-favorites", {}))
    by_role = {role: [climb for climb in ranked if role_for_grade(climb["v_grade"], ability) == role] for role in ROLES}
    # Reserve scarce roles first. This constructive greedy algorithm proves
    # feasibility for full sessions, but a short session is not proof that no
    # alternative assignment could satisfy every quota.
    role_order = sorted(ROLES, key=lambda role: (len(by_role[role]) / ROLES[role]["count"], list(ROLES).index(role)))
    assigned = {role: [] for role in ROLES}
    setters = Counter()
    fingerprints = set()
    rejected = {role: Counter() for role in ROLES}
    for role in role_order:
        for climb in by_role[role]:
            if len(assigned[role]) >= ROLES[role]["count"]:
                break
            fingerprint = climb["fingerprint"]
            if fingerprint is not None and fingerprint in fingerprints:
                rejected[role]["duplicate_known_fingerprint"] += 1
                continue
            setter = setter_key(climb)
            if setters[setter] >= 2:
                rejected[role]["setter_cap"] += 1
                continue
            assigned[role].append(climb)
            setters[setter] += 1
            if fingerprint is not None:
                fingerprints.add(fingerprint)
    # Present warm-ups, volume, then projects even if allocation reserved a
    # different role first. Ranking remains score order within each role.
    selected = [climb for role in ROLES for climb in assigned[role]]
    role_details = {
        role: {
            "requested": config["count"],
            "grade_min_v": ability + config["offset_min"],
            "grade_max_v": ability + config["offset_max"],
            "eligible_count": len(by_role[role]),
            "selected_count": len(assigned[role]),
            "shortage": config["count"] - len(assigned[role]),
            "constraint_skips_encountered": dict(rejected[role]),
        }
        for role, config in ROLES.items()
    }
    return selected, role_details, role_order


def list_summary(climbs, grades, ability):
    count = len(climbs)
    setters = Counter(setter_key(climb) for climb in climbs)
    grade_counts = Counter()
    roles = Counter()
    unknown_grades = 0
    for climb in climbs:
        v_grade = climb.get("v_grade")
        if v_grade is None:
            v_grade = mapped_grade(climb, grades)
        if v_grade is None:
            unknown_grades += 1
        else:
            grade_counts[f"V{v_grade:g}"] += 1
            role = role_for_grade(v_grade, ability)
            if role:
                roles[role] += 1
    known_fingerprints = [climb["fingerprint"] for climb in climbs if climb["fingerprint"] is not None]
    return {
        "count": count,
        "unique_setters_or_unknown_items": len(setters),
        "largest_setter_count": max(setters.values(), default=0),
        "largest_setter_share": max(setters.values()) / count if count else None,
        "unknown_setter_count": sum(climb["setter"] == "__unknown_setter__" for climb in climbs),
        "known_fingerprint_count": len(known_fingerprints),
        "duplicate_known_fingerprint_count": len(known_fingerprints) - len(set(known_fingerprints)),
        "grade_distribution": dict(sorted(grade_counts.items(), key=lambda item: float(item[0][1:]))),
        "unknown_or_unmapped_grade_count": unknown_grades,
        "within_scenario_bands_count": sum(roles.values()),
        "within_scenario_bands_fraction": sum(roles.values()) / count if count else None,
        "role_counts": {role: roles[role] for role in ROLES},
    }


def run(snapshot, grade_document):
    prepared = prepare(snapshot)
    grades = grade_lookup(grade_document)
    results = []
    for cohort in snapshot["cohorts"]:
        cohort_name = ":".join(str(cohort[field]) for field in ("board_type", "layout_id", "size_id", "angle"))
        pool, pool_counts = session_pool(prepared, cohort, grades)
        baseline = sorted(candidates(prepared, cohort, "crowd-favorites"), key=lambda climb: rank_key(climb, "crowd-favorites", {}))[:12]
        for ability in ABILITIES:
            composed, roles, role_order = compose(pool, ability)
            results.append({
                "cohort": cohort_name,
                "ability_v": ability,
                "set_filter_applied": bool(cohort.get("set_ids")),
                "pool": pool_counts,
                "roles": roles,
                "allocation_order": role_order,
                "session": list_summary(composed, grades, ability),
                "baseline_crowd_top12": list_summary(baseline, grades, ability),
                "full_session": all(details["shortage"] == 0 for details in roles.values()),
            })
    by_ability = {}
    for ability in ABILITIES:
        scenarios = [result for result in results if result["ability_v"] == ability]
        complete = sum(result["full_session"] for result in scenarios)
        by_ability[f"V{ability}"] = {
            "scenarios": len(scenarios),
            "full_sessions": complete,
            "full_session_rate": complete / len(scenarios) if scenarios else None,
            "total_role_shortages": {role: sum(result["roles"][role]["shortage"] for result in scenarios) for role in ROLES},
        }
    full_sessions = sum(result["full_session"] for result in results)
    return {
        "snapshotAt": snapshot["snapshotAt"],
        "evaluation": "offline_constructive_session_feasibility_not_outcome_validation",
        "parameters": {
            "ability_scenarios_v": ABILITIES,
            "roles": ROLES,
            "quality_min": 4,
            "ascensionist_count_min": 5,
            "setter_cap": 2,
            "grade_scale": "supplied raw V mapping shared across boards; no MoonBoard or other cross-board shift",
            "selection": "scarcity-first roles, production Crowd score within roles; no quota relaxation",
            "physical_gates": "shared playlists.candidates common-gates session variant",
            "baseline": "recomputed Crowd Favorites top12, independent of ability; not stored playlist membership",
        },
        "limitations": [
            "Fixed role quotas are exploratory product scenarios, not validated training prescriptions.",
            "Full sessions prove an assignment exists; greedy shortages are not proof that no feasible assignment exists.",
            "No user preferences, prior sends, fatigue, movement styles or actual session outcomes are modeled.",
            "Unknown grades are excluded from composition; baseline unknown grades remain in its denominator.",
            "Only exact known fingerprints deduplicate; unknown setters are treated as separate items.",
            "Cohorts without set_ids do not enforce hold-set compatibility, matching the shared candidate contract.",
            "Crowd ranking inputs are a current snapshot and cannot establish temporal or causal recommendation improvement.",
            "Crowd is a hypothetical comparator for cohorts whose generated variants omit Crowd Favorites.",
            "Python UUID ties may differ from PostgreSQL collation; empirical snapshot parity is not a universal ordering guarantee.",
        ],
        "summary": {
            "scenarios": len(results),
            "full_sessions": full_sessions,
            "full_session_rate": full_sessions / len(results) if results else None,
            "by_ability": by_ability,
        },
        "results": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--grades", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    with args.input.open(encoding="utf-8") as source:
        snapshot = json.load(source)
    with args.grades.open(encoding="utf-8") as source:
        grades = json.load(source)
    report = run(snapshot, grades)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8") as destination:
        json.dump(report, destination, indent=2, allow_nan=False)
        destination.write("\n")


if __name__ == "__main__":
    main()
