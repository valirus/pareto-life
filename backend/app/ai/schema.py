from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class PatchOpType(str, Enum):
    set_band = "set_band"
    set_priority = "set_priority"
    set_energy = "set_energy"
    set_buffer = "set_buffer"
    add_urgent_event = "add_urgent_event"
    disable_activity = "disable_activity"
    add_activity = "add_activity"
    shift_schedule = "shift_schedule"


def _parse_iso(value: str) -> datetime:
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    return datetime.fromisoformat(raw)


def _int_in_range(value: Any, lo: int, hi: int, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{name} debe ser entero")
    if value < lo or value > hi:
        raise ValueError(f"{name} debe estar entre {lo} y {hi}")
    return value


def _band_from_dict(raw: dict[str, Any], min_key: str, target_key: str, max_key: str) -> tuple[int, int, int]:
    lo = _int_in_range(raw[min_key], 0, 10080, min_key)
    mid = _int_in_range(raw[target_key], 0, 10080, target_key)
    hi = _int_in_range(raw[max_key], 0, 10080, max_key)
    if not (lo <= mid <= hi):
        raise ValueError("bands debe cumplir min <= target <= max")
    return lo, mid, hi


class PatchOp(BaseModel):
    model_config = ConfigDict(extra="forbid")

    op: PatchOpType
    activity: str | None = Field(default=None, max_length=120)
    value: dict[str, Any]
    reason: str = Field(min_length=1, max_length=300)

    @field_validator("activity")
    @classmethod
    def _strip_activity(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        return v or None

    @field_validator("reason")
    @classmethod
    def _strip_reason(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("reason no puede estar vacío")
        return v

    @model_validator(mode="after")
    def _validate_by_op(self) -> "PatchOp":
        value = self.value
        if not isinstance(value, dict):
            raise ValueError("value debe ser un objeto")
        op = self.op
        if op == PatchOpType.shift_schedule:
            _int_in_range(value.get("minutes"), -360, 360, "minutes")
            return self
        if op in {
            PatchOpType.set_band,
            PatchOpType.set_priority,
            PatchOpType.set_energy,
            PatchOpType.disable_activity,
        }:
            if not self.activity:
                raise ValueError(f"{op.value} requiere activity")

        if op == PatchOpType.set_band:
            allowed = {"min_min_week", "target_min_week", "max_min_week"}
            unknown = set(value) - allowed
            if unknown:
                raise ValueError(f"set_band: campos no permitidos: {sorted(unknown)}")
            if not value:
                raise ValueError("set_band requiere al menos una banda")
            parsed: dict[str, int] = {}
            for key in allowed:
                if key in value:
                    parsed[key] = _int_in_range(value[key], 0, 10080, key)
            lo = parsed.get("min_min_week")
            mid = parsed.get("target_min_week")
            hi = parsed.get("max_min_week")
            if lo is not None and mid is not None and lo > mid:
                raise ValueError("min_min_week <= target_min_week")
            if mid is not None and hi is not None and mid > hi:
                raise ValueError("target_min_week <= max_min_week")
            if lo is not None and hi is not None and lo > hi:
                raise ValueError("min_min_week <= max_min_week")

        elif op == PatchOpType.set_priority:
            if set(value) != {"priority"}:
                raise ValueError("set_priority requiere solo {priority}")
            _int_in_range(value["priority"], 1, 5, "priority")

        elif op == PatchOpType.set_energy:
            if set(value) != {"energy"}:
                raise ValueError("set_energy requiere solo {energy}")
            if value["energy"] not in {"high", "medium", "low", "rest"}:
                raise ValueError("energy inválido")

        elif op == PatchOpType.set_buffer:
            allowed = {"buffer_pct", "fixed_overhead_min_week"}
            if set(value) - allowed:
                raise ValueError("set_buffer solo admite buffer_pct y/o fixed_overhead_min_week")
            if not value:
                raise ValueError("set_buffer requiere buffer_pct o fixed_overhead_min_week")
            if "buffer_pct" in value:
                _int_in_range(value["buffer_pct"], 0, 50, "buffer_pct")
            if "fixed_overhead_min_week" in value:
                _int_in_range(value["fixed_overhead_min_week"], 0, 5040, "fixed_overhead_min_week")

        elif op == PatchOpType.add_urgent_event:
            allowed = {"title", "start", "end"}
            if set(value) - allowed:
                raise ValueError("add_urgent_event solo admite title, start, end")
            if not {"title", "start", "end"} <= set(value):
                raise ValueError("add_urgent_event requiere title, start y end")
            title = value["title"]
            if not isinstance(title, str) or not title.strip() or len(title.strip()) > 200:
                raise ValueError("title inválido")
            start_raw, end_raw = value["start"], value["end"]
            if not isinstance(start_raw, str) or not isinstance(end_raw, str):
                raise ValueError("start/end deben ser ISO-8601")
            try:
                s_dt = _parse_iso(start_raw)
                e_dt = _parse_iso(end_raw)
            except ValueError as exc:
                raise ValueError("start/end ISO-8601 inválidos") from exc
            if e_dt <= s_dt:
                raise ValueError("start debe ser anterior a end")
            if (e_dt - s_dt).total_seconds() > 14 * 86400:
                raise ValueError("duración máxima del evento urgente: 14 días")

        elif op == PatchOpType.disable_activity:
            if value != {}:
                raise ValueError("disable_activity requiere value vacío")

        elif op == PatchOpType.add_activity:
            allowed = {"name", "pillar", "bands", "priority", "kind", "energy", "chunks"}
            unknown = set(value) - allowed
            if unknown:
                raise ValueError(f"add_activity: campos no permitidos: {sorted(unknown)}")
            missing = allowed - set(value)
            if missing:
                raise ValueError(f"add_activity: faltan campos: {sorted(missing)}")
            name = value["name"]
            if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120:
                raise ValueError("name inválido")
            pillar = value["pillar"]
            if not isinstance(pillar, str) or not pillar.strip() or len(pillar.strip()) > 60:
                raise ValueError("pillar inválido")
            bands = value["bands"]
            if not isinstance(bands, dict):
                raise ValueError("bands debe ser un objeto")
            if set(bands) == {"min", "target", "max"}:
                _band_from_dict(bands, "min", "target", "max")
            elif set(bands) == {"min_min_week", "target_min_week", "max_min_week"}:
                _band_from_dict(
                    bands, "min_min_week", "target_min_week", "max_min_week"
                )
            else:
                raise ValueError("bands requiere {min,target,max}")
            _int_in_range(value["priority"], 1, 5, "priority")
            if value["kind"] not in {
                "anchor_daily",
                "fixed_preferred",
                "flexible_deliverable",
                "flexible_bucket",
            }:
                raise ValueError("kind inválido")
            if value["energy"] not in {"high", "medium", "low", "rest"}:
                raise ValueError("energy inválido")
            chunks = value["chunks"]
            if not isinstance(chunks, dict):
                raise ValueError("chunks debe ser un objeto")
            if set(chunks) == {"min", "max"}:
                cmin = _int_in_range(chunks["min"], 1, 10080, "chunk_min")
                cmax = _int_in_range(chunks["max"], 1, 10080, "chunk_max")
            elif set(chunks) == {"chunk_min", "chunk_max"}:
                cmin = _int_in_range(chunks["chunk_min"], 1, 10080, "chunk_min")
                cmax = _int_in_range(chunks["chunk_max"], 1, 10080, "chunk_max")
            else:
                raise ValueError("chunks requiere {min,max}")
            if cmin > cmax:
                raise ValueError("chunk_min <= chunk_max")
        return self


class ConstraintPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal["1"] = "1"
    intent: str = Field(min_length=1, max_length=300)
    ops: list[PatchOp] = Field(min_length=1, max_length=12)
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("intent")
    @classmethod
    def _strip_intent(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("intent no puede estar vacío")
        return v


def normalize_add_activity_value(value: dict[str, Any]) -> dict[str, Any]:
    """Normalize add_activity value into canonical keys used by the service."""
    bands = value["bands"]
    if "min" in bands:
        bmin, btarget, bmax = bands["min"], bands["target"], bands["max"]
    else:
        bmin = bands["min_min_week"]
        btarget = bands["target_min_week"]
        bmax = bands["max_min_week"]
    chunks = value["chunks"]
    if "min" in chunks:
        cmin, cmax = chunks["min"], chunks["max"]
    else:
        cmin, cmax = chunks["chunk_min"], chunks["chunk_max"]
    return {
        "name": str(value["name"]).strip(),
        "pillar": str(value["pillar"]).strip(),
        "min_min_week": int(bmin),
        "target_min_week": int(btarget),
        "max_min_week": int(bmax),
        "priority": int(value["priority"]),
        "kind": str(value["kind"]),
        "energy": str(value["energy"]),
        "chunk_min": int(cmin),
        "chunk_max": int(cmax),
    }
