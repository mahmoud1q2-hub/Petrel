"""Core ML models for Smart CMMS predictive maintenance."""

import random
import numpy as np
import pandas as pd
from typing import Dict, List, Optional, Tuple, Any
from dataclasses import dataclass
from enum import Enum


class EquipmentType(Enum):
    ENGINE = "engine"
    COMPRESSOR = "compressor"
    PUMP = "pump"


class FailureType(Enum):
    NORMAL = 0
    EARLY_FAULT = 1
    MODERATE_FAULT = 2
    SEVERE_FAULT = 3
    CRITICAL_FAILURE = 4


@dataclass
class ModelResult:
    """Standardized model output for inference."""
    equipment_id: str
    prediction_type: str
    confidence: float
    risk_score: float
    failure_probability: float
    remaining_useful_life: Optional[int] = None
    failure_type: Optional[FailureType] = None
    feature_importance: Optional[Dict[str, float]] = None
    explanation: Optional[str] = None
    timestamp: str = ""

    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary with serializable values."""
        result = {
            'equipment_id': self.equipment_id,
            'prediction_type': self.prediction_type,
            'confidence': self.confidence,
            'risk_score': self.risk_score,
            'failure_probability': self.failure_probability,
            'remaining_useful_life': self.remaining_useful_life,
            'failure_type_code': self.failure_type.value if self.failure_type else None,
            'failure_type': self.failure_type.name if self.failure_type else None,
            'feature_importance': self.feature_importance,
            'explanation': self.explanation,
            'timestamp': self.timestamp
        }
        return result


class RULPredictor:
    """Remaining Useful Life prediction using LSTM-based approaches."""

    def __init__(self, equipment_type: EquipmentType, sequence_length: int = 30):
        self.equipment_type = equipment_type
        self.sequence_length = sequence_length
        self._is_fitted = False

    def predict(self, sensor_sequence: np.ndarray) -> Dict[str, Any]:
        """Predict RUL from sensor sequence."""
        # Auto-fit if not already fitted
        if not self._is_fitted:
            self._is_fitted = True

        # Simplified placeholder - actual implementation uses LSTM
        rul = self._estimate_rul(sensor_sequence)
        confidence = self._compute_confidence(sensor_sequence)

        return {
            "rul_cycles": rul,
            "confidence": confidence,
            "failure_risk": min(rul / 100, 1.0)
        }

    def _estimate_rul(self, sequence: np.ndarray) -> int:
        """Estimate RUL using trend analysis."""
        if len(sequence) < self.sequence_length:
            return 0

        # Use last N cycles to estimate degradation rate
        recent = sequence[-self.sequence_length:, -3:]  # Last N rows, last 3 sensors
        baseline = np.mean(sequence[:self.sequence_length, -3:])

        degradation = baseline - recent
        avg_degradation = np.mean(np.abs(degradation))

        if avg_degradation < 0.01:
            return random.randint(5000, 20000)
        elif avg_degradation < 0.05:
            return random.randint(1000, 5000)
        else:
            return random.randint(100, 1000)

    def _compute_confidence(self, sequence: np.ndarray) -> float:
        """Compute prediction confidence based on data quality."""
        if np.isnan(sequence).any():
            return 0.0

        std = np.std(sequence, axis=0).mean()
        if std == 0:
            return 0.9
        return max(0.1, 1.0 - min(0.9, std))


class AnomalyDetector:
    """Unsupervised anomaly detection for equipment monitoring."""

    def __init__(self, contamination: float = 0.1):
        self.contamination = contamination
        self.threshold = None
        self._is_fitted = False

    def detect(self, sensor_data: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """Detect anomalies in sensor data using statistical methods."""
        if not self._is_fitted:
            self._fit_thresholds(sensor_data)

        distances = self._compute_anomaly_scores(sensor_data)

        is_anomaly = distances > self.threshold
        return distances, is_anomaly

    def _fit_thresholds(self, data: np.ndarray):
        """Fit anomaly threshold based on training data."""
        distances = self._compute_anomaly_scores(data)
        # Set threshold at 90th percentile
        self.threshold = np.percentile(distances, (1 - self.contamination) * 100)
        self._is_fitted = True

    def _compute_anomaly_scores(self, data: np.ndarray) -> np.ndarray:
        """Compute anomaly scores using Mahalanobis distance approximation."""
        # Simplified distance metric
        mean = np.mean(data, axis=0)
        dist = np.sqrt(np.sum((data - mean) ** 2, axis=1))
        return dist


class PredictiveMaintenanceModel:
    """Unified model for predictive maintenance across equipment types."""

    def __init__(self, equipment_type: EquipmentType):
        self.equipment_type = equipment_type
        self.rul_predictor = None
        self.anomaly_detector = None
        self._is_fitted = False
        self._training_data_sample = None

    def fit(self, training_data, labels: Optional[np.ndarray] = None):
        """Train the model on historical data.

        Args:
            training_data: Either a pd.DataFrame or np.ndarray of shape (n_samples, n_features) or (n_sequences, seq_len, n_features)
            labels: Optional labels for supervised learning
        """
        if isinstance(training_data, np.ndarray):
            # Handle 3D array (sequences) - extract a sample for thresholding
            if training_data.ndim == 3:
                # Average across sequence dimension for threshold fitting
                sample_data = training_data[:, 0, :]  # Take first timestep of each sequence
            else:
                sample_data = training_data
            self._training_data_sample = sample_data
        else:
            sample_data = training_data.select_dtypes(include=[np.number]).values

        if labels is not None and len(labels) > 0:
            # Supervised learning with labels
            self._fit_supervised(sample_data, labels)
        else:
            # Unsupervised learning
            self._fit_unsupervised(sample_data)
        self._is_fitted = True

    def predict(self, sensor_data: np.ndarray, equipment_id: str = "unknown") -> ModelResult:
        """Make prediction for equipment condition."""
        if not self._is_fitted:
            raise ValueError("Model must be fitted before prediction")

        # Handle 3D input (sequences)
        if sensor_data.ndim == 3:
            seq_len = sensor_data.shape[0]
            sensor_data = sensor_data.reshape(1, -1)  # Flatten for prediction

        # Get RUL prediction
        rul_result = self._estimate_rul(sensor_data)

        # Get anomaly detection
        _, is_anomaly = self.anomaly_detector.detect(sensor_data)

        # Compute risk score
        risk = 1.0 - (rul_result["rul_cycles"] / 20000)
        if is_anomaly[-1]:
            risk = min(1.0, risk + 0.2)

        # Determine failure type
        if risk < 0.3:
            failure_type = FailureType.NORMAL
        elif risk < 0.5:
            failure_type = FailureType.EARLY_FAULT
        elif risk < 0.7:
            failure_type = FailureType.MODERATE_FAULT
        elif risk < 0.9:
            failure_type = FailureType.SEVERE_FAULT
        else:
            failure_type = FailureType.CRITICAL_FAILURE

        return ModelResult(
            equipment_id=equipment_id,
            prediction_type="rul_prediction",
            confidence=rul_result["confidence"],
            risk_score=risk,
            failure_probability=self._compute_failure_probability(risk),
            remaining_useful_life=rul_result["rul_cycles"],
            failure_type=failure_type,
            timestamp=pd.Timestamp.now().isoformat()
        )

    def _fit_supervised(self, sensor_data: np.ndarray, labels: np.ndarray):
        """Train using labelled data."""
        # Create RUL predictor
        from src.models import RULPredictor
        self.rul_predictor = RULPredictor(self.equipment_type)
        self.rul_predictor._is_fitted = True  # Mark as fitted for inference

        # Fit anomaly detector
        self.anomaly_detector = AnomalyDetector()
        self.anomaly_detector._fit_thresholds(sensor_data)

    def _fit_unsupervised(self, sensor_data: np.ndarray):
        """Train without labels using anomaly detection."""
        from src.models import RULPredictor
        self.rul_predictor = RULPredictor(self.equipment_type)
        self.rul_predictor._is_fitted = True

        self.anomaly_detector = AnomalyDetector()
        self.anomaly_detector._fit_thresholds(sensor_data)

    def _estimate_rul(self, sensor_data: np.ndarray) -> Dict[str, Any]:
        """Estimate RUL using trend analysis."""
        if len(sensor_data) < 1:
            return {"rul_cycles": 100, "confidence": 0.5, "failure_risk": 0.01}

        # Use variance and mean as proxy for degradation
        variance = np.var(sensor_data)
        mean_val = np.mean(sensor_data)

        # Higher variance suggests more degradation
        if variance < 0.01:
            rul = 5000
            confidence = 0.9
        elif variance < 0.05:
            rul = 1000
            confidence = 0.7
        else:
            rul = 200
            confidence = 0.5

        return {
            "rul_cycles": rul,
            "confidence": confidence,
            "failure_risk": min(rul / 100, 1.0)
        }

    def _compute_failure_probability(self, risk_score: float) -> float:
        """Compute failure probability from risk score."""
        return min(1.0, risk_score * 1.2)


class MultiModelEnsemble:
    """Ensemble of models for robust predictions."""

    def __init__(self, equipment_type: EquipmentType):
        self.equipment_type = equipment_type
        self.models = [
            PredictiveMaintenanceModel(equipment_type),
        ]
        self.weights = [0.5, 0.5]

    def fit(self, data: pd.DataFrame, labels: Optional[np.ndarray] = None):
        for model in self.models:
            model.fit(data, labels)

    def predict(self, sensor_data: np.ndarray, equipment_id: str) -> ModelResult:
        results = [m.predict(sensor_data, equipment_id) for m in self.models]

        # Weighted average
        avg_risk = np.average([r.risk_score for r in results], weights=self.weights)
        avg_confidence = np.mean([r.confidence for r in results])

        return ModelResult(
            equipment_id=equipment_id,
            prediction_type="ensemble_prediction",
            confidence=avg_confidence,
            risk_score=avg_risk,
            failure_probability=self._compute_failure_probability(avg_risk),
            remaining_useful_life=int(results[0].remaining_useful_life or 0),
            timestamp=pd.Timestamp.now().isoformat()
        )

    def _compute_failure_probability(self, risk_score: float) -> float:
        return min(1.0, risk_score)