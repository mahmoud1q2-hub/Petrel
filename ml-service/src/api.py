"""Local Smart CMMS inference API. Run one worker for per-pump history."""
from collections import OrderedDict
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from hashlib import sha256
import os
from threading import Lock
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints
import sklearn

from .prediction import DEFAULT_DIR
from .service import SmartCMMSMLService

Machine = Literal["engine", "pump", "compressor"]
Number = Annotated[float, Field(strict=True, allow_inf_nan=False, ge=-3e38, le=3e38)]


class Reading(BaseModel):
    model_config = ConfigDict(extra="forbid")
    equipment_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
    sensor_data: list[Number] | dict[str, Number] = Field(description="One row in /models order or exact feature names.")
    observed_at: AwareDatetime | None = Field(None, description="Required for candidate pumps. Send at 1 Hz.")


class Item(Reading):
    equipment_type: Machine


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[Item] = Field(min_length=1, max_length=100)


class Result(BaseModel):
    equipment_type: Machine
    equipment_id: str
    model_used: str
    model_version: str
    timestamp: datetime


class Engine(Result):
    equipment_type: Literal["engine"]
    prediction: str
    risk_score: float
    failure_type: str


class Pump(Result):
    equipment_type: Literal["pump"]
    prediction: str
    failure_stage: int
    severity: str
    risk_score: float
    recommended_action: str
    urgency: str
    timeline_hours: int | None
    history_count: int


class Compressor(Result):
    equipment_type: Literal["compressor"]
    is_anomaly: bool
    anomaly_score: float
    normalized_risk: float
    risk_level: str


Prediction = Annotated[Engine | Pump | Compressor, Field(discriminator="equipment_type")]


class Runtime:
    def __init__(self, candidate):
        if sklearn.__version__ != "1.6.1":
            raise RuntimeError("Install requirements-api.txt to match the saved models")
        self.service = SmartCMMSMLService(pump_candidate=candidate)
        self.rule = self.service.predictor.pump_rule
        self.lock = Lock()
        self.history = OrderedDict()
        self.catalog = {}
        for key, info in self.service.predictor.model_loader.metadata.items():
            digest = sha256((DEFAULT_DIR / info["artifact"]).read_bytes()).hexdigest()
            self.catalog[key] = dict(version=digest, features=info["feature_names"],
                                     trained_at=info["training_date"],
                                     estimator=type(self.service.models[key]).__name__)
        if self.rule:
            self.catalog["pump"]["candidate_version"] = sha256(
                (DEFAULT_DIR / "pump_candidate.json").read_bytes()).hexdigest()
            self.catalog["pump"]["window"] = self.rule["window"]

    def run(self, items):
        # Commit history only when every item succeeds, including within a batch.
        with self.lock:
            history = self.history.copy()
            results = []
            for i, item in enumerate(items):
                key, eid = item.equipment_type, item.equipment_id
                spec = self.catalog[key]
                names = spec["features"]
                row = item.sensor_data
                if isinstance(row, dict):
                    if set(row) != set(names):
                        raise HTTPException(422, f"Item {i}: use exact {key} feature names from /models")
                    row = [row[name] for name in names]
                if len(row) != len(names):
                    raise HTTPException(422, f"Item {i}: {key} requires {len(names)} values")
                rows = [row]
                if key == "pump" and self.rule:
                    at = item.observed_at
                    if at is None:
                        raise HTTPException(422, f"Item {i}: candidate requires observed_at")
                    if eid in history:
                        last, previous = history.pop(eid)
                        if at <= last:
                            raise HTTPException(409, f"Item {i}: duplicate or out-of-order pump reading")
                        if at - last == timedelta(seconds=1):
                            rows = (previous + rows)[-self.rule["window"]:]
                    history[eid] = (at, rows)
                    if len(history) > 1024:
                        history.popitem(last=False)
                result = self.service.predict_equipment(key, rows, eid)
                result["model_version"] = spec["version"]
                if key == "pump":
                    result["history_count"] = len(rows)
                    if self.rule and len(rows) == self.rule["window"]:
                        result["model_version"] = spec["candidate_version"]
                results.append(result)
            self.history = history
            return results


def create_app(pump_candidate=False):
    @asynccontextmanager
    async def lifespan(app):
        app.state.runtime = Runtime(pump_candidate)
        yield

    app = FastAPI(title="Smart CMMS Prediction Service", version="1.0.0", lifespan=lifespan)

    @app.get("/health")
    def health(request: Request):
        return {"status": "ready", "models": list(request.app.state.runtime.catalog),
                "pump_candidate": pump_candidate}

    @app.get("/models")
    def models(request: Request):
        """Feature order and SHA-256 versions of loaded artifacts."""
        return request.app.state.runtime.catalog

    @app.post("/predict", response_model=Prediction)
    def predict(item: Item, request: Request):
        return request.app.state.runtime.run([item])[0]

    @app.post("/predict/{equipment_type}", response_model=Prediction)
    def predict_machine(equipment_type: Machine, reading: Reading, request: Request):
        item = Item(equipment_type=equipment_type, **reading.model_dump())
        return request.app.state.runtime.run([item])[0]

    @app.post("/batch-predict", response_model=list[Prediction])
    def batch(body: Batch, request: Request):
        """Score up to 100 mixed readings in order."""
        return request.app.state.runtime.run(body.items)

    return app


app = create_app(os.getenv("CMMS_PUMP_CANDIDATE") == "1")
