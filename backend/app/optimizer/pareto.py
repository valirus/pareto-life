from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from ortools.sat.python import cp_model
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import lil_matrix

from app.optimizer.axes import partition_axes
from app.optimizer.types import ActivitySpec
from app.optimizer.utility import slopes, utility


@dataclass
class ParetoSolution:
    allocations: dict[int, int]
    axis_scores: list[float]
    solver: str
    feasible: bool = True

    def to_dict(self) -> dict:
        return {
            "allocations": {str(k): int(v) for k, v in self.allocations.items()},
            "axis_scores": [round(s, 6) for s in self.axis_scores],
            "solver": self.solver,
            "feasible": self.feasible,
        }


def score_axes(specs: list[ActivitySpec], groups: list[list[int]], x: list[int]) -> list[float]:
    scores = []
    for group in groups:
        total = 0.0
        for i in group:
            s = specs[i]
            total += utility(x[i], s.min_min_week, s.target_min_week, s.max_min_week, s.priority)
        scores.append(total)
    return scores


def _dedupe_and_filter(solutions: list[ParetoSolution]) -> list[ParetoSolution]:
    by_x: dict[tuple[int, ...], ParetoSolution] = {}
    for sol in solutions:
        key = tuple(sorted(sol.allocations.items()))
        if key not in by_x:
            by_x[key] = sol
    candidates = list(by_x.values())
    kept: list[ParetoSolution] = []
    for a in candidates:
        dominated = False
        for b in candidates:
            if a is b:
                continue
            ge = all(b.axis_scores[j] >= a.axis_scores[j] - 1e-9 for j in range(3))
            gt = any(b.axis_scores[j] > a.axis_scores[j] + 1e-9 for j in range(3))
            if ge and gt:
                dominated = True
                break
        if not dominated:
            kept.append(a)
    kept.sort(key=lambda s: (-s.axis_scores[0], -s.axis_scores[1], -s.axis_scores[2]))
    return kept


def _solve_milp(
    specs: list[ActivitySpec],
    groups: list[list[int]],
    U: int,
    eps: dict[int, float] | None = None,
    objective_axis: int = 0,
    slack: bool = False,
    maximize_all: bool = False,
    hard_mins: dict[int, int] | None = None,
    hard_maxs: dict[int, int] | None = None,
):
    n = len(specs)
    hard_mins = hard_mins or {}
    hard_maxs = hard_maxs or {}
    if sum(max(0, int(hard_mins.get(s.id, 0))) for s in specs) > U:
        return None, "infeasible"
    # vars: x_0..x_{n-1}, t_0..t_{n-1}
    nvar = 2 * n
    c = np.zeros(nvar)
    if maximize_all:
        c[n:] = -1.0
    else:
        for i in groups[objective_axis]:
            c[n + i] = -1.0

    integrality = np.zeros(nvar)
    integrality[:n] = 1
    lb = np.zeros(nvar)
    ub = np.full(nvar, np.inf)
    for i, s in enumerate(specs):
        lo = max(0, int(hard_mins.get(s.id, 0)))
        hi = min(s.max_min_week, int(hard_maxs.get(s.id, s.max_min_week)))
        if lo > hi:
            return None, "infeasible"
        lb[i] = lo
        ub[i] = hi
        ub[n + i] = utility(s.max_min_week, s.min_min_week, s.target_min_week, s.max_min_week, s.priority) + 1.0

    rows = []
    lows = []
    highs = []
    # sum x <= U
    row = np.zeros(nvar)
    row[:n] = 1.0
    rows.append(row)
    lows.append(-np.inf)
    highs.append(float(U))

    for i, s in enumerate(specs):
        s1, s2, s3 = slopes(s.priority)
        m, q = s.min_min_week, s.target_min_week
        # t_i <= a*x_i + b  =>  t_i - a*x_i <= b
        for a, b in ((s1, 0.0), (s2, (s1 - s2) * m), (s3, (s1 - s2) * m + (s2 - s3) * q)):
            row = np.zeros(nvar)
            row[n + i] = 1.0
            row[i] = -a
            rows.append(row)
            lows.append(-np.inf)
            highs.append(b)

    eps = eps or {}
    for axis, value in eps.items():
        row = np.zeros(nvar)
        for i in groups[axis]:
            row[n + i] = 1.0
        rows.append(row)
        lows.append(float(value))
        highs.append(np.inf)

    if slack:
        # add sigma_j >=0 for axes 1,2; sum t_i + sigma_j >= eps_j, minimize sum sigma
        for axis in (1, 2):
            value = float(eps.get(axis, 0.0))
            row = np.zeros(nvar)
            for i in groups[axis]:
                row[n + i] = 1.0
            rows.append(row)
            lows.append(value)
            highs.append(np.inf)

    A = lil_matrix((len(rows), nvar))
    for r_idx, r in enumerate(rows):
        A[r_idx, :] = r
    res = milp(
        c=c,
        integrality=integrality,
        bounds=Bounds(lb, ub),
        constraints=LinearConstraint(A.tocsc(), np.array(lows), np.array(highs)),
        options={"time_limit": 5, "mip_rel_gap": 0.001},
    )
    if res.status == 2 or res.x is None:
        return None, "infeasible"
    if not res.success and res.status != 0:
        return None, "error"
    x = [int(round(v)) for v in res.x[:n]]
    return x, "ok"


def _solve_cpsat(
    specs: list[ActivitySpec],
    groups: list[list[int]],
    U: int,
    eps: dict[int, float] | None = None,
    objective_axis: int = 0,
    maximize_all: bool = False,
    hard_mins: dict[int, int] | None = None,
    hard_maxs: dict[int, int] | None = None,
):
    L = 50
    model = cp_model.CpModel()
    n = len(specs)
    hard_mins = hard_mins or {}
    hard_maxs = hard_maxs or {}
    if sum(max(0, int(hard_mins.get(s.id, 0))) for s in specs) > U:
        return None, "infeasible"
    for s in specs:
        lo = max(0, int(hard_mins.get(s.id, 0)))
        hi = min(s.max_min_week, int(hard_maxs.get(s.id, s.max_min_week)))
        if lo > hi:
            return None, "infeasible"
    x = [
        model.new_int_var(
            max(0, int(hard_mins.get(s.id, 0))),
            min(s.max_min_week, int(hard_maxs.get(s.id, s.max_min_week))),
            f"x_{i}",
        )
        for i, s in enumerate(specs)
    ]
    t = []
    for i, s in enumerate(specs):
        su = utility(s.max_min_week, s.min_min_week, s.target_min_week, s.max_min_week, s.priority)
        t.append(model.new_int_var(0, int(math.ceil(su * L)), f"t_{i}"))
    model.add(sum(x) <= U)
    for i, s in enumerate(specs):
        p = s.priority
        m, q = s.min_min_week, s.target_min_week
        # scaled by L: slopes * L = p*(10,4,1)
        model.add(t[i] <= 10 * p * x[i])
        model.add(t[i] <= 6 * p * m + 4 * p * x[i])
        model.add(t[i] <= 6 * p * m + 3 * p * q + p * x[i])

    eps = eps or {}
    for axis, value in eps.items():
        model.add(
            sum(t[i] for i in groups[axis]) >= int(math.ceil(float(value) * L - 1e-7))
        )
    if maximize_all:
        model.maximize(sum(t))
    else:
        model.maximize(sum(t[i] for i in groups[objective_axis]))
    solver = cp_model.CpSolver()
    solver.parameters.random_seed = 42
    solver.parameters.max_time_in_seconds = 5.0
    solver.parameters.num_search_workers = 1
    status = solver.solve(model)
    if status in (cp_model.INFEASIBLE, cp_model.MODEL_INVALID):
        return None, "infeasible"
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return None, "error"
    return [int(solver.value(v)) for v in x], "ok"


def _explain_infeasibility(
    specs: list[ActivitySpec], groups: list[list[int]], U: int, eps: dict[int, float], solver: str
) -> list[dict]:
    """Re-solve with slacks sigma_j >= 0 minimizing sum sigma_j."""
    n = len(specs)
    L = 50
    if solver == "cpsat":
        model = cp_model.CpModel()
        x = [model.new_int_var(0, s.max_min_week, f"x_{i}") for i, s in enumerate(specs)]
        t = []
        for i, s in enumerate(specs):
            su = utility(s.max_min_week, s.min_min_week, s.target_min_week, s.max_min_week, s.priority)
            t.append(model.new_int_var(0, int(math.ceil(su * L)), f"t_{i}"))
        model.add(sum(x) <= U)
        for i, s in enumerate(specs):
            p = s.priority
            m, q = s.min_min_week, s.target_min_week
            model.add(t[i] <= 10 * p * x[i])
            model.add(t[i] <= 6 * p * m + 4 * p * x[i])
            model.add(t[i] <= 6 * p * m + 3 * p * q + p * x[i])
        sigmas = {}
        eps_items = sorted(eps.items())[:2]
        for k, (axis, value) in enumerate(eps_items):
            sig = model.new_int_var(0, 100000, f"sigma_{axis}")
            sigmas[axis] = sig
            model.add(sum(t[i] for i in groups[axis]) + sig >= int(math.ceil(float(value) * L)))
        model.minimize(sum(sigmas.values()))
        solver_obj = cp_model.CpSolver()
        solver_obj.parameters.random_seed = 42
        solver_obj.parameters.max_time_in_seconds = 5.0
        solver_obj.parameters.num_search_workers = 1
        status = solver_obj.solve(model)
        out = []
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            for axis in sigmas:
                d = solver_obj.value(sigmas[axis]) / L
                if d > 1e-6:
                    out.append(
                        {
                            "axis": axis + 1,
                            "deficit_utility": round(d, 4),
                            "message": f"faltan {round(d, 4)} unidades de utilidad en el eje {axis + 1}",
                        }
                    )
        return out

    # MILP fallback with slack variables
    nvar = 3 * n + 2
    c = np.zeros(nvar)
    c[2 * n :] = 1.0
    integrality = np.zeros(nvar)
    integrality[:n] = 1
    lb = np.zeros(nvar)
    ub = np.full(nvar, np.inf)
    for i, s in enumerate(specs):
        ub[i] = s.max_min_week
        su = utility(s.max_min_week, s.min_min_week, s.target_min_week, s.max_min_week, s.priority)
        ub[n + i] = su + 1.0
    rows, lows, highs = [], [], []
    row = np.zeros(nvar)
    row[:n] = 1.0
    rows.append(row); lows.append(-np.inf); highs.append(float(U))
    for i, s in enumerate(specs):
        s1, s2, s3 = slopes(s.priority)
        m, q = s.min_min_week, s.target_min_week
        for a, b in ((s1, 0.0), (s2, (s1 - s2) * m), (s3, (s1 - s2) * m + (s2 - s3) * q)):
            row = np.zeros(nvar)
            row[n + i] = 1.0
            row[i] = -a
            rows.append(row); lows.append(-np.inf); highs.append(b)
    for k, (axis, value) in enumerate(sorted(eps.items())[:2]):
        row = np.zeros(nvar)
        for i in groups[axis]:
            row[n + i] = 1.0
        row[2 * n + k] = 1.0
        rows.append(row); lows.append(float(value)); highs.append(np.inf)
    A = lil_matrix((len(rows), nvar))
    for r_idx, r in enumerate(rows):
        A[r_idx, :] = r
    res = milp(
        c=c,
        integrality=integrality,
        bounds=Bounds(lb, ub),
        constraints=LinearConstraint(A.tocsc(), np.array(lows), np.array(highs)),
        options={"time_limit": 5},
    )
    out = []
    if res.x is not None:
        for k, (axis, _) in enumerate(sorted(eps.items())[:2]):
            d = float(res.x[2 * n + k])
            if d > 1e-5:
                out.append(
                    {
                        "axis": axis + 1,
                        "deficit_utility": round(d, 4),
                        "message": f"faltan {round(d, 4)} unidades de utilidad en el eje {axis + 1}",
                    }
                )
    return out


def _anchor_hard_maxs(specs: list[ActivitySpec]) -> dict[int, int]:
    """Cap daily anchors to the 14-day block generator's schedulable ceiling."""
    caps: dict[int, int] = {}
    for s in specs:
        if s.kind != "anchor_daily":
            continue
        lname = s.name.strip().lower()
        if lname.startswith("dormir"):
            caps[s.id] = min(s.max_min_week, 7 * s.chunk_max)
        elif lname.startswith("comer"):
            caps[s.id] = min(s.max_min_week, 21 * s.chunk_max)
    return caps


def maximize_utility(
    specs: list[ActivitySpec],
    U: int,
    solver: str = "milp",
    objective_axis: int | None = None,
    hard_mins: dict[int, int] | None = None,
) -> tuple[list[int], str]:
    groups = partition_axes(specs)
    solver_fn = _solve_cpsat if solver == "cpsat" else _solve_milp
    if objective_axis is None:
        x, status = solver_fn(specs, groups, U, maximize_all=True, hard_mins=hard_mins)
    else:
        x, status = solver_fn(
            specs, groups, U, objective_axis=objective_axis, hard_mins=hard_mins
        )
    if x is None:
        return None, status
    return x, status


def solve_epsilon_with_explanation(
    specs: list[ActivitySpec], U: int, eps: dict[int, float], solver: str = "milp"
) -> dict:
    groups = partition_axes(specs)
    solver_fn = _solve_cpsat if solver == "cpsat" else _solve_milp
    x, status = solver_fn(specs, groups, U, eps=eps)
    if x is None:
        return {
            "feasible": False,
            "explanations": _explain_infeasibility(specs, groups, U, eps, solver),
        }
    return {
        "feasible": True,
        "allocations": {specs[i].id: int(x[i]) for i in range(len(specs))},
        "axis_scores": score_axes(specs, groups, x),
    }


def pareto_frontier(
    specs: list[ActivitySpec],
    U: int,
    solver: str = "milp",
    time_limit_note: bool = False,
) -> dict:
    if solver not in ("milp", "cpsat"):
        solver = "milp"
    groups = partition_axes(specs)
    solver_fn = _solve_cpsat if solver == "cpsat" else _solve_milp

    # Each activity's minimum band is a hard floor so every frontier point is
    # schedulable downstream: anchor block generators require T = 2*x within
    # [n*chunk_min, n*chunk_max] (e.g. Comer needs 42 blocks of 25-45 min).
    hard_mins = {s.id: s.min_min_week for s in specs}
    anchor_maxs = _anchor_hard_maxs(specs)
    hard_maxs = {
        s.id: min(anchor_maxs.get(s.id, s.max_min_week), s.max_min_week, s.target_min_week)
        for s in specs
    }
    hard_mins = {i: min(v, hard_maxs[i]) for i, v in hard_mins.items()}
    total_min = sum(hard_mins.values())
    if total_min > U:  # ni los mínimos caben: se reducen en la misma proporción
        hard_mins = {i: v * U // total_min for i, v in hard_mins.items()}

    if sum(hard_maxs.values()) <= U:  # todo cabe: una sola respuesta, sin barrido
        x = [hard_maxs[s.id] for s in specs]
        scores = score_axes(specs, groups, x)
        only = ParetoSolution({s.id: hard_maxs[s.id] for s in specs}, scores, solver)
        return {
            "solutions": [only.to_dict()],
            "metrics": {"ideal": scores, "nadir": scores, "n_solutions": 1,
                        "capacity_util": U, "solver": solver},
            "runtime_ms": 0,
            "infeasible_eps": [],
        }

    ideal: list[float] = []
    anchors: list[list[int]] = []
    for axis in range(3):
        x, status = solver_fn(
            specs, groups, U, objective_axis=axis, maximize_all=(not groups[axis]), hard_mins=hard_mins, hard_maxs=hard_maxs
        )
        if x is None:
            # If single-axis objective infeasible (shouldn't happen with x=0), use zeros
            x = [0] * len(specs)
        anchors.append(x)
        ideal.append(score_axes(specs, groups, x)[axis])
    # nadir approximated componentwise from individual optima (lowest cross value)
    nadir = [0.0, 0.0, 0.0]
    for j in range(3):
        vals = [score_axes(specs, groups, anchors[k])[j] for k in range(3)]
        nadir[j] = min(vals + [ideal[j]])

    def _eps_at(axis: int, tau: float) -> float:
        return nadir[axis] + tau * (ideal[axis] - nadir[axis])

    # ε-constraint sweep: for each objective axis, sweep both constrained axes
    eps_points: list[tuple[int, dict[int, float]]] = []
    for obj in range(3):
        others = [a for a in range(3) if a != obj]
        for tau in (0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95):
            eps_points.append(
                (obj, {others[0]: _eps_at(others[0], tau), others[1]: _eps_at(others[1], tau)})
            )
        for hi, lo in ((0.75, 0.15), (0.75, 0.35), (0.5, 0.25), (0.9, 0.5)):
            eps_points.append(
                (obj, {others[0]: _eps_at(others[0], hi), others[1]: _eps_at(others[1], lo)})
            )
            eps_points.append(
                (obj, {others[0]: _eps_at(others[0], lo), others[1]: _eps_at(others[1], hi)})
            )

    raw: list[ParetoSolution] = []
    infeasible_eps: list[dict] = []
    for obj, eps in eps_points:
        if not groups[obj]:
            continue
        x, status = solver_fn(specs, groups, U, eps=eps, objective_axis=obj, hard_mins=hard_mins, hard_maxs=hard_maxs)
        if x is None:
            detail = _explain_infeasibility(specs, groups, U, eps, solver)
            infeasible_eps.append(
                {
                    "eps": {f"axis_{k+1}": round(v, 4) for k, v in eps.items()},
                    "details": detail,
                }
            )
            continue
        feasible = sum(x) <= U and all(0 <= x[i] <= specs[i].max_min_week for i in range(len(specs)))
        scores = score_axes(specs, groups, x)
        raw.append(
            ParetoSolution(
                allocations={specs[i].id: int(x[i]) for i in range(len(specs))},
                axis_scores=scores,
                solver=solver,
                feasible=feasible,
            )
        )

    frontier = _dedupe_and_filter(raw)
    # keep the axis anchors too if non-dominated (threshold should already cover high values)
    return {
        "solutions": [s.to_dict() for s in frontier],
        "metrics": {
            "ideal": [round(v, 4) for v in ideal],
            "nadir": [round(v, 4) for v in nadir],
            "n_solutions": len(frontier),
            "capacity_util": U,
            "solver": solver,
        },
        "runtime_ms": 0,
        "infeasible_eps": infeasible_eps,
    }
