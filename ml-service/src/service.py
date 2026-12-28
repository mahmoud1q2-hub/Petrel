"""Smart CMMS ML Integration Service.

Provides REST API and async processing for predictive maintenance models.
"""

import json
import uuid
from datetime import datetime
from typing import Dict, List, Optional, Any
from .prediction import DEFAULT_DIR, SMMSPredictor
import numpy as np
from concurrent.futures import ThreadPoolExecutor


class SmartCMMSMLService:
    """ML Inference Engine for Smart CMMS."""

    def __init__(self, data_dir: str = "data", *, model_dir=DEFAULT_DIR, pump_candidate=False):
        self.data_dir = data_dir  # Legacy argument, inference requires no datasets.
        self.predictions_db = []
        self.predictor = SMMSPredictor(model_dir, pump_candidate=pump_candidate)
        self.models = self.predictor.models

    def predict_equipment(self, equipment_type, sensor_data, equipment_id):
        return self.predictor.predict_equipment(equipment_type, sensor_data, equipment_id)

    def batch_predict(
        self,
        equipment_type: str,
        sensor_sequences: List[np.ndarray],
        equipment_ids: List[str]
    ) -> List[Dict[str, Any]]:
        """Batch prediction for multiple equipment."""
        results = []
        for seq, eid in zip(sensor_sequences, equipment_ids):
            result = self.predict_equipment(equipment_type, seq, eid)
            results.append(result)
        return results

    def store_prediction(self, prediction: Dict[str, Any]) -> str:
        """Store prediction in database."""
        pred_id = str(uuid.uuid4())
        prediction['id'] = pred_id
        prediction['stored_at'] = datetime.now().isoformat()
        self.predictions_db.append(prediction)
        return pred_id

    def get_predictions(
        self,
        equipment_id: Optional[str] = None,
        limit: int = 100
    ) -> List[Dict[str, Any]]:
        """Get stored predictions."""
        if equipment_id:
            filtered = [p for p in self.predictions_db if p.get('equipment_id') == equipment_id]
        else:
            filtered = self.predictions_db
        return filtered[-limit:]


class PredictionScheduler:
    """Schedule and manage prediction jobs."""

    def __init__(self, service: SmartCMMSMLService):
        self.service = service
        self.executor = ThreadPoolExecutor(max_workers=4)
        self.scheduled_jobs = []

    def schedule_prediction(
        self,
        equipment_type: str,
        sensor_data: np.ndarray,
        equipment_id: str,
        callback: Optional[callable] = None
    ) -> str:
        """Schedule a prediction job."""
        job_id = str(uuid.uuid4())

        def job():
            result = self.service.predict_equipment(equipment_type, sensor_data, equipment_id)
            pred_id = self.service.store_prediction(result)

            if callback:
                callback(pred_id, result)
            return pred_id, result

        future = self.executor.submit(job)
        self.scheduled_jobs.append({'job_id': job_id, 'future': future})

        return job_id

    def get_pending_jobs(self) -> List[str]:
        """Get IDs of pending jobs."""
        return [j['job_id'] for j in self.scheduled_jobs if not j['future'].done()]

    def cancel_job(self, job_id: str) -> bool:
        """Cancel a scheduled job."""
        for job in self.scheduled_jobs:
            if job['job_id'] == job_id:
                job['future'].cancel()
                return True
        return False


class SmartCMMSAPI:
    """Simple HTTP API for Smart CMMS ML Service."""

    def __init__(self, service: SmartCMMSMLService):
        self.service = service
        self.scheduler = PredictionScheduler(service)

    def handle_post(self, path: str, body: Dict[str, Any]) -> Dict[str, Any]:
        """Handle POST requests for predictions."""
        if path == '/predict':
            return self._handle_predict(body)
        elif path == '/batch-predict':
            return self._handle_batch_predict(body)
        elif path == '/predictions':
            return self._handle_get_predictions(body)
        else:
            return {"error": f"Unknown endpoint: {path}"}

    def _handle_predict(self, body: Dict[str, Any]) -> Dict[str, Any]:
        """Handle single prediction request."""
        equipment_type = body.get('equipment_type', 'pump')
        sensor_data = np.array(body.get('sensor_data', []))
        equipment_id = body.get('equipment_id', 'unknown')

        if sensor_data.ndim == 1:
            sensor_data = sensor_data.reshape(1, -1)

        result = self.service.predict_equipment(equipment_type, sensor_data, equipment_id)
        pred_id = self.service.store_prediction(result)

        return {"id": pred_id, "result": result}

    def _handle_batch_predict(self, body: Dict[str, Any]) -> Dict[str, Any]:
        """Handle batch prediction request."""
        equipment_type = body.get('equipment_type', 'pump')
        sensor_sequences = [np.array(s) for s in body.get('sensor_data', [])]
        equipment_ids = body.get('equipment_ids', [])

        results = self.service.batch_predict(equipment_type, sensor_sequences, equipment_ids)
        return {"results": results}

    def _handle_get_predictions(self, body: Dict[str, Any]) -> Dict[str, Any]:
        """Handle get predictions request."""
        equipment_id = body.get('equipment_id')
        limit = body.get('limit', 100)
        predictions = self.service.get_predictions(equipment_id, limit)
        return {"predictions": predictions}


# Global service instance
_service = None


def get_service(data_dir: str = "data") -> SmartCMMSMLService:
    """Get or create global service instance."""
    global _service
    if _service is None:
        _service = SmartCMMSMLService(data_dir)
    return _service


def get_api() -> SmartCMMSAPI:
    """Get API handler instance."""
    return SmartCMMSAPI(get_service())