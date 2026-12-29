from __future__ import annotations

import math
import random

from app.optimizer.types import ActivitySpec
from app.optimizer.utility import utility


def repair_allocation(
    values: list[int], specs: list[ActivitySpec], U: int
) -> list[int]:
    """Integer proportional repair + deterministic -1 decrement loop (§9.6)."""
    if U <= 0:
        return [0 for _ in specs]
    x = [max(0, min(int(v), int(s.max_min_week))) for v, s in zip(values, specs)]
    total = sum(x)
    if total <= U:
        return x
    excess = total - U
    cuts = [(v * excess) // total for v in x]
    x = [v - c for v, c in zip(x, cuts)]
    # Flooring leaves a tiny residual (< n); deterministic -1 loop guarantees sum(x) <= U.
    while sum(x) > U:
        i = max(range(len(x)), key=lambda j: (x[j], -j))
        if x[i] <= 0:
            break
        x[i] -= 1
    return x


def evaluate(
    specs: list[ActivitySpec], groups: list[list[int]], x: list[int]
) -> tuple[float, float, float]:
    scores = [0.0, 0.0, 0.0]
    for i, spec in enumerate(specs):
        u = utility(
            x[i], spec.min_min_week, spec.target_min_week, spec.max_min_week, spec.priority
        )
        for axis, members in enumerate(groups):
            if i in members:
                scores[axis] += u
                break
    return (scores[0], scores[1], scores[2])


def dominates(a: tuple[float, ...], b: tuple[float, ...]) -> bool:
    ge = all(a[j] >= b[j] - 1e-12 for j in range(len(a)))
    gt = any(a[j] > b[j] + 1e-12 for j in range(len(a)))
    return ge and gt


def fast_non_dominated_sort(points: list[tuple[float, ...]]) -> list[list[int]]:
    n = len(points)
    dominated_by: list[list[int]] = [[] for _ in range(n)]
    domination_count = [0] * n
    fronts: list[list[int]] = [[]]
    for i in range(n):
        for j in range(i + 1, n):
            if dominates(points[i], points[j]):
                dominated_by[i].append(j)
                domination_count[j] += 1
            elif dominates(points[j], points[i]):
                dominated_by[j].append(i)
                domination_count[i] += 1
    for i in range(n):
        if domination_count[i] == 0:
            fronts[0].append(i)
    current = 0
    while current < len(fronts) and fronts[current]:
        next_front: list[int] = []
        for i in fronts[current]:
            for j in dominated_by[i]:
                domination_count[j] -= 1
                if domination_count[j] == 0:
                    next_front.append(j)
        if next_front:
            fronts.append(next_front)
        current += 1
    return fronts


def crowding_distance(front: list[int], points: list[tuple[float, ...]]) -> dict[int, float]:
    if not front:
        return {}
    m = len(points[0]) if points else 3
    dist = {i: 0.0 for i in front}
    if len(front) <= 2:
        for i in front:
            dist[i] = float("inf")
        return dist
    for axis in range(m):
        ordered = sorted(front, key=lambda i: (points[i][axis], i))
        dist[ordered[0]] = float("inf")
        dist[ordered[-1]] = float("inf")
        lo = points[ordered[0]][axis]
        hi = points[ordered[-1]][axis]
        span = hi - lo
        if span <= 1e-12:
            continue
        for k in range(1, len(ordered) - 1):
            if math.isinf(dist[ordered[k]]):
                continue
            dist[ordered[k]] += (
                points[ordered[k + 1]][axis] - points[ordered[k - 1]][axis]
            ) / span
    return dist


def _sbx(
    p1: list[int],
    p2: list[int],
    specs: list[ActivitySpec],
    rng: random.Random,
    eta: float = 15.0,
    prob: float = 0.9,
) -> tuple[list[int], list[int]]:
    c1 = list(p1)
    c2 = list(p2)
    if rng.random() > prob:
        return c1, c2
    for i, spec in enumerate(specs):
        if rng.random() > 0.5:
            continue
        x1, x2 = float(p1[i]), float(p2[i])
        if abs(x1 - x2) <= 1e-9:
            continue
        u = rng.random()
        if u <= 0.5:
            beta = (2.0 * u) ** (1.0 / (eta + 1.0))
        else:
            beta = (1.0 / (2.0 * (1.0 - u))) ** (1.0 / (eta + 1.0))
        y1 = 0.5 * ((1.0 + beta) * x1 + (1.0 - beta) * x2)
        y2 = 0.5 * ((1.0 - beta) * x1 + (1.0 + beta) * x2)
        mx = spec.max_min_week
        c1[i] = int(round(min(float(mx), max(0.0, y1))))
        c2[i] = int(round(min(float(mx), max(0.0, y2))))
    return c1, c2


def _poly_mutation(
    child: list[int],
    specs: list[ActivitySpec],
    rng: random.Random,
    eta: float = 20.0,
    pm: float | None = None,
) -> list[int]:
    n = len(child)
    if pm is None:
        pm = 1.0 / max(1, n)
    out = list(child)
    for i, spec in enumerate(specs):
        if rng.random() >= pm:
            continue
        mx = spec.max_min_week
        if mx <= 0:
            continue
        y = float(out[i])
        delta1 = y / mx
        delta2 = (mx - y) / mx
        r = rng.random()
        if r < 0.5:
            val = 2.0 * r + (1.0 - 2.0 * r) * (1.0 - delta1) ** (eta + 1.0)
            delta = val ** (1.0 / (eta + 1.0)) - 1.0
        else:
            val = 2.0 * (1.0 - r) + 2.0 * (r - 0.5) * (1.0 - delta2) ** (eta + 1.0)
            delta = 1.0 - val ** (1.0 / (eta + 1.0))
        out[i] = int(round(min(float(mx), max(0.0, y + delta * mx))))
    return out


def run_nsga2(
    specs: list[ActivitySpec],
    groups: list[list[int]],
    U: int,
    seed: int = 42,
    population_size: int = 100,
    generations: int = 50,
    tournament_k: int = 2,
) -> dict:
    rng = random.Random(seed)
    axes_of: list[int] = [0] * len(specs)
    for axis, members in enumerate(groups):
        for idx in members:
            axes_of[idx] = axis

    # Initial random feasible population
    population: list[list[int]] = []
    for _ in range(population_size):
        raw = [rng.randint(0, s.max_min_week) for s in specs]
        population.append(repair_allocation(raw, specs, U))

    def eval_pop(pop: list[list[int]]) -> list[tuple[float, float, float]]:
        return [evaluate(specs, groups, x) for x in pop]

    objectives = eval_pop(population)

    for _ in range(generations):
        fronts = fast_non_dominated_sort(objectives)
        ranks: dict[int, int] = {}
        crowd: dict[int, float] = {}
        for rank, front in enumerate(fronts):
            cd = crowding_distance(front, objectives)
            for idx in front:
                ranks[idx] = rank
                crowd[idx] = cd.get(idx, 0.0)

        def pick() -> list[int]:
            best = rng.randrange(len(population))
            for _ in range(tournament_k - 1):
                cand = rng.randrange(len(population))
                if (ranks[cand], -crowd[cand]) < (ranks[best], -crowd[best]):
                    best = cand
            return population[best]

        offspring: list[list[int]] = []
        while len(offspring) < population_size:
            p1 = pick()
            p2 = pick()
            c1, c2 = _sbx(p1, p2, specs, rng)
            c1 = _poly_mutation(c1, specs, rng)
            c2 = _poly_mutation(c2, specs, rng)
            offspring.append(repair_allocation(c1, specs, U))
            if len(offspring) < population_size:
                offspring.append(repair_allocation(c2, specs, U))

        combined = population + offspring
        combined_obj = eval_pop(combined)
        combined_fronts = fast_non_dominated_sort(combined_obj)
        selected: list[int] = []
        for front in combined_fronts:
            cd = crowding_distance(front, combined_obj)
            if len(selected) + len(front) <= population_size:
                selected.extend(front)
            else:
                remaining = population_size - len(selected)
                ordered = sorted(front, key=lambda i: (-cd.get(i, 0.0), i))
                selected.extend(ordered[:remaining])
                break
            if len(selected) >= population_size:
                break
        population = [combined[i] for i in selected[:population_size]]
        objectives = eval_pop(population)

    feasible_flags = []
    for x in population:
        ok = sum(x) <= U and all(0 <= x[i] <= specs[i].max_min_week for i in range(len(specs)))
        feasible_flags.append(ok)
    return {
        "allocations": population,
        "objectives": [list(o) for o in objectives],
        "feasible": feasible_flags,
    }
