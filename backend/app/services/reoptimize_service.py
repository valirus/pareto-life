from __future__ import annotations

import math
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.api.optimize import load_user_capacity, load_user_specs
from app.models.sprint import Sprint
from app.optimizer.axes import partition_axes
from app.optimizer.blocks import HORIZON_MIN, BlocksInfeasible, generate_blocks
from app.optimizer.pareto import maximize_utility, score_axes
from app.schemas.sprint import CrisisIn
from app.services.diff_service import build_diff, is_hard_min_anchor
from app.services.habit_service import compute_energy_profile

WAKE_START = 6 * 60
WAKE_END = 22 * 60
SLEEP_HORIZON_EXT = 540


class CrisisError(ValueError):
    pass


def _parse_local(value: str, tz: ZoneInfo, label: str) -> datetime:
    try:
        raw = value.strip()
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        dt = datetime.fromisoformat(raw)
    except (ValueError, AttributeError) as exc:
        raise CrisisError(f"{label}: fecha ISO inválida") from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=tz)
    return dt.astimezone(tz)


def _to_minutes(dt: datetime, base: datetime) -> int:
    return int(round((dt - base).total_seconds() / 60.0))


def _merge(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]:
    ordered = sorted((int(s), int(e)) for s, e in intervals if e > s)
    merged: list[tuple[int, int]] = []
    for s, e in ordered:
        if merged and s <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return merged


def parse_crisis(
    start_date: date, timezone: str, payload: CrisisIn
) -> tuple[list[tuple[int, int]], int]:
    try:
        tz = ZoneInfo(timezone)
    except Exception:
        tz = ZoneInfo("America/Lima")
    base = datetime.combine(start_date, time.min, tzinfo=tz)

    blocked: list[tuple[int, int]] = []
    lost_raw: list[tuple[int, int]] = []

    for idx, window in enumerate(payload.lost_windows):
        s_dt = _parse_local(window.start, tz, f"lost_windows[{idx}].start")
        e_dt = _parse_local(window.end, tz, f"lost_windows[{idx}].end")
        if e_dt <= s_dt:
            raise CrisisError(f"lost_windows[{idx}]: start debe ser anterior a end")
        s_min = _to_minutes(s_dt, base)
        e_min = _to_minutes(e_dt, base)
        blocked.append((s_min, e_min))
        lost_raw.append((s_min, e_min))

    if payload.urgent_event is not None:
        ev = payload.urgent_event
        s_dt = _parse_local(ev.start, tz, "urgent_event.start")
        e_dt = _parse_local(ev.end, tz, "urgent_event.end")
        if e_dt <= s_dt:
            raise CrisisError("urgent_event: start debe ser anterior a end")
        if (e_dt - s_dt) > timedelta(days=14):
            raise CrisisError("urgent_event: duración máxima 14 días")
        blocked.append((_to_minutes(s_dt, base), _to_minutes(e_dt, base)))

    clipped: list[tuple[int, int]] = []
    for s, e in blocked:
        s = max(0, s)
        e = min(HORIZON_MIN + SLEEP_HORIZON_EXT, e)
        if e > s:
            clipped.append((s, e))
    merged_blocked = _merge(clipped)

    lost_horizon = _merge(
        [(max(0, s), min(HORIZON_MIN, e)) for s, e in lost_raw if min(HORIZON_MIN, e) > max(0, s)]
    )
    lost_waking = 0
    for day in range(14):
        day_base = day * 1440
        w_s = day_base + WAKE_START
        w_e = day_base + WAKE_END
        for s, e in lost_horizon:
            lo = max(s, w_s)
            hi = min(e, w_e)
            if hi > lo:
                lost_waking += hi - lo

    return merged_blocked, lost_waking


def reoptimize_sprint(
    db: Session, sprint: Sprint, payload: CrisisIn
) -> dict:
    choice_a = sprint.pareto_choice_json or {}
    raw_alloc_a = choice_a.get("allocations") if isinstance(choice_a, dict) else None
    if not isinstance(raw_alloc_a, dict) or sprint.blocks_json is None:
        raise CrisisError("El sprint no tiene un plan elegido; elige un punto de Pareto primero")

    specs = load_user_specs(db, sprint.user_id)
    if not specs:
        raise CrisisError("No hay actividades activas")
    capacity = load_user_capacity(db, sprint.user_id)

    blocked, lost_waking = parse_crisis(sprint.start_date, sprint.timezone, payload)
    fixed_events: list[dict] = []
    if payload.urgent_event is not None:
        try:
            tz = ZoneInfo(sprint.timezone)
        except Exception:
            tz = ZoneInfo("America/Lima")
        base = datetime.combine(sprint.start_date, time.min, tzinfo=tz)
        s_dt = _parse_local(payload.urgent_event.start, tz, "urgent_event.start")
        e_dt = _parse_local(payload.urgent_event.end, tz, "urgent_event.end")
        fixed_events.append(
            {
                "title": payload.urgent_event.title.strip(),
                "start_min": _to_minutes(s_dt, base),
                "end_min": _to_minutes(e_dt, base),
            }
        )

    if payload.lost_minutes is not None:
        delta_weekly = max(0, int(payload.lost_minutes))
    else:
        delta_weekly = int(math.ceil(lost_waking / 2.0))
    new_u = max(0, capacity.U - delta_weekly)
    if new_u <= 0:
        raise CrisisError(
            "Capacidad insuficiente tras el imprevisto: la pérdida de horas supera tu tiempo disponible."
        )

    hard_mins = {
        spec.id: max(0, int(spec.min_min_week))
        for spec in specs
        if is_hard_min_anchor(spec)
    }
    anchor_total = sum(hard_mins.values())
    if anchor_total > new_u:
        raise CrisisError(
            f"No queda espacio suficiente después de cubrir tus horas esenciales (dormir y comer)."
        )

    x_vec, status = maximize_utility(specs, new_u, solver="milp", hard_mins=hard_mins)
    if x_vec is None:
        raise CrisisError(
            f"No se pudo recalcular el horario con {new_u} min disponibles (estado {status})."
        )
    prior = {int(k): int(v) for k, v in raw_alloc_a.items()}
    alloc_b = {s.id: min(int(x_vec[i]), prior.get(s.id, int(x_vec[i]))) for i, s in enumerate(specs)}
    x_vec = [alloc_b[s.id] for s in specs]

    warnings: list[dict] = []
    for spec in specs:
        if is_hard_min_anchor(spec):
            continue
        val = alloc_b[spec.id]
        if val < spec.min_min_week:
            deficit = spec.min_min_week - val
            warnings.append(
                {
                    "activity": spec.name,
                    "activity_id": spec.id,
                    "min_min_week": spec.min_min_week,
                    "plan_b_min": val,
                    "deficit_min": deficit,
                    "message": f"{spec.name}: bajó {deficit} min por debajo de su mínimo semanal",
                }
            )

    from app.services.ai_patch_service import (_blocked_from_events, _existing_events_from_sprint,
                                               _fixed_events_from_raw)
    from app.services.plan_changes import carry_over
    events = _existing_events_from_sprint(sprint)
    blocked = _merge(blocked + _blocked_from_events(events, sprint.start_date, sprint.timezone))
    fixed_events += _fixed_events_from_raw(events, sprint.start_date, sprint.timezone)

    energy_prof = compute_energy_profile(db, sprint.user_id)
    try:
        result = generate_blocks(
            specs,
            alloc_b,
            capacity,
            sprint.start_date,
            timezone=sprint.timezone,
            blocked_intervals=blocked,
            fixed_events=fixed_events,
            energy_profile=energy_prof["scores"],
        )
    except BlocksInfeasible as exc:
        raise CrisisError(exc.message) from exc

    today = max(0, (datetime.now(ZoneInfo(sprint.timezone)).date() - sprint.start_date).days)
    result["blocks"] = carry_over(sprint.blocks_json, result["blocks"], today)

    alloc_a: dict[int, int] = {}
    for key, value in raw_alloc_a.items():
        try:
            alloc_a[int(key)] = int(value)
        except (TypeError, ValueError):
            continue

    diff_rows, utility_loss_total = build_diff(specs, alloc_a, alloc_b)

    groups = partition_axes(specs)
    axis_scores = score_axes(specs, groups, x_vec)
    choice_b = {
        "allocations": {str(k): int(v) for k, v in alloc_b.items()},
        "axis_scores": [round(v, 4) for v in axis_scores],
        "solver": "milp",
        "feasible": True,
        "energy_relaxed": bool(result["energy_relaxed"]),
        "unplaced_min": result["unplaced_min"],
        "lost_waking_min": lost_waking,
        "delta_weekly_min": delta_weekly,
        "new_capacity_min": new_u,
        "urgent_events": events + ([payload.urgent_event.model_dump()] if payload.urgent_event else []),
    }
    plan_b = Sprint(
        user_id=sprint.user_id,
        start_date=sprint.start_date,
        timezone=sprint.timezone,
        status="active",
        pareto_choice_json=choice_b,
        blocks_json=result["blocks"],
        deliverables_json=result["deliverables"],
        parent_sprint_id=sprint.id,
        label="B",
    )
    db.add(plan_b)
    db.commit()
    db.refresh(plan_b)

    return {
        "plan_b": plan_b,
        "diff": diff_rows,
        "utility_loss_total": utility_loss_total,
        "warnings": warnings,
        "delta_weekly_min": delta_weekly,
        "new_capacity_min": new_u,
    }
