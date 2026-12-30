from datetime import date
from typing import Any

from sqlalchemy import select

from sqlalchemy.orm import Session

from app.api.optimize import load_user_capacity, load_user_specs
from app.models.sprint import Sprint
from app.optimizer.blocks import BlocksInfeasible, generate_blocks
from app.optimizer.capacity import Capacity
from app.optimizer.types import ActivitySpec
from app.services.habit_service import compute_energy_profile
from app.services.ai_patch_service import (_blocked_from_events, _existing_events_from_sprint,
                                           _fixed_events_from_raw)
from app.optimizer.greedy import greedy_blocks
from app.services.plan_changes import carry_over, rebase_done


class ChoiceError(ValueError):
    pass


def build_allocation_map(
    specs: list[ActivitySpec], capacity: Capacity, pareto_solution: dict[str, Any]
) -> dict[int, int]:
    raw = pareto_solution.get("allocations") if isinstance(pareto_solution, dict) else None
    if not isinstance(raw, dict):
        raise ChoiceError("pareto_solution.allocations debe ser un objeto")
    by_id = {s.id: s for s in specs}
    allocations: dict[int, int] = {s.id: 0 for s in specs}
    for key, value in raw.items():
        try:
            aid = int(key)
            mins = int(value)
        except (TypeError, ValueError):
            raise ChoiceError("asignación inválida en pareto_solution")
        if aid not in by_id:
            raise ChoiceError(f"actividad {aid} no pertenece al usuario")
        if mins < 0 or mins > by_id[aid].max_min_week:
            raise ChoiceError(f"minutos fuera de rango para {by_id[aid].name}")
        allocations[aid] = mins
    if sum(allocations.values()) > capacity.U:
        raise ChoiceError(
            f"la asignación semanal ({sum(allocations.values())} min) excede la capacidad útil ({capacity.U} min)"
        )
    return allocations


def normalize_choice(
    specs: list[ActivitySpec], capacity: Capacity, pareto_solution: dict[str, Any]
) -> dict[str, Any]:
    allocations = build_allocation_map(specs, capacity, pareto_solution)
    normalized = {
        "allocations": {str(k): int(v) for k, v in allocations.items()},
        "axis_scores": pareto_solution.get("axis_scores", []),
        "solver": pareto_solution.get("solver", "milp"),
        "feasible": pareto_solution.get("feasible", True),
    }
    return normalized


def generate_for_choice(
    db: Session,
    user_id: int,
    start_date: date,
    timezone: str,
    pareto_solution: dict[str, Any],
    blocked_intervals: list[tuple[int, int]] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    specs = load_user_specs(db, user_id)
    if not specs:
        raise ChoiceError("No hay actividades activas")
    capacity = load_user_capacity(db, user_id)
    choice = normalize_choice(specs, capacity, pareto_solution)
    allocations = {int(k): int(v) for k, v in choice["allocations"].items()}
    energy_prof = compute_energy_profile(db, user_id)
    prev = db.scalar(select(Sprint).where(Sprint.user_id == user_id, Sprint.blocks_json.is_not(None))
                     .order_by(Sprint.created_at.desc(), Sprint.id.desc()).limit(1))
    events = _existing_events_from_sprint(prev)
    blocked_intervals = list(blocked_intervals or []) + _blocked_from_events(events, start_date, timezone)
    try:
        result = generate_blocks(
            specs,
            allocations,
            capacity,
            start_date,
            timezone=timezone,
            blocked_intervals=blocked_intervals,
            fixed_events=_fixed_events_from_raw(events, start_date, timezone),
            energy_profile=energy_prof["scores"],
        )
    except BlocksInfeasible:
        blocks, missed = greedy_blocks(
            specs, allocations, start_date,
            blocked_intervals + [(e["start_min"], e["end_min"])
                                 for e in _fixed_events_from_raw(events, start_date, timezone)])
        result = {"blocks": blocks, "deliverables": [], "energy_relaxed": True, "trimmed_pct": missed}
    choice["energy_relaxed"] = bool(result["energy_relaxed"])
    choice["energy_alignment_pct"] = int(result.get("energy_alignment_pct", 100))
    choice["peak_stage"] = result.get("peak_stage", "morning")
    choice["trimmed_pct"] = result["trimmed_pct"]
    choice["urgent_events"] = events
    if prev is not None:
        done = rebase_done(prev.blocks_json, (start_date - prev.start_date).days)
        result["blocks"] = carry_over(done, result["blocks"], 0)
    return choice, result["blocks"], result["deliverables"]


def choose_sprint(db: Session, sprint: Sprint, pareto_solution: dict[str, Any]) -> Sprint:
    choice, blocks, deliverables = generate_for_choice(
        db,
        sprint.user_id,
        sprint.start_date,
        sprint.timezone,
        pareto_solution,
    )
    sprint.pareto_choice_json = choice
    sprint.blocks_json = blocks
    sprint.deliverables_json = deliverables
    db.commit()
    db.refresh(sprint)
    return sprint
