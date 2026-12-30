from datetime import date
from typing import Any

from sqlalchemy.orm import Session

from app.api.optimize import load_user_capacity, load_user_specs
from app.models.sprint import Sprint
from app.optimizer.blocks import BlocksInfeasible, generate_blocks
from app.optimizer.capacity import Capacity
from app.optimizer.types import ActivitySpec
from app.services.habit_service import compute_energy_profile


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
    try:
        result = generate_blocks(
            specs,
            allocations,
            capacity,
            start_date,
            timezone=timezone,
            blocked_intervals=blocked_intervals,
            energy_profile=energy_prof["scores"],
        )
    except BlocksInfeasible as exc:
        raise ChoiceError(exc.message)
    choice["energy_relaxed"] = bool(result["energy_relaxed"])
    choice["energy_alignment_pct"] = int(result.get("energy_alignment_pct", 100))
    choice["peak_stage"] = result.get("peak_stage", "morning")
    choice["trimmed_pct"] = result["trimmed_pct"]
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
