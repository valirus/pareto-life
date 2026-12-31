from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime, time
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.ai.schema import (
    ConstraintPatch,
    PatchOp,
    PatchOpType,
    normalize_add_activity_value,
)
from app.api.optimize import load_user_capacity, load_user_specs
from app.models.activity import Activity, ActivityKind, EnergyLevel
from app.models.chat import ChatMessage
from app.models.overhead import OverheadBuffer
from app.models.pillar import Pillar
from app.models.sprint import Sprint
from app.optimizer.axes import partition_axes
from app.optimizer.blocks import BlocksInfeasible, generate_blocks
from app.optimizer.capacity import useful_capacity
from app.optimizer.pareto import maximize_utility, score_axes
from app.optimizer.types import ActivitySpec
from app.schemas.sprint import CrisisIn, UrgentEventIn
from app.services.diff_service import build_diff
from app.services.reoptimize_service import CrisisError, parse_crisis
from app.services.seed_service import PILLAR_COLORS
from app.services.shift_service import shift_blocks
from app.services.plan_changes import carry_over, describe_changes, preferred_tod
from app.services.habit_service import compute_energy_profile

DEFAULT_TZ = "America/Lima"


class PatchConflictError(RuntimeError):
    pass


class PatchApplyError(ValueError):
    pass


def _today_in_tz(timezone_name: str = DEFAULT_TZ) -> date:
    try:
        tz = ZoneInfo(timezone_name)
    except Exception:
        tz = ZoneInfo(DEFAULT_TZ)
    return datetime.now(tz).date()


def _parse_event_dt(raw: str, timezone_name: str) -> datetime:
    try:
        tz = ZoneInfo(timezone_name)
    except Exception:
        tz = ZoneInfo(DEFAULT_TZ)
    s = raw.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=tz)
    return dt.astimezone(tz)


def _align_start_date_for_events(
    start_date: date, events: list[dict[str, str]], timezone_name: str
) -> date:
    """Si un evento creado cae fuera de la ventana de 14 días del sprint, alinea start_date."""
    if not events:
        return start_date
    ev_dates: list[date] = []
    for ev in events:
        try:
            ev_dates.append(_parse_event_dt(ev["start"], timezone_name).date())
        except Exception:
            continue
    if not ev_dates:
        return start_date
    earliest = min(ev_dates)
    if earliest < start_date or (earliest - start_date).days >= 14:
        today_local = _today_in_tz(timezone_name)
        return min(today_local, earliest)
    return start_date


def _fixed_events_from_raw(
    events: list[dict[str, str]], start_date: date, timezone_name: str
) -> list[dict[str, Any]]:
    try:
        tz = ZoneInfo(timezone_name)
    except Exception:
        tz = ZoneInfo(DEFAULT_TZ)
    base = datetime.combine(start_date, time.min, tzinfo=tz)
    out: list[dict[str, Any]] = []
    for ev in events:
        s_dt = _parse_event_dt(ev["start"], timezone_name)
        e_dt = _parse_event_dt(ev["end"], timezone_name)
        s_min = int(round((s_dt - base).total_seconds() / 60.0))
        e_min = int(round((e_dt - base).total_seconds() / 60.0))
        if e_min > s_min:
            out.append({"title": ev["title"], "start_min": s_min, "end_min": e_min})
    return out


def _existing_events_from_sprint(sprint: Sprint | None) -> list[dict[str, str]]:
    if sprint is None or not isinstance(sprint.pareto_choice_json, dict):
        return []
    raw = sprint.pareto_choice_json.get("urgent_events")
    if not isinstance(raw, list):
        return []
    out: list[dict[str, str]] = []
    for item in raw:
        if isinstance(item, dict) and item.get("title") and item.get("start") and item.get("end"):
            out.append(
                {
                    "title": str(item["title"]).strip(),
                    "start": str(item["start"]),
                    "end": str(item["end"]),
                }
            )
    return out


def filter_patch_for_activities(
    patch: ConstraintPatch, activities: list[dict[str, Any]]
) -> tuple[ConstraintPatch | None, list[str]]:
    notes: list[str] = []
    if patch.notes:
        notes.append(patch.notes)
    by_name = {str(a["name"]): a for a in activities}
    working = {
        name: {
            "min_min_week": int(a.get("min_min_week", 0)),
            "target_min_week": int(a.get("target_min_week", 0)),
            "max_min_week": int(a.get("max_min_week", 0)),
        }
        for name, a in by_name.items()
    }
    known_names = {name.casefold() for name in by_name}
    kept: list[PatchOp] = []

    for op in patch.ops:
        if op.op == PatchOpType.add_activity:
            value = normalize_add_activity_value(op.value)
            if value["name"].casefold() in known_names:
                notes.append(f"add_activity descartada: ya existe «{value['name']}»")
                continue
            known_names.add(value["name"].casefold())
            kept.append(op)
            continue
        if op.op in {PatchOpType.set_buffer, PatchOpType.add_urgent_event, PatchOpType.shift_schedule}:
            kept.append(op)
            continue

        activity_name = op.activity or ""
        if activity_name not in by_name:
            notes.append(f"{op.op.value} descartada: actividad desconocida «{activity_name}»")
            continue

        if op.op == PatchOpType.set_band:
            merged = dict(working[activity_name])
            for key, value in op.value.items():
                merged[key] = int(value)
            if not (
                merged["min_min_week"]
                <= merged["target_min_week"]
                <= merged["max_min_week"]
            ):
                notes.append(
                    f"set_band descartada para «{activity_name}»: min <= target <= max inválido"
                )
                continue
            working[activity_name] = merged
        kept.append(op)

    if not kept:
        return None, notes
    merged_notes = "; ".join(notes) if notes else None
    if merged_notes and len(merged_notes) > 1000:
        merged_notes = merged_notes[:997] + "..."
    filtered = ConstraintPatch(
        schema_version=patch.schema_version,
        intent=patch.intent,
        ops=kept,
        notes=merged_notes,
    )
    return filtered, notes


def _merge_intervals(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]:
    ordered = sorted((int(s), int(e)) for s, e in intervals if e > s)
    merged: list[tuple[int, int]] = []
    for s, e in ordered:
        if merged and s <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return merged


def _urgent_events_from_patch(patch: ConstraintPatch) -> list[dict[str, str]]:
    events: list[dict[str, str]] = []
    for op in patch.ops:
        if op.op == PatchOpType.add_urgent_event:
            events.append(
                {
                    "title": str(op.value["title"]).strip(),
                    "start": str(op.value["start"]),
                    "end": str(op.value["end"]),
                }
            )
    return events


def _blocked_from_events(
    events: list[dict[str, str]], start_date: date, timezone: str
) -> list[tuple[int, int]]:
    blocked: list[tuple[int, int]] = []
    for event in events:
        try:
            payload = CrisisIn(
                urgent_event=UrgentEventIn(
                    title=event["title"], start=event["start"], end=event["end"]
                )
            )
            intervals, _ = parse_crisis(start_date, timezone, payload)
        except (CrisisError, ValueError) as exc:
            raise PatchApplyError(f"Evento inválido: {exc}") from exc
        blocked.extend(intervals)
    return _merge_intervals(blocked)


def _activity_dicts(specs: list[ActivitySpec]) -> list[dict[str, Any]]:
    return [
        {
            "id": s.id,
            "name": s.name,
            "pillar": s.pillar,
            "min_min_week": s.min_min_week,
            "target_min_week": s.target_min_week,
            "max_min_week": s.max_min_week,
            "priority": s.priority,
            "kind": s.kind,
            "energy": s.energy,
            "chunk_min": s.chunk_min,
            "chunk_max": s.chunk_max,
        }
        for s in specs
    ]


def activity_dicts_for_user(db: Session, user_id: int) -> list[dict[str, Any]]:
    return _activity_dicts(load_user_specs(db, user_id))


def _owned_patch(db: Session, user_id: int, patch_id: int) -> ChatMessage:
    msg = db.scalar(
        select(ChatMessage).where(
            ChatMessage.id == patch_id,
            ChatMessage.user_id == user_id,
            ChatMessage.role == "assistant",
        )
    )
    if msg is None or not isinstance(msg.patch_json, dict):
        raise LookupError("Patch not found")
    return msg


def _parse_stored_patch(msg: ChatMessage) -> ConstraintPatch:
    try:
        return ConstraintPatch.model_validate(msg.patch_json)
    except Exception as exc:
        raise PatchApplyError(f"Patch almacenado inválido: {exc}") from exc


def _base_sprint_for_simulate(db: Session, user_id: int, msg: ChatMessage) -> Sprint | None:
    if msg.sprint_id is not None:
        sprint = db.scalar(
            select(Sprint).where(Sprint.id == msg.sprint_id, Sprint.user_id == user_id)
        )
        if sprint is not None:
            return sprint
    return db.scalar(
        select(Sprint)
        .where(
            Sprint.user_id == user_id,
            Sprint.blocks_json.is_not(None),
            Sprint.pareto_choice_json.is_not(None),
        )
        .order_by(Sprint.created_at.desc(), Sprint.id.desc())
        .limit(1)
    )


def _simulated_specs(
    db: Session, user_id: int, patch: ConstraintPatch
) -> tuple[
    list[ActivitySpec],
    list[ActivitySpec],
    int,
    int,
    list[dict[str, str]],
]:
    specs = load_user_specs(db, user_id)
    overhead = db.get(OverheadBuffer, user_id)
    buffer_pct = overhead.buffer_pct if overhead else 10
    fixed_overhead = overhead.fixed_overhead_min_week if overhead else 0

    by_id = {s.id: replace(s) for s in specs}
    by_name = {s.name: s.id for s in specs}
    order = [s.id for s in specs]
    next_id = max(order or [0]) + 1
    urgent_events: list[dict[str, str]] = []

    for op in patch.ops:
        if op.op == PatchOpType.set_buffer:
            if "buffer_pct" in op.value:
                buffer_pct = int(op.value["buffer_pct"])
            if "fixed_overhead_min_week" in op.value:
                fixed_overhead = int(op.value["fixed_overhead_min_week"])
            continue
        if op.op == PatchOpType.add_urgent_event:
            urgent_events.append(
                {
                    "title": str(op.value["title"]).strip(),
                    "start": str(op.value["start"]),
                    "end": str(op.value["end"]),
                }
            )
            continue
        if op.op == PatchOpType.add_activity:
            value = normalize_add_activity_value(op.value)
            if value["name"].casefold() in {name.casefold() for name in by_name}:
                raise PatchApplyError(f"La actividad «{value['name']}» ya existe")
            spec = ActivitySpec(
                id=next_id,
                name=value["name"],
                pillar=value["pillar"],
                min_min_week=value["min_min_week"],
                target_min_week=value["target_min_week"],
                max_min_week=value["max_min_week"],
                priority=value["priority"],
                kind=value["kind"],
                energy=value["energy"],
                chunk_min=value["chunk_min"],
                chunk_max=value["chunk_max"],
                fixed_slots=[],
                active=True,
            )
            by_id[spec.id] = spec
            by_name[spec.name] = spec.id
            order.append(spec.id)
            next_id += 1
            continue

        activity_name = op.activity or ""
        if activity_name not in by_name:
            raise PatchApplyError(f"Actividad desconocida «{activity_name}»")
        spec = by_id[by_name[activity_name]]
        if op.op == PatchOpType.set_band:
            updated = replace(spec)
            for key in ("min_min_week", "target_min_week", "max_min_week"):
                if key in op.value:
                    setattr(updated, key, int(op.value[key]))
            if not (
                updated.min_min_week <= updated.target_min_week <= updated.max_min_week
            ):
                raise PatchApplyError(
                    f"Bandas inválidas para «{activity_name}»: min <= target <= max"
                )
            by_id[spec.id] = updated
        elif op.op == PatchOpType.set_priority:
            by_id[spec.id] = replace(spec, priority=int(op.value["priority"]))
        elif op.op == PatchOpType.set_energy:
            by_id[spec.id] = replace(spec, energy=str(op.value["energy"]))
        elif op.op == PatchOpType.disable_activity:
            by_id[spec.id] = replace(spec, active=False)

    all_specs = [by_id[i] for i in order]
    active_specs = [s for s in all_specs if s.active]
    return all_specs, active_specs, buffer_pct, fixed_overhead, urgent_events


def _allocations_from_sprint(sprint: Sprint | None) -> dict[int, int]:
    if sprint is None or not isinstance(sprint.pareto_choice_json, dict):
        return {}
    raw = sprint.pareto_choice_json.get("allocations")
    if not isinstance(raw, dict):
        return {}
    out: dict[int, int] = {}
    for key, value in raw.items():
        try:
            out[int(key)] = int(value)
        except (TypeError, ValueError):
            continue
    return out


_PREVIEWS = {}


def _keep_allocations(specs, prev, patch, limit):
    """Solo cambian las horas que pediste; si no cabe, cede lo menos importante."""
    touched = {o.activity for o in patch.ops if o.op == PatchOpType.set_band}
    alloc = {s.id: s.target_min_week if s.name in touched or s.id not in prev
             else min(prev[s.id], s.max_min_week) for s in specs}
    for s in sorted(specs, key=lambda s: s.priority):
        excess = sum(alloc.values()) - limit
        if excess <= 0:
            break
        alloc[s.id] -= min(excess, max(0, alloc[s.id] - s.min_min_week))
    return alloc


def simulate_patch(db: Session, user_id: int, patch_id: int) -> dict[str, Any]:
    msg = _owned_patch(db, user_id, patch_id)
    if msg.patch_status == "applied":
        raise PatchConflictError("El patch ya fue aplicado")
    patch = _parse_stored_patch(msg)
    base = _base_sprint_for_simulate(db, user_id, msg)
    shift = next((o for o in patch.ops if o.op == PatchOpType.shift_schedule), None)
    if shift is not None and base is not None and base.blocks_json:
        moved = carry_over(base.blocks_json, shift_blocks(base.blocks_json, shift.value["minutes"]),
                           max(0, (_today_in_tz(base.timezone) - base.start_date).days))
        msg.patch_status = "simulated"
        db.commit()
        return {"diff_preview": [], "feasible": True, "plan_b_summary": {
            "changes": describe_changes(base.blocks_json, moved, base.start_date)}}
    timezone = base.timezone if base is not None else DEFAULT_TZ
    raw_start = base.start_date if base is not None else _today_in_tz(timezone)

    all_specs, active_specs, buffer_pct, fixed_overhead, new_events = _simulated_specs(
        db, user_id, patch
    )
    all_events = _existing_events_from_sprint(base) + new_events
    start_date = _align_start_date_for_events(raw_start, new_events, timezone)
    capacity = useful_capacity(buffer_pct, fixed_overhead)
    blocked = _blocked_from_events(all_events, start_date, timezone)
    fixed_ev_blocks = _fixed_events_from_raw(all_events, start_date, timezone)

    alloc_a = _allocations_from_sprint(base)
    summary: dict[str, Any] = {
        "capacity_min": capacity.U,
        "buffer_pct": buffer_pct,
        "fixed_overhead_min_week": fixed_overhead,
        "n_ops": len(patch.ops),
        "urgent_events": all_events,
    }
    if not active_specs:
        msg.patch_status = "simulated"
        db.commit()
        return {
            "diff_preview": [],
            "plan_b_summary": {**summary, "error": "No quedan actividades activas"},
            "feasible": False,
        }

    kept = _keep_allocations(active_specs, alloc_a, patch, capacity.U)
    x_vec, status = [kept[s.id] for s in active_specs], "ok"
    if sum(x_vec) > capacity.U:
        x_vec, status = None, "no cabe"
    if x_vec is None:
        msg.patch_status = "simulated"
        db.commit()
        return {
            "diff_preview": [],
            "plan_b_summary": {
                **summary,
                "error": f"No se pudo optimizar con capacidad {capacity.U} (estado {status})",
            },
            "feasible": False,
        }

    alloc_b: dict[int, int] = {s.id: 0 for s in all_specs}
    for idx, spec in enumerate(active_specs):
        alloc_b[spec.id] = int(x_vec[idx])
    active_alloc = {s.id: alloc_b[s.id] for s in active_specs}
    diff_rows, total_loss = build_diff(all_specs, alloc_a, alloc_b)
    groups = partition_axes(active_specs)
    axis_scores = score_axes(active_specs, groups, x_vec)

    feasible = True
    error: str | None = None
    energy_relaxed = False
    preview_blocks: list[dict[str, Any]] = []
    try:
        result = generate_blocks(
            active_specs,
            active_alloc,
            capacity,
            start_date,
            timezone=timezone,
            blocked_intervals=blocked,
            fixed_events=fixed_ev_blocks,
            preferred_tod=preferred_tod(base.blocks_json if base else None),
            energy_profile=compute_energy_profile(db, user_id)["scores"],
        )
        _PREVIEWS[patch_id] = result
        energy_relaxed = bool(result["energy_relaxed"])
        preview_blocks = result["blocks"]
        same = base is not None and base.start_date == start_date
        old = base.blocks_json if same else []
        today = max(0, (_today_in_tz(timezone) - start_date).days)
        preview_blocks = carry_over(old, preview_blocks, today if same else 0)
        summary["changes"] = describe_changes(old, preview_blocks, start_date, today)
    except BlocksInfeasible as exc:
        feasible = False
        error = exc.message

    summary.update(
        {
            "start_date": start_date.isoformat(),
            "timezone": timezone,
            "allocations": {str(k): int(v) for k, v in alloc_b.items()},
            "axis_scores": [round(v, 4) for v in axis_scores],
            "utility_loss_total": total_loss,
            "energy_relaxed": energy_relaxed,
            "n_blocks": len(preview_blocks),
            "preview_blocks": preview_blocks,
        }
    )
    if error:
        summary["error"] = error

    msg.patch_status = "simulated"
    db.commit()
    return {"diff_preview": diff_rows, "plan_b_summary": summary, "feasible": feasible}


def _apply_ops_to_db(db: Session, user_id: int, patch: ConstraintPatch) -> None:
    acts = list(db.scalars(select(Activity).where(Activity.user_id == user_id)))
    by_name = {a.name: a for a in acts}
    pillars = list(db.scalars(select(Pillar).where(Pillar.user_id == user_id)))
    pillar_by_name = {p.name: p for p in pillars}
    max_pos = max((a.position for a in acts), default=-1)
    max_pillar_pos = max((p.position for p in pillars), default=-1)

    for op in patch.ops:
        if op.op == PatchOpType.set_buffer:
            overhead = db.get(OverheadBuffer, user_id)
            if overhead is None:
                overhead = OverheadBuffer(
                    user_id=user_id,
                    buffer_pct=int(op.value.get("buffer_pct", 10)),
                    fixed_overhead_min_week=int(op.value.get("fixed_overhead_min_week", 0)),
                )
                db.add(overhead)
            else:
                if "buffer_pct" in op.value:
                    overhead.buffer_pct = int(op.value["buffer_pct"])
                if "fixed_overhead_min_week" in op.value:
                    overhead.fixed_overhead_min_week = int(op.value["fixed_overhead_min_week"])
            continue
        if op.op == PatchOpType.add_urgent_event:
            continue
        if op.op == PatchOpType.add_activity:
            value = normalize_add_activity_value(op.value)
            if value["name"].casefold() in {n.casefold() for n in by_name}:
                raise PatchApplyError(f"La actividad «{value['name']}» ya existe")
            pillar = pillar_by_name.get(value["pillar"]) or next(
                (p for p in pillars if p.name.casefold() == value["pillar"].casefold()),
                None,
            )
            if pillar is None:
                max_pillar_pos += 1
                pillar = Pillar(
                    user_id=user_id,
                    name=value["pillar"][:60],
                    color=PILLAR_COLORS.get(value["pillar"], "#5A574B"),
                    position=max_pillar_pos,
                )
                db.add(pillar)
                db.flush()
                pillars.append(pillar)
                pillar_by_name[pillar.name] = pillar
            max_pos += 1
            act = Activity(
                user_id=user_id,
                pillar_id=pillar.id,
                name=value["name"],
                min_min_week=value["min_min_week"],
                target_min_week=value["target_min_week"],
                max_min_week=value["max_min_week"],
                priority=value["priority"],
                kind=ActivityKind(value["kind"]),
                energy=EnergyLevel(value["energy"]),
                chunk_min=value["chunk_min"],
                chunk_max=value["chunk_max"],
                fixed_slots=None,
                position=max_pos,
                active=True,
            )
            db.add(act)
            db.flush()
            by_name[act.name] = act
            continue

        activity_name = op.activity or ""
        act = by_name.get(activity_name)
        if act is None:
            raise PatchApplyError(f"La actividad «{activity_name}» ya no existe")
        if op.op == PatchOpType.set_band:
            merged = {
                "min_min_week": act.min_min_week,
                "target_min_week": act.target_min_week,
                "max_min_week": act.max_min_week,
            }
            for key, value in op.value.items():
                merged[key] = int(value)
            if not (
                merged["min_min_week"]
                <= merged["target_min_week"]
                <= merged["max_min_week"]
            ):
                raise PatchApplyError(
                    f"Bandas inválidas para «{activity_name}»: min <= target <= max"
                )
            act.min_min_week = merged["min_min_week"]
            act.target_min_week = merged["target_min_week"]
            act.max_min_week = merged["max_min_week"]
        elif op.op == PatchOpType.set_priority:
            act.priority = int(op.value["priority"])
        elif op.op == PatchOpType.set_energy:
            act.energy = EnergyLevel(str(op.value["energy"]))
        elif op.op == PatchOpType.disable_activity:
            act.active = False


def apply_patch(db: Session, user_id: int, patch_id: int, confirm: bool) -> int:
    msg = _owned_patch(db, user_id, patch_id)
    if not confirm:
        raise PatchConflictError("Se requiere confirm: true para aplicar el patch")
    claimed = db.execute(
        update(ChatMessage)
        .where(
            ChatMessage.id == patch_id,
            ChatMessage.user_id == user_id,
            ChatMessage.role == "assistant",
            ChatMessage.patch_status.in_(("proposed", "simulated")),
        )
        .values(patch_status="applying")
    )
    if claimed.rowcount != 1:
        db.rollback()
        raise PatchConflictError(
            "El patch no está en un estado aplicable (ya fue aplicado o hay otro apply en curso)"
        )
    patch = _parse_stored_patch(msg)
    source = _base_sprint_for_simulate(db, user_id, msg)

    shift = next((o for o in patch.ops if o.op == PatchOpType.shift_schedule), None)
    if shift is not None:
        if source is None or not source.blocks_json:
            db.rollback()
            raise PatchApplyError("Primero crea tu horario en Planificar")
        moved = Sprint(
            user_id=user_id,
            start_date=source.start_date,
            timezone=source.timezone,
            status="active",
            pareto_choice_json=source.pareto_choice_json,
            blocks_json=carry_over(source.blocks_json, shift_blocks(source.blocks_json, shift.value["minutes"]),
                                   max(0, (_today_in_tz(source.timezone) - source.start_date).days)),
            deliverables_json=source.deliverables_json,
            parent_sprint_id=source.id,
            label="IA",
        )
        db.add(moved)
        msg.patch_status = "applied"
        db.commit()
        return moved.id

    timezone = source.timezone if source is not None else DEFAULT_TZ
    raw_start = source.start_date if source is not None else _today_in_tz(timezone)
    new_events = _urgent_events_from_patch(patch)
    all_events = _existing_events_from_sprint(source) + new_events
    start_date = _align_start_date_for_events(raw_start, new_events, timezone)

    try:
        blocked = _blocked_from_events(all_events, start_date, timezone)
        fixed_ev_blocks = _fixed_events_from_raw(all_events, start_date, timezone)
        _apply_ops_to_db(db, user_id, patch)
        db.flush()

        specs = load_user_specs(db, user_id)
        if not specs:
            raise PatchApplyError("No quedan actividades activas")
        capacity = load_user_capacity(db, user_id)
        alloc = _keep_allocations(specs, _allocations_from_sprint(source), patch, capacity.U)
        if sum(alloc.values()) > capacity.U:
            raise PatchApplyError("No cabe: baja horas de alguna actividad")
        x_vec = [alloc[s.id] for s in specs]
        try:
            result = _PREVIEWS.pop(patch_id, None) or generate_blocks(
                specs,
                alloc,
                capacity,
                start_date,
                timezone=timezone,
                blocked_intervals=blocked,
                fixed_events=fixed_ev_blocks,
                preferred_tod=preferred_tod(source.blocks_json if source else None),
                energy_profile=compute_energy_profile(db, user_id)["scores"],
            )
        except BlocksInfeasible as exc:
            raise PatchApplyError(exc.message) from exc

        if source is not None and source.start_date == start_date:
            today = max(0, (_today_in_tz(timezone) - start_date).days)
            result["blocks"] = carry_over(source.blocks_json, result["blocks"], today)
            done = {(d.get("activity_id"), d.get("week")): d.get("done_min", 0)
                    for d in source.deliverables_json or []}
            for d in result["deliverables"]:
                d["done_min"] = done.get((d["activity_id"], d["week"]), 0)
        ids = {s.name: s.id for s in specs}
        for row in result["blocks"] + result["deliverables"]:
            name = row.get("name") or row.get("activity")
            if row.get("activity_id", 0) > 0 and name in ids:
                row["activity_id"] = ids[name]
        groups = partition_axes(specs)
        axis_scores = score_axes(specs, groups, x_vec)
        choice = {
            "allocations": {str(k): int(v) for k, v in alloc.items()},
            "axis_scores": [round(v, 4) for v in axis_scores],
            "solver": "milp",
            "feasible": True,
            "energy_relaxed": bool(result["energy_relaxed"]),
            "urgent_events": all_events,
            "trimmed_pct": result["trimmed_pct"],
            "unplaced_min": result["unplaced_min"],
            "source_patch_id": patch_id,
        }
        new_sprint = Sprint(
            user_id=user_id,
            start_date=start_date,
            timezone=timezone,
            status="active",
            pareto_choice_json=choice,
            blocks_json=result["blocks"],
            deliverables_json=result["deliverables"],
            parent_sprint_id=source.id if source is not None else None,
            label="IA",
        )
        db.add(new_sprint)
        db.flush()

        msg.patch_status = "applied"
        db.commit()
        return new_sprint.id
    except Exception:
        db.rollback()
        raise
