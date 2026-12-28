"""Regression tests for the selected models and generated evaluation files."""
import json
import unittest
from unittest.mock import patch

import numpy as np
from sklearn.ensemble import ExtraTreesClassifier, RandomForestClassifier, IsolationForest

from src.prediction import DEFAULT_DIR
from src.service import SmartCMMSMLService


class TestArtifacts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with patch("src.data.load_all_datasets", side_effect=AssertionError("runtime training")):
            cls.service = SmartCMMSMLService("no-training-data")

    def test_selected_estimators(self):
        for key, expected in (("engine", ExtraTreesClassifier), ("pump", RandomForestClassifier),
                              ("compressor", IsolationForest)):
            self.assertIsInstance(self.service.models[key], expected)
        self.assertEqual(self.service.models["pump"].class_weight, "balanced")

    def test_service_matches_saved_models(self):
        for key, model in self.service.models.items():
            rows = np.random.default_rng(42).normal(size=(2, model.n_features_in_))
            result = self.service.predict_equipment(key, rows, "asset1")
            self.assertEqual(result["equipment_id"], "asset1")
            expected = model.predict(rows[-1:])[0]
            if key == "engine":
                self.assertAlmostEqual(result["risk_score"], model.predict_proba(rows[-1:])[0, 1])
                self.assertEqual(result["prediction"] == "near_failure", expected == 1)
            elif key == "pump":
                self.assertEqual(result["failure_stage"], expected)
            else:
                self.assertEqual(result["is_anomaly"], expected == -1)

    def test_invalid_inputs(self):
        with self.assertRaises(ValueError):
            self.service.predict_equipment("pump", [0], "bad")
        self.assertIn("error", self.service.predict_equipment("unknown", [0]*26, "bad"))

    def test_evaluation_matches_artifacts(self):
        metrics = json.loads((DEFAULT_DIR / "metrics.json").read_text())
        metadata = json.loads((DEFAULT_DIR / "metadata.json").read_text())
        for key, bundle in self.service.predictor.model_loader.metadata.items():
            self.assertEqual(metrics[key]["feature_names"], bundle["feature_names"])
            self.assertEqual(metadata[key]["train_samples"], bundle["train_samples"])
            if key != "compressor":
                matrix = np.array(metrics[key]["confusion_matrix"])
                self.assertEqual(matrix.sum(), bundle["test_samples"])
                self.assertAlmostEqual(matrix.trace()/matrix.sum(), metrics[key]["test_accuracy"])
            else:
                self.assertEqual(metrics[key]["eval_size"], bundle["eval_samples"])
