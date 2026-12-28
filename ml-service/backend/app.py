"""Smart CMMS equipment registry and prediction history."""
from contextlib import closing
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import secrets
import sqlite3
from typing import Annotated
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query
from fastapi.security import APIKeyHeader
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from . import maintenance
from src.api import Machine, Prediction, Reading

HOME = Path(__file__).resolve().parents[1] / ".cmms"
HEADER = APIKeyHeader(name="X-API-Key", auto_error=False)
EquipmentId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,100}$")]


class Equipment(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    equipment_id: EquipmentId
    equipment_type: Machine
    name: str = Field(min_length=1, max_length=160)


class Input(Reading):
    equipment_id: EquipmentId


class Inputs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[Input] = Field(min_length=1, max_length=100)


class Record(BaseModel):
    id: int
    saved_at: datetime
    reading: Input
    prediction: Prediction
    recommendation: maintenance.Advice | None = None


def create_app(db=None, key=None, ml_url=None):
    if db is None:
        HOME.mkdir(exist_ok=True)
        db = HOME / "cmms.sqlite3"
    if key is None:
        key = os.getenv("CMMS_API_KEY")
        if not key:
            file = HOME / "api.key"
            if not file.exists():
                with file.open("x", encoding="ascii") as stream:
                    stream.write(secrets.token_urlsafe(32))
            key = file.read_text(encoding="ascii").strip()
    if not key or not key.isascii():
        raise ValueError("A nonempty ASCII CMMS key is required")
    base = (ml_url or os.getenv("CMMS_ML_URL", "http://127.0.0.1:8000")).rstrip("/")
    app = FastAPI(title="Smart CMMS Backend", version="1.1.0")

    def connect():
        con = sqlite3.connect(db, timeout=10)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys=ON")
        return con

    with closing(connect()) as con:
        con.executescript("""
        CREATE TABLE IF NOT EXISTS equipment (
            equipment_id TEXT PRIMARY KEY, equipment_type TEXT NOT NULL, name TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS predictions (
            id INTEGER PRIMARY KEY, equipment_id TEXT NOT NULL REFERENCES equipment,
            saved_at TEXT NOT NULL, reading TEXT NOT NULL, prediction TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS equipment_history ON predictions(equipment_id,id);
        """)

        maintenance.initialize(con)

    def auth(token: str | None = Depends(HEADER)):
        if not token or not secrets.compare_digest(token.encode(), key.encode()):
            raise HTTPException(401, "Invalid or missing API key")

    api = APIRouter(prefix="/api", dependencies=[Depends(auth)])

    def ml(path, payload=None):
        body = None if payload is None else json.dumps(payload).encode()
        request = Request(base + path, body, {"Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=20) as response:
                return json.load(response)
        except HTTPError as exc:
            with exc:
                if exc.code in (409, 422):
                    raise HTTPException(exc.code, json.load(exc)["detail"]) from exc
                raise HTTPException(502, "ML request failed") from exc
        except TimeoutError as exc:
            raise HTTPException(504, "Prediction timed out") from exc
        except (URLError, OSError) as exc:
            raise HTTPException(503, "ML service unavailable") from exc
        except ValueError as exc:
            raise HTTPException(502, "Malformed ML response") from exc

    @app.get("/health")
    def health():
        with closing(connect()) as con:
            con.execute("SELECT COUNT(*) FROM equipment").fetchone()
        return {"database": "ready", "ml": ml("/health")}

    @api.get("/models")
    def models():
        return ml("/models")

    @api.post("/equipment", status_code=201)
    def register(asset: Equipment) -> Equipment:
        try:
            with closing(connect()) as con, con:
                con.execute("INSERT INTO equipment VALUES (?,?,?)",
                            (asset.equipment_id, asset.equipment_type, asset.name))
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, "Equipment already registered") from exc
        return asset

    @api.get("/equipment")
    def equipment() -> list[Equipment]:
        with closing(connect()) as con:
            return [Equipment(**row) for row in con.execute("SELECT * FROM equipment ORDER BY equipment_id")]

    def lookup(con, eid):
        row = con.execute("SELECT equipment_type FROM equipment WHERE equipment_id=?", (eid,)).fetchone()
        if not row:
            raise HTTPException(404, f"Unknown equipment: {eid}")
        return row[0]

    def score(items):
        with closing(connect()) as con:
            payload = [dict(item.model_dump(mode="json"), equipment_type=lookup(con, item.equipment_id))
                       for item in items]
            raw = ml("/batch-predict", {"items": payload})
            try:
                results = TypeAdapter(list[Prediction]).validate_python(raw)
            except ValidationError as exc:
                raise HTTPException(502, "Invalid ML predictions") from exc
            if len(results) != len(items) or any(
                r.equipment_id != p["equipment_id"] or r.equipment_type != p["equipment_type"]
                for r, p in zip(results, payload)
            ):
                raise HTTPException(502, "ML response did not match request")
            records = []
            with con:
                for item, result in zip(items, results):
                    now = datetime.now(timezone.utc)
                    cursor = con.execute(
                        "INSERT INTO predictions(equipment_id,saved_at,reading,prediction) VALUES (?,?,?,?)",
                        (item.equipment_id, now.isoformat(), item.model_dump_json(), result.model_dump_json()))
                    advice = maintenance.record(con, cursor.lastrowid, result, now)
                    records.append(Record(id=cursor.lastrowid, saved_at=now, reading=item,
                                          prediction=result, recommendation=advice))
            return records

    @api.post("/predictions", status_code=201)
    def predict(item: Input) -> Record:
        return score([item])[0]

    @api.post("/predictions/batch", status_code=201)
    def batch(body: Inputs) -> list[Record]:
        return score(body.items)

    @api.get("/equipment/{equipment_id}/predictions")
    def history(equipment_id: EquipmentId, limit: int = Query(50, ge=1, le=100),
                before_id: int | None = Query(None, ge=1)) -> list[Record]:
        with closing(connect()) as con:
            lookup(con, equipment_id)
            rows = con.execute("""SELECT * FROM predictions WHERE equipment_id=?
                AND (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?""",
                (equipment_id, before_id, before_id, limit))
            return [Record(id=r["id"], saved_at=r["saved_at"], reading=json.loads(r["reading"]),
                           prediction=json.loads(r["prediction"]),
                           recommendation=maintenance.saved_advice(con, r["id"])) for r in rows]

    maintenance.routes(api, connect)
    app.include_router(api)
    return app
