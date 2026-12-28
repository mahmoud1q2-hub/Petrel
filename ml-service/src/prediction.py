"""Inference from trusted Smart CMMS artifacts."""
import hashlib
import json
from .pump import decide, rolling_z
import pickle
from datetime import datetime
from pathlib import Path
from typing import Any, Dict

import numpy as np
from sklearn.ensemble import ExtraTreesClassifier, RandomForestClassifier, IsolationForest

DEFAULT_DIR = Path(__file__).resolve().parents[1] / "models" / "artifacts"
ARTIFACTS = {
    "engine": ("engine_model_extrastrees.pkl", ExtraTreesClassifier),
    "pump": ("pump_model_random_forest.pkl", RandomForestClassifier),
    "compressor": ("compressor_anomaly_isolation_forest.pkl", IsolationForest),
}


class ModelLoader:
    def __init__(self, artifacts_dir=DEFAULT_DIR):
        self.artifacts_dir = Path(artifacts_dir)
        self.models = {}
        self.metadata = {}

    def load_all(self):
        if self.models:
            return
        models, metadata = {}, {}
        for key, (filename, expected) in ARTIFACTS.items():
            with (self.artifacts_dir / filename).open("rb") as stream:
                bundle = pickle.load(stream)
            model = bundle.pop("model")
            names = bundle["feature_names"]
            if not isinstance(model, expected):
                raise TypeError(f"Unexpected estimator in {filename}")
            if len(names) != model.n_features_in_ or len(set(names)) != len(names):
                raise ValueError(f"Invalid feature schema in {filename}")
            models[key] = model
            metadata[key] = dict(bundle, feature_count=len(names), artifact=filename)
            if key == "compressor":
                metadata[key]["contamination"] = model.contamination
        self.models, self.metadata = models, metadata


class SMMSPredictor:
    def __init__(self, model_dir=DEFAULT_DIR, *, pump_candidate=False):
        self.model_loader = ModelLoader(model_dir)
        self.model_loader.load_all()
        self.models = self.model_loader.models

        self.pump_rule = None
        if pump_candidate:
            directory = self.model_loader.artifacts_dir
            report = json.loads((directory / "pump_candidate.json").read_text(encoding="utf8"))
            digest = hashlib.sha256((directory / ARTIFACTS["pump"][0]).read_bytes()).hexdigest()
            if digest != report["baseline_sha256"]:
                raise ValueError("Pump candidate does not match this baseline")
            self.pump_rule = report["selected"]

    def _sample(self, key, data, window=1):
        """Use the most recent row of a chronological sensor sequence."""
        names = self.model_loader.metadata[key]["feature_names"]
        if isinstance(data, dict):
            data = [data[name] for name in names]
        elif hasattr(data, "columns"):
            data = data[names]
        rows = np.atleast_2d(np.asarray(data, dtype=float))
        if rows.ndim != 2 or not len(rows) or rows.shape[1] != len(names):
            raise ValueError(f"{key} requires {len(names)} features per reading")
        if not np.isfinite(rows[-1]).all():
            raise ValueError("Sensor readings must be finite")
        return rows[-window:]

    def predict_engine(self, sensor_data):
        model = self.models["engine"]
        risk = float(model.predict_proba(self._sample("engine", sensor_data))[0, 1])
        return {
            "equipment_type": "engine",
            "prediction": "near_failure" if risk > 0.5 else "normal",
            "risk_score": risk,
            "failure_type": "critical" if risk > 0.5 else "normal",
            "model_used": "ExtraTrees",
            "timestamp": datetime.now().isoformat()
        }

    def predict_pump(self, sensor_data):
        """Pass consecutive 1 Hz readings from one pump, oldest first."""
        rule = self.pump_rule
        window = rule["window"] if rule else 1
        rows = self._sample("pump", sensor_data, window)
        model = self.models["pump"]
        model_name = "RandomForest"
        if rule and len(rows) == window:
            col = self.model_loader.metadata["pump"]["feature_names"].index(rule["feature"])
            mean = rolling_z(rows[:, col], window)[-1:]
            prediction = decide(model.predict_proba(rows[-1:]), mean, rule["threshold"])[0]
            model_name = "RandomForest+VibrationZ"
        else:
            prediction = model.predict(rows[-1:])[0]

        # Map prediction to severity
        severity_map = {
            0: "NORMAL",
            1: "EARLY_FAULT",
            2: "MODERATE_FAULT",
            3: "SEVERE_FAULT",
            4: "CRITICAL_FAILURE"
        }
        severity = severity_map.get(int(prediction), "UNKNOWN")

        # Risk score based on severity
        risk_scores = {
            0: 0.1,
            1: 0.3,
            2: 0.5,
            3: 0.7,
            4: 0.9
        }
        risk_score = risk_scores.get(int(prediction), 0.1)

        # Generate recommendations based on severity
        recommendations = {
            0: {"action": "Continue normal operations", "urgency": "low", "timeline_hours": None},
            1: {"action": "Increase monitoring frequency", "urgency": "medium", "timeline_hours": 48},
            2: {"action": "Schedule maintenance within 1-2 weeks", "urgency": "high", "timeline_hours": 24},
            3: {"action": "Immediate maintenance required", "urgency": "critical", "timeline_hours": 4},
            4: {"action": "Emergency maintenance - shutdown required", "urgency": "emergency", "timeline_hours": 1}
        }

        rec = recommendations.get(int(prediction), recommendations[0])

        return {
            "equipment_type": "pump",
            "prediction": f"Failure stage {int(prediction)}",
            "failure_stage": int(prediction),
            "severity": severity,
            "risk_score": float(risk_score),
            "recommended_action": rec["action"],
            "urgency": rec["urgency"],
            "timeline_hours": rec["timeline_hours"],
            "model_used": model_name,
            "timestamp": datetime.now().isoformat()
        }

    def detect_compressor_anomaly(self, sensor_data):
        model = self.models["compressor"]
        sensor_data = self._sample("compressor", sensor_data)
        # Get anomaly score (decision function gives lower values for anomalies)
        anomaly_score = float(model.decision_function(sensor_data)[0])
        is_anomaly = int(model.predict(sensor_data)[0]) == -1

        # Normalize score to 0-1 range
        # IsolationForest decision_function: lower = more anomalous
        # Typical range: around -0.5 to -5 for anomalies, 0 to 1 for normal
        normalized_score = float(np.clip(-anomaly_score, 0, 1))

        risk_level = "anomaly" if is_anomaly else "normal"

        return {
            "equipment_type": "compressor",
            "is_anomaly": bool(is_anomaly),
            "anomaly_score": float(anomaly_score),
            "normalized_risk": float(normalized_score),
            "risk_level": risk_level,
            "model_used": "IsolationForest",
            "timestamp": datetime.now().isoformat()
        }

    def predict_equipment(
        self,
        equipment_type: str,
        sensor_data: np.ndarray,
        equipment_id: str = "unknown"
    ) -> Dict[str, Any]:
        """Make prediction for any equipment type."""
        equipment_type = equipment_type.lower()

        handlers = {"engine": self.predict_engine, "engines": self.predict_engine,
                    "pump": self.predict_pump, "compressor": self.detect_compressor_anomaly}
        if equipment_type not in handlers:
            return {"error": f"Unknown equipment type: {equipment_type}"}
        return dict(handlers[equipment_type](sensor_data), equipment_id=equipment_id)


def main():
    """Test prediction functionality."""
    predictor = SMMSPredictor()

    # Test with random data
    print("Testing predictions...\n")

    # Engine test
    eng_data = np.random.randn(1, 24)
    eng_result = predictor.predict_equipment("engine", eng_data, "engine_001")
    print("Engine prediction:", json.dumps(eng_result, indent=2))

    # Pump test
    pump_data = np.random.randn(1, 26)
    pump_result = predictor.predict_equipment("pump", pump_data, "pump_001")
    print("\nPump prediction:", json.dumps(pump_result, indent=2))

    # Compressor test
    comp_data = np.random.randn(1, 15)
    comp_result = predictor.predict_equipment("compressor", comp_data, "comp_001")
    print("\nCompressor prediction:", json.dumps(comp_result, indent=2))


if __name__ == "__main__":
    main()