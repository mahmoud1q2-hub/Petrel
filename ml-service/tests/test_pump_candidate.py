import unittest
import numpy as np
from src.service import SmartCMMSMLService
from src.pump import rolling_z


class PumpCandidateTests(unittest.TestCase):
    def setUp(self):
        self.service = SmartCMMSMLService(pump_candidate=True)
        names = self.service.predictor.model_loader.metadata["pump"]["feature_names"]
        self.rows = np.zeros((5, len(names)))
        self.z = names.index("Vibration_Z")

    def predict(self, rows):
        return self.service.predict_equipment("pump", rows, "pump1")

    def test_warmup_preserves_baseline(self):
        self.rows[:, self.z] = 2
        result = self.predict(self.rows[:4])
        self.assertEqual(result["model_used"], "RandomForest")
        self.assertEqual(result["failure_stage"], self.service.models["pump"].predict(self.rows[-1:])[0])

    def test_history_changes_decision(self):
        self.rows[:, self.z] = 1.5
        self.assertEqual(self.predict(self.rows)["failure_stage"], 4)
        self.rows[:-1, self.z] = .6
        self.assertNotEqual(self.predict(self.rows)["failure_stage"], 4)

    def test_no_future_samples(self):
        z = np.arange(10.)
        self.assertEqual(rolling_z(z, 5)[4], 2.)
        self.assertTrue(np.isnan(rolling_z(z, 5)[:4]).all())
