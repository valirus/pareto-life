from __future__ import annotations

import math
import time

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import lil_matrix

from app.optimizer.axes import partition_axes
from app.optimizer.nsga2 import dominates, run_nsga2
from app.optimizer.pareto import pareto_frontier, score_axes
from app.optimizer.types import ActivitySpec
from app.optimizer.utility import slopes, utility


def _weight_vectors() -> list[tuple[float, float, float]]:
    weights: list[tuple[float, float, float]] = []
    steps = 3
    for i in range(steps + 1):
        for j in range(steps + 1 - i):
            k = steps - i - j
            weights.append((i / steps, j / steps, k / steps))
    return weights


def _solve_weighted_sum(
    specs: list[ActivitySpec],
    groups: list[list[int]],
    U: int,
    weights: tuple[float, float, float],
) -> list[int] | None:
    n = len(specs)
    axis_of = [0] * n
    for axis, members in enumerate(groups):
        for idx in members:
            axis_of[idx] = axis
    nvar = 2 * n
    c = np.zeros(nvar)
    for i in range(n):
        c[n + i] = -float(weights[axis_of[i]])
    if not np.any(c):
        c[n:] = -1.0 / max(1, n)
    integrality = np.zeros(nvar)
    integrality[:n] = 1
    lb = np.zeros(nvar)
    ub = np.full(nvar, np.inf)
    for i, s in enumerate(specs):
        ub[i] = s.max_min_week
        ub[n + i] = (
            utility(
                s.max_min_week,
                s.min_min_week,
                s.target_min_week,
                s.max_min_week,
                s.priority,
            )
            + 1.0
        )
    rows: list[np.ndarray] = []
    lows: list[float] = []
    highs: list[float] = []
    row = np.zeros(nvar)
    row[:n] = 1.0
    rows.append(row)
    lows.append(-np.inf)
    highs.append(float(U))
    for i, s in enumerate(specs):
        s1, s2, s3 = slopes(s.priority)
        m, q = s.min_min_week, s.target_min_week
        for a, b in (
            (s1, 0.0),
            (s2, (s1 - s2) * m),
            (s3, (s1 - s2) * m + (s2 - s3) * q),
        ):
            row = np.zeros(nvar)
            row[n + i] = 1.0
            row[i] = -a
            rows.append(row)
            lows.append(-np.inf)
            highs.append(b)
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
    if res.x is None or res.status == 2:
        return None
    if not res.success and res.status != 0:
        return None
    return [int(round(v)) for v in res.x[:n]]


def _run_weighted_sum(
    specs: list[ActivitySpec], groups: list[list[int]], U: int
) -> dict:
    allocations: list[list[int]] = []
    objectives: list[tuple[float, float, float]] = []
    feasible: list[bool] = []
    for w in _weight_vectors():
        x = _solve_weighted_sum(specs, groups, U, w)
        if x is None:
            continue
        ok = sum(x) <= U and all(0 <= x[i] <= specs[i].max_min_week for i in range(len(specs)))
        allocations.append(x)
        scores = score_axes(specs, groups, x)
        objectives.append((scores[0], scores[1], scores[2]))
        feasible.append(ok)
    return {"allocations": allocations, "objectives": objectives, "feasible": feasible}


def _nondominated(points: list[tuple[float, ...]]) -> list[tuple[float, ...]]:
    unique: list[tuple[float, ...]] = []
    seen: set[tuple[float, ...]] = set()
    for p in points:
        key = tuple(round(float(v), 9) for v in p)
        if key in seen:
            continue
        seen.add(key)
        unique.append(tuple(float(v) for v in p))
    kept: list[tuple[float, ...]] = []
    for i, a in enumerate(unique):
        dominated = False
        for j, b in enumerate(unique):
            if i == j:
                continue
            if dominates(b, a):
                dominated = True
                break
        if not dominated:
            kept.append(a)
    kept.sort(key=lambda p: (-p[0], -p[1], -p[2]))
    return kept


def _hypervolume_2d(points: list[tuple[float, float]], ref: tuple[float, float]) -> float:
    r1, r2 = ref
    pts = sorted(
        [(float(x), float(y)) for x, y in points if x > r1 and y > r2],
        key=lambda p: (-p[0], -p[1]),
    )
    if not pts:
        return 0.0
    area = 0.0
    best_y = r2
    prev_x = pts[0][0]
    for x, y in pts:
        area += (prev_x - x) * (best_y - r2)
        if y > best_y:
            best_y = y
        prev_x = x
    area += (prev_x - r1) * (best_y - r2)
    return max(0.0, area)


def _hypervolume_3d(
    points: list[tuple[float, float, float]],
    ref: tuple[float, float, float],
    upper: tuple[float, float, float],
    seed: int = 42,
    samples_n: int = 100_000,
) -> float:
    low = np.array(ref, dtype=float)
    high = np.maximum(np.array(upper, dtype=float), low + 1e-9)
    volume = float(np.prod(high - low))
    if volume <= 0:
        return 0.0
    rng = np.random.default_rng(seed)
    samples = rng.uniform(low=low, high=high, size=(samples_n, 3))
    dominated = np.zeros(samples_n, dtype=bool)
    for p in points:
        p_arr = np.array(p, dtype=float)
        if np.all(p_arr <= low):
            continue
        dominated |= np.all(samples <= p_arr, axis=1)
    return float(dominated.mean() * volume)


def _spacing(points: list[tuple[float, ...]]) -> float:
    n = len(points)
    if n <= 1:
        return 0.0
    if n == 2:
        d = math.dist(points[0], points[1])
        return 0.0
    nearest: list[float] = []
    for i in range(n):
        best = float("inf")
        for j in range(n):
            if i == j:
                continue
            d = math.dist(points[i], points[j])
            if d < best:
                best = d
        nearest.append(best)
    mean = sum(nearest) / n
    var = sum((mean - d) ** 2 for d in nearest)
    return math.sqrt(var / (n - 1))


def _metrics(
    points: list[tuple[float, ...]],
    feasible_flags: list[bool],
    ref: list[float],
    upper: list[float],
    seed: int,
) -> dict:
    feasible_pct = (
        sum(1 for f in feasible_flags if f) / len(feasible_flags) if feasible_flags else 0.0
    )
    nd = _nondominated([tuple(float(v) for v in p) for p in points])
    pairs = [(0, 1), (0, 2), (1, 2)]
    hvs2 = [
        _hypervolume_2d([(p[i], p[j]) for p in nd], (ref[i], ref[j]))
        for i, j in pairs
    ]
    hv2 = sum(hvs2) / len(hvs2)
    hv3 = _hypervolume_3d(
        [(p[0], p[1], p[2]) for p in nd],
        (ref[0], ref[1], ref[2]),
        (upper[0], upper[1], upper[2]),
        seed=seed,
    )
    spacing = _spacing(nd)
    return {
        "nondominated": len(nd),
        "hypervolume_2D": round(hv2, 4),
        "hypervolume_3D": round(hv3, 4),
        "spacing": round(spacing, 4),
        "feasible_pct": round(feasible_pct, 4),
    }


def run_benchmark(specs: list[ActivitySpec], U: int, seed: int = 42) -> dict:
    groups = partition_axes(specs)
    rows: list[dict] = []

    # 1) Epsilon-constraint exact reference
    started = time.perf_counter()
    frontier = pareto_frontier(specs, U, solver="milp")
    epsilon_ms = round((time.perf_counter() - started) * 1000.0, 3)
    eps_points = [tuple(float(v) for v in sol["axis_scores"]) for sol in frontier["solutions"]]
    eps_feasible = [
        bool(
            sum(int(v) for v in sol["allocations"].values()) <= U
            and all(
                0 <= int(sol["allocations"].get(str(s.id), 0)) <= s.max_min_week
                for s in specs
            )
        )
        for sol in frontier["solutions"]
    ]

    # 2) Weighted-sum over 10 simplex weights
    started = time.perf_counter()
    ws = _run_weighted_sum(specs, groups, U)
    ws_ms = round((time.perf_counter() - started) * 1000.0, 3)

    # 3) NSGA-II pure Python deterministic
    started = time.perf_counter()
    ns = run_nsga2(specs, groups, U, seed=seed)
    ns_ms = round((time.perf_counter() - started) * 1000.0, 3)

    all_points = list(eps_points) + list(ws["objectives"]) + [
        tuple(p) for p in ns["objectives"]
    ]
    ideal = [float(v) for v in frontier["metrics"].get("ideal", [0.0, 0.0, 0.0])]
    nadir = [float(v) for v in frontier["metrics"].get("nadir", [0.0, 0.0, 0.0])]
    if all_points:
        ideal = [max([ideal[j]] + [p[j] for p in all_points]) for j in range(3)]
        nadir = [min([nadir[j]] + [p[j] for p in all_points]) for j in range(3)]
    margin = [max(1.0, 0.05 * abs(ideal[j] - nadir[j])) for j in range(3)]
    ref = [nadir[j] - margin[j] for j in range(3)]
    upper = [max(ideal[j], *(p[j] for p in all_points)) + 1e-6 for j in range(3)]

    methods = [
        ("epsilon-constraint", eps_points, eps_feasible, epsilon_ms),
        ("weighted-sum", ws["objectives"], ws["feasible"], ws_ms),
        (
            "nsga2",
            [tuple(p) for p in ns["objectives"]],
            ns["feasible"],
            ns_ms,
        ),
    ]
    for name, points, feasible, runtime_ms in methods:
        m = _metrics(points, feasible, ref, upper, seed)
        rows.append(
            {
                "method": name,
                "nondominated": m["nondominated"],
                "hypervolume_2D": m["hypervolume_2D"],
                "hypervolume_3D": m["hypervolume_3D"],
                "spacing": m["spacing"],
                "feasible_pct": m["feasible_pct"],
                "runtime_ms": runtime_ms,
            }
        )
    return {"methods": rows, "seed": seed}
