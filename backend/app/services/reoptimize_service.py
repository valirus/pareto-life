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
    """Returns (blocked_intervals, lost_waking_minutes_over_horizon)."""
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

    # Clip/merge blocked intervals for CP-SAT horizon.
    clipped: list[tuple[int, int]] = []
    for s, e in blocked:
        s = max(0, s)
        e = min(HORIZON_MIN + SLEEP_HORIZON_EXT, e)
        if e > s:
            clipped.append((s, e))
    merged_blocked = _merge(clipped)

    # Lost waking minutes within the 14-day horizon, merged to avoid double counting.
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
    if payload.lost_minutes is not None:
        delta_weekly = max(0, int(payload.lost_minutes))
    else:
        # 14-day horizon -> weekly capacity; round up to never over-allocate.
        delta_weekly = int(math.ceil(lost_waking / 2.0))
    new_u = max(0, capacity.U - delta_weekly)
    if new_u <= 0:
        raise CrisisError(
            "Capacidad insuficiente tras la crisis (infactible): la pérdida de "
            f"{delta_weekly} min/sem agota la capacidad previa de {capacity.U} min/sem "
            "(new_u = 0); no existe un Plan B factible. Reduce los minutos perdidos "
            "o amplía la capacidad útil antes de re-optimizar."
        )

    hard_mins = {
        spec.id: max(0, int(spec.min_min_week))
        for spec in specs
        if is_hard_min_anchor(spec)
    }
    anchor_total = sum(hard_mins.values())
    if anchor_total > new_u:
        details = ", ".join(
            f"{s.name}: min {s.min_min_week} min/sem" for s in specs
        )
        raise CrisisError(
            f"Capacidad insuficiente tras la crisis: capacidad nueva {new_u} min/sem, "
            f"mínimos duros de anclas {anchor_total} min/sem. Detalle por actividad: {details}"
        )

    x_vec, status = maximize_utility(specs, new_u, solver="milp", hard_mins=hard_mins)
    if x_vec is None:
        details = ", ".join(
            f"{s.name}: min {s.min_min_week} / target {s.target_min_week}" for s in specs
        )
        raise CrisisError(
            f"No se pudo re-optimizar con capacidad {new_u} min/sem (estado {status}). "
            f"Detalle por actividad: {details}"
        )
    alloc_b = {spec.id: int(x_vec[i]) for i, spec in enumerate(specs)}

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
                    "message": f"{spec.name}: déficit de {deficit} min bajo su mínimo semanal",
                }
            )

    try:
        result = generate_blocks(
            specs,
            alloc_b,
            capacity,
            sprint.start_date,
            timezone=sprint.timezone,
            blocked_intervals=blocked,
        )
    except BlocksInfeasible as exc:
        raise CrisisError(exc.message) from exc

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
        "lost_waking_min": lost_waking,
        "delta_weekly_min": delta_weekly,
        "new_capacity_min": new_u,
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
