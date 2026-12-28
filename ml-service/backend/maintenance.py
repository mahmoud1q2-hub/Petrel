"""Transactional recommendations, review queue and technician feedback."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
from typing import Annotated, Literal

from fastapi import HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Status = Literal["pending", "assigned", "approved", "in_progress", "completed", "rejected"]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Priority = Literal["routine", "medium", "high", "critical"]
HOURS = {"medium": 24, "high": 4, "critical": 1}


class Thresholds(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)
    engine_min_risk: float = Field(0.5, gt=0, le=1)
    pump_min_stage: int = Field(2, ge=1, le=4)
    compressor_max_score: float = Field(0.0, le=0, ge=-1)


class Advice(BaseModel):
    priority: Priority
    reason: str
    action: str
    work_order_id: int | None = None


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    action: Literal["assign", "approve", "start", "complete", "reject"]
    actor: Text
    technician: Text | None = None
    notes: str | None = Field(None, min_length=1, max_length=2000)
    outcome: Literal["fault_confirmed", "false_alarm", "inconclusive"] | None = None

    @model_validator(mode="after")
    def check(self):
        if (self.action == "assign") != (self.technician is not None):
            raise ValueError("Provide technician only for assignment")
        if self.action in ("complete", "reject") and not self.notes:
            raise ValueError("Closure notes required")
        if (self.action == "complete") != (self.outcome is not None):
            raise ValueError("Provide outcome only for completion")
        return self


def initialize(con):
    con.executescript("""
    CREATE TABLE IF NOT EXISTS maintenance_settings (
        id INTEGER PRIMARY KEY CHECK(id=1), rules TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS work_orders (
        id INTEGER PRIMARY KEY, equipment_id TEXT NOT NULL REFERENCES equipment,
        prediction_id INTEGER NOT NULL REFERENCES predictions, priority TEXT NOT NULL,
        action TEXT NOT NULL, status TEXT NOT NULL, technician TEXT,
        created_at TEXT NOT NULL, due_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        outcome TEXT, notes TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_order ON work_orders(equipment_id)
        WHERE status NOT IN ('completed','rejected');
    CREATE TABLE IF NOT EXISTS recommendations (
        prediction_id INTEGER PRIMARY KEY REFERENCES predictions,
        work_order_id INTEGER REFERENCES work_orders, priority TEXT NOT NULL,
        reason TEXT NOT NULL, action TEXT NOT NULL, rules TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS order_sources ON recommendations(work_order_id);
    CREATE TABLE IF NOT EXISTS order_events (
        id INTEGER PRIMARY KEY, work_order_id INTEGER NOT NULL REFERENCES work_orders,
        at TEXT NOT NULL, event TEXT NOT NULL, actor TEXT NOT NULL, detail TEXT NOT NULL);
    """)
    with con:
        con.execute("INSERT OR IGNORE INTO maintenance_settings VALUES(1,?)",
                    (Thresholds().model_dump_json(),))


def rules(con):
    return Thresholds.model_validate_json(con.execute("SELECT rules FROM maintenance_settings").fetchone()[0])


def recommend(p, policy):
    if p.equipment_type == "engine":
        reason = f"Near-failure score {p.risk_score:.4f}, threshold {policy.engine_min_risk}"
        alert = p.risk_score >= policy.engine_min_risk
        priority = "critical" if p.risk_score >= .8 else "high"
        action = "Review the engine cycle history and sensor trends with a qualified technician."
    elif p.equipment_type == "pump":
        reason = f"Pump stage {p.failure_stage}, threshold {policy.pump_min_stage}"
        alert = p.failure_stage >= policy.pump_min_stage
        priority = ("routine", "medium", "medium", "high", "critical")[p.failure_stage]
        action = "Confirm the pump fault stage against vibration, bearing temperature and flow trends."
    else:
        reason = f"Anomaly score {p.anomaly_score:.5f}, cutoff {policy.compressor_max_score}"
        alert = p.is_anomaly and p.anomaly_score <= policy.compressor_max_score
        priority = "high"
        action = "Compare pressure and motor current with the compressor operating state and recent history."
    if not alert:
        return Advice(priority="routine", reason=reason, action="Continue monitoring under the site maintenance plan.")
    return Advice(priority=priority, reason=reason, action=action)


def event(con, oid, now, kind, actor, detail):
    con.execute("INSERT INTO order_events(work_order_id,at,event,actor,detail) VALUES(?,?,?,?,?)",
                (oid, now, kind, actor, json.dumps(detail)))


def record(con, pid, prediction, now):
    policy = rules(con)
    advice = recommend(prediction, policy)
    eid = prediction.equipment_id
    stamp = now.isoformat()
    if advice.priority != "routine":
        active = con.execute("""SELECT * FROM work_orders WHERE equipment_id=?
            AND status NOT IN ('completed','rejected')""", (eid,)).fetchone()
        due = (now + timedelta(hours=HOURS[advice.priority])).isoformat()
        if not active:
            oid = con.execute("""INSERT INTO work_orders
                (equipment_id,prediction_id,priority,action,status,created_at,due_at,updated_at)
                VALUES(?,?,?,?,'pending',?,?,?)""",
                (eid, pid, advice.priority, advice.action, stamp, due, stamp)).lastrowid
            event(con, oid, stamp, "created", "system", {"prediction_id": pid, "priority": advice.priority})
        else:
            oid = active["id"]
            if HOURS[advice.priority] < HOURS[active["priority"]]:
                con.execute("""UPDATE work_orders SET priority=?,prediction_id=?,action=?,
                    due_at=min(due_at,?),updated_at=? WHERE id=?""",
                    (advice.priority, pid, advice.action, due, stamp, oid))
                event(con, oid, stamp, "escalated", "system", {"prediction_id": pid, "priority": advice.priority})
        advice.work_order_id = oid
    con.execute("INSERT INTO recommendations VALUES(?,?,?,?,?,?)",
                (pid, advice.work_order_id, advice.priority, advice.reason, advice.action, policy.model_dump_json()))
    return advice


def saved_advice(con, pid):
    row = con.execute("SELECT * FROM recommendations WHERE prediction_id=?", (pid,)).fetchone()
    return Advice(**dict(row)) if row else None


def order(con, oid):
    row = con.execute("SELECT * FROM work_orders WHERE id=?", (oid,)).fetchone()
    if not row:
        raise HTTPException(404, "Work order not found")
    return dict(row)


def routes(api, connect):
    @api.get("/maintenance/thresholds")
    def thresholds() -> Thresholds:
        with closing(connect()) as con:
            return rules(con)

    @api.put("/maintenance/thresholds")
    def configure(body: Thresholds) -> Thresholds:
        with closing(connect()) as con, con:
            con.execute("UPDATE maintenance_settings SET rules=? WHERE id=1", (body.model_dump_json(),))
        return body

    @api.get("/work-orders")
    def queue(equipment_id: str | None = None, status: Status | None = None,
              priority: Priority | None = None, limit: int = Query(50, ge=1, le=100),
              offset: int = Query(0, ge=0)):
        with closing(connect()) as con:
            rows = con.execute("""SELECT * FROM work_orders WHERE
                (? IS NULL OR equipment_id=?) AND (? IS NULL OR status=?) AND (? IS NULL OR priority=?)
                ORDER BY status IN ('completed','rejected'), due_at,id LIMIT ? OFFSET ?""",
                (equipment_id,equipment_id,status,status,priority,priority,limit,offset))
            return [dict(r) for r in rows]

    @api.get("/work-orders/{oid}")
    def details(oid: int):
        with closing(connect()) as con:
            item = order(con, oid)
            item["events"] = [dict(dict(r), detail=json.loads(r["detail"])) for r in con.execute(
                "SELECT * FROM order_events WHERE work_order_id=? ORDER BY id", (oid,))]
            item["linked_predictions"] = con.execute(
                "SELECT COUNT(*) FROM recommendations WHERE work_order_id=?", (oid,)).fetchone()[0]
            return item

    @api.post("/work-orders/{oid}/actions")
    def transition(oid: int, body: Command):
        with closing(connect()) as con, con:
            con.execute("BEGIN IMMEDIATE")
            item = order(con, oid)
            allowed, target = {
                "assign": (("pending","assigned","approved"), "assigned"),
                "approve": (("assigned",), "approved"),
                "start": (("approved",), "in_progress"),
                "complete": (("in_progress",), "completed"),
                "reject": (("assigned","approved"), "rejected"),
            }[body.action]
            if item["status"] not in allowed:
                raise HTTPException(409, "Invalid work order transition")
            if body.action != "assign" and body.actor != item["technician"]:
                raise HTTPException(403, "Only the assigned technician can perform this action")
            stamp = datetime.now(timezone.utc).isoformat()
            con.execute("""UPDATE work_orders SET status=?,technician=?,updated_at=?,outcome=?,notes=?
                WHERE id=?""", (target, body.technician or item["technician"], stamp,
                                body.outcome, body.notes, oid))
            event(con, oid, stamp, body.action, body.actor, body.model_dump(exclude_none=True))
            return order(con, oid)

    @api.get("/equipment/{equipment_id}/maintenance")
    def maintenance_history(equipment_id: str, limit: int = Query(50, ge=1, le=100),
                            before_id: int | None = Query(None, ge=1)):
        """Latest recommendations, triggering evidence and current order outcomes."""
        with closing(connect()) as con:
            if not con.execute("SELECT 1 FROM equipment WHERE equipment_id=?", (equipment_id,)).fetchone():
                raise HTTPException(404, "Unknown equipment")
            rows = con.execute("""SELECT r.*, p.saved_at, w.status, w.technician, w.outcome, w.notes
                FROM predictions p JOIN recommendations r ON p.id=r.prediction_id
                LEFT JOIN work_orders w ON w.id=r.work_order_id
                WHERE p.equipment_id=? AND (? IS NULL OR p.id<?) ORDER BY p.id DESC LIMIT ?""",
                (equipment_id, before_id, before_id, limit))
            return [dict(dict(row), rules=json.loads(row["rules"])) for row in rows]
