"""Deterministic, dependency-free driving-session analytics JSON worker."""

import json
import math
import sys
from collections import Counter


def number(value, default=0.0):
    try:
        result = float(value)
        return result if math.isfinite(result) else default
    except (TypeError, ValueError):
        return default


def analyze(payload):
    payload = payload if isinstance(payload, dict) else {}
    distance = max(0.0, number(payload.get("distanceKm")))
    total = max(0.0, number(payload.get("totalDistanceKm")))
    percent = min(100.0, distance / total * 100.0) if total > 0 else None
    checkpoints = [10, 25, 50, 75, 90, 100]
    reached = [value for value in checkpoints if percent is not None and percent >= value]
    next_checkpoint = next((value for value in checkpoints if percent is None or percent < value), None)

    clashes = payload.get("clashes", [])
    clashes = clashes[:128] if isinstance(clashes, list) else []
    clash_types = Counter()
    clash_weight = 0.0
    for item in clashes:
        item = item if isinstance(item, dict) else {}
        kind = str(item.get("kind", "traffic_conflict"))[:40]
        severity = min(1.0, max(0.0, number(item.get("severity"), 0.25)))
        clash_types[kind] += 1
        clash_weight += severity

    claims = payload.get("reasoningClaims", [])
    claims = claims[:128] if isinstance(claims, list) else []
    fallacy_types = Counter()
    tagged_claims = 0
    for claim in claims:
        claim = claim if isinstance(claim, dict) else {}
        tags = claim.get("fallacyTags", [])
        tags = tags[:12] if isinstance(tags, list) else []
        clean_tags = {str(tag).strip().lower()[:40] for tag in tags if str(tag).strip()}
        if clean_tags:
            tagged_claims += 1
            fallacy_types.update(clean_tags)

    telemetry = payload.get("telemetry", {})
    telemetry = telemetry if isinstance(telemetry, dict) else {}
    collisions = max(0, int(number(telemetry["collisionCount"]))) if telemetry.get("collisionCount") is not None else None
    near_misses = max(0, int(number(telemetry["nearMissCount"]))) if telemetry.get("nearMissCount") is not None else None
    speeding_seconds = max(0.0, number(telemetry["speedingSeconds"])) if telemetry.get("speedingSeconds") is not None else None
    risk_score = min(100.0, (collisions or 0) * 28.0 + (near_misses or 0) * 12.0 + min(40.0, (speeding_seconds or 0.0) * 0.4) + clash_weight * 8.0)

    return {
        "progress": {
            "distanceKm": round(distance, 2),
            "totalDistanceKm": round(total, 2),
            "percent": round(percent, 1) if percent is not None else None,
            "milestonesReachedPct": reached,
            "nextMilestonePct": next_checkpoint,
        },
        "clashes": {
            "count": len(clashes),
            "weightedSeverity": round(clash_weight, 2),
            "byType": dict(sorted(clash_types.items())),
        },
        "fallacies": {
            "claimsEvaluated": len(claims),
            "taggedClaims": tagged_claims,
            "ratePct": round(tagged_claims / len(claims) * 100.0, 1) if claims else None,
            "byType": dict(sorted(fallacy_types.items())),
        },
        "driving": {
            "collisionCount": collisions,
            "nearMissCount": near_misses,
            "speedingSeconds": round(speeding_seconds, 1) if speeding_seconds is not None else None,
            "riskScore": round(risk_score, 1),
        },
    }


def main():
    raw = sys.stdin.read(65537)
    if len(raw) > 65536:
        raise ValueError("input too large")
    payload = json.loads(raw or "{}")
    sys.stdout.write(json.dumps(analyze(payload), separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.stdout.write("{}")
