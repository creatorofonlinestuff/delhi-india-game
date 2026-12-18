import unittest

from analytics import analyze


class AnalyticsTests(unittest.TestCase):
    def test_progress_checkpoints_and_remaining_stage(self):
        result = analyze({"distanceKm": 126, "totalDistanceKm": 400})
        self.assertEqual(result["progress"]["percent"], 31.5)
        self.assertEqual(result["progress"]["milestonesReachedPct"], [10, 25])
        self.assertEqual(result["progress"]["nextMilestonePct"], 50)

    def test_clashes_fallacies_and_risk_are_bounded_and_counted(self):
        result = analyze({
            "distanceKm": 10,
            "totalDistanceKm": 20,
            "clashes": [{"kind": "traffic", "severity": 0.7}, {"kind": "traffic", "severity": 3}],
            "reasoningClaims": [{"fallacyTags": ["hasty_generalization"]}, {"fallacyTags": []}],
            "telemetry": {"collisionCount": 1, "nearMissCount": 2, "speedingSeconds": 20},
        })
        self.assertEqual(result["clashes"]["count"], 2)
        self.assertEqual(result["clashes"]["weightedSeverity"], 1.7)
        self.assertEqual(result["fallacies"]["ratePct"], 50.0)
        self.assertEqual(result["fallacies"]["byType"]["hasty_generalization"], 1)
        self.assertGreater(result["driving"]["riskScore"], 0)

    def test_empty_and_non_finite_inputs_do_not_create_false_labels(self):
        result = analyze({"distanceKm": float("nan"), "totalDistanceKm": 0})
        self.assertIsNone(result["progress"]["percent"])
        self.assertIsNone(result["fallacies"]["ratePct"])
        self.assertEqual(result["clashes"]["count"], 0)


if __name__ == "__main__":
    unittest.main()
