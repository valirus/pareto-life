from __future__ import annotations

import time
from dataclasses import dataclass, field
from datetime import date

from ortools.sat.python import cp_model

from app.optimizer.capacity import HORIZON_MIN, Capacity
from app.optimizer.fallback import fill_gaps
from app.optimizer.types import ActivitySpec

H = HORIZON_MIN
COMER_WINDOWS = ((420, 570), (750, 870), (1140, 1260))  # 07:00-09:30, 12:30-14:30, 19:00-21:00
AWAKE_START = 390          # 06:30
AWAKE_END = 1350           # 22:30
RELAXED_AWAKE_START = 360  # 06:00 (nunca madrugada 00:00-05:59)
RELAXED_AWAKE_END = 1365   # 22:45

# Etapas reales del día (minutos desde medianoche)
DAY_STAGES: tuple[tuple[str, int, int], ...] = (
    ("morning", 360, 690),     # 06:00 - 11:30
    ("midday", 690, 870),      # 11:30 - 14:30
    ("afternoon", 870, 1110),  # 14:30 - 18:30
    ("evening", 1110, 1365),   # 18:30 - 22:45
)
DEFAULT_ENERGY_PROFILE: dict[str, float] = {
    "morning": 4.2,
    "midday": 3.4,
    "afternoon": 2.9,
    "evening": 2.4,
}


class BlocksInfeasible(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


def _parse_min(value) -> int:
    if isinstance(value, (int, float)):
        return int(value)
    s = str(value).strip()
    if ":" in s:
        hh, mm = s.split(":", 1)
        return int(hh) * 60 + int(mm)
    return int(s)


def _n_blocks(T: int, cmin: int, cmax: int) -> int:
    if T <= 0:
        return 0
    if T < cmin:
        raise BlocksInfeasible(
            f"la actividad no admite {T} minutos con bloques de {cmin}-{cmax} min"
        )
    n_max = (T + cmin - 1) // cmin
    for n in range(1, n_max + 1):
        if n * cmax >= T and n * cmin <= T:
            return n
    raise BlocksInfeasible(
        f"la actividad no admite {T} minutos con bloques de {cmin}-{cmax} min"
    )


def _is_dormir(spec: ActivitySpec) -> bool:
    return spec.kind == "anchor_daily" and (
        spec.energy == "rest" or spec.name.strip().lower().startswith("dormir")
    )


def _is_comer(spec: ActivitySpec) -> bool:
    return spec.kind == "anchor_daily" and spec.name.strip().lower().startswith("comer")


def _stage_for_minute(min_of_day: int) -> str:
    for name, lo, hi in DAY_STAGES:
        if lo <= min_of_day < hi:
            return name
    return "evening" if min_of_day >= 1110 else "morning"


def _stage_penalty(spec: ActivitySpec, stage_name: str, profile: dict[str, float]) -> int:
    scores = {k: float(profile.get(k, DEFAULT_ENERGY_PROFILE[k])) for k, _, _ in DAY_STAGES}
    max_s = max(scores.values())
    min_s = min(scores.values())
    s_val = scores[stage_name]
    pri = max(1, min(5, int(spec.priority)))

    if spec.energy == "high":
        # Alta concentración: prioridad 5 tiene 5x más fuerza para reclamar el pico de energía
        return int(round(pri * 28.0 * (max_s - s_val)))
    if spec.energy == "medium":
        target = 0.65 * max_s + 0.35 * min_s
        return int(round(pri * 12.0 * abs(s_val - target)))
    if spec.energy == "low":
        # Baja energía: prefiere valles para no robar el pico de energía a tareas exigentes
        return int(round(pri * 15.0 * (s_val - min_s)))
    if spec.energy == "rest":
        order = {"evening": 0, "afternoon": 35, "midday": 70, "morning": 110}
        return pri * order.get(stage_name, 50)
    return 0


def _anchor_target(T: int, n: int, cmin: int, cmax: int, name: str) -> int:
    lo, hi = n * cmin, n * cmax
    if T < lo:
        raise BlocksInfeasible(
            f"{name}: la asignación semanal {T // 2} min/sem exige {T} min en 14 días, "
            f"por debajo del mínimo de {n} bloques de {cmin}-{cmax} min ({lo} min)"
        )
    if T > hi:
        raise BlocksInfeasible(
            f"{name}: la asignación semanal {T // 2} min/sem exige {T} min en 14 días, "
            f"por encima del máximo de {n} bloques de {cmin}-{cmax} min ({hi} min)"
        )
    return T


@dataclass
class _PlanBlock:
    spec: ActivitySpec
    idx: int
    dur: object  # IntVar in stage A, int in stage B
    fixed_day: int | None = None
    window: tuple[int, int] | None = None
    is_day: list = field(default_factory=list)
    day: int | None = None


@dataclass
class _ScheduledBlock:
    plan: _PlanBlock
    start: object
    end: object
    interval: object


def _plan_days(
    specs: list[ActivitySpec],
    allocations: dict[int, int],
    capacity: Capacity,
    start_date: date,
    time_limit: float,
    num_search_workers: int,
    force_mode: str | None = None,
    max_long_per_day: int | None = None,
    max_awake_per_day: list[int] | None = None,
):
    def _solve_once(_mode: str, budget: float):
        model = cp_model.CpModel()
        plans: list[_PlanBlock] = []
        day_load: list[list] = [[] for _ in range(14)]
        awake_load: list[list] = [[] for _ in range(14)]
        blocks_by_spec: dict[int, list[_PlanBlock]] = {}
        used_fixed = False
        long_by_day: list[list] = [[] for _ in range(14)]

        for spec in sorted(specs, key=lambda s: (-s.priority, s.id, s.name)):
            x = int(allocations.get(spec.id, 0) or 0)
            if x <= 0:
                continue
            T = 2 * x
            cmin, cmax = spec.chunk_min, spec.chunk_max
            if cmin < 1 or cmin > cmax:
                raise BlocksInfeasible(f"{spec.name}: rango de bloques inválido")
            act_plans: list[_PlanBlock] = []

            if _is_dormir(spec):
                n = 14
                eff_cmin = cmin if n * cmin <= T else max(60, min(cmin, T // n))
                eff_cmax = cmax if T <= n * cmax else min(720, max(cmax, (T + n - 1) // n))
                target = _anchor_target(T, n, eff_cmin, eff_cmax, spec.name)
                durs = []
                for d in range(14):
                    dur = model.new_int_var(eff_cmin, eff_cmax, f"sleep_d_{d}")
                    b = _PlanBlock(spec, d, dur, fixed_day=d)
                    plans.append(b)
                    act_plans.append(b)
                    durs.append(dur)
                    day_load[d].append(dur)
                model.add(sum(durs) == target)
            elif _is_comer(spec) and 42 * 15 <= T <= 42 * min(we - ws for ws, we in COMER_WINDOWS):
                n = 42
                win_min_span = min(we - ws for ws, we in COMER_WINDOWS)
                eff_cmin = cmin if n * cmin <= T else max(15, min(cmin, T // n))
                eff_cmax = cmax if T <= n * cmax else min(win_min_span, max(cmax, (T + n - 1) // n))
                max_win = min(eff_cmax, win_min_span)
                if max_win < eff_cmin:
                    raise BlocksInfeasible(f"{spec.name}: bloque mínimo no cabe en ventana de comida")
                target = _anchor_target(T, n, eff_cmin, eff_cmax, spec.name)
                durs = []
                idx = 0
                for d in range(14):
                    for ws, we in COMER_WINDOWS:
                        max_d = min(eff_cmax, we - ws)
                        if max_d < eff_cmin:
                            raise BlocksInfeasible(f"{spec.name}: ventana de comida inválida")
                        dur = model.new_int_var(eff_cmin, max_d, f"comer_d_{idx}")
                        b = _PlanBlock(spec, idx, dur, fixed_day=d, window=(ws, we))
                        plans.append(b)
                        act_plans.append(b)
                        durs.append(dur)
                        day_load[d].append(dur)
                        awake_load[d].append(dur)
                        idx += 1
                model.add(sum(durs) == target)
            else:
                n = _n_blocks(T, cmin, cmax)
                if n == 0:
                    continue
                use_fixed = (_mode == "fixed") and (n * cmin <= T <= n * cmax)
                if use_fixed:
                    used_fixed = True
                    q, r = divmod(T, n)
                    fixed_durs = [q + (1 if bi < r else 0) for bi in range(n)]
                    day_exprs = []
                    for bi, fdur in enumerate(fixed_durs):
                        is_day = [model.new_bool_var(f"isday_{spec.id}_{bi}_{d}") for d in range(14)]
                        model.add_exactly_one(is_day)
                        b = _PlanBlock(spec, bi, fdur, is_day=is_day)
                        plans.append(b)
                        act_plans.append(b)
                        for d in range(14):
                            day_load[d].append(fdur * is_day[d])
                            awake_load[d].append(fdur * is_day[d])
                            if fdur > 195:
                                long_by_day[d].append(is_day[d])
                        day_expr = sum(d * is_day[d] for d in range(14))
                        day_exprs.append(day_expr)
                        if bi > 0 and fixed_durs[bi] == fixed_durs[bi - 1]:
                            model.add(day_exprs[bi - 1] <= day_exprs[bi])
                else:
                    durs = []
                    for bi in range(n):
                        dur = model.new_int_var(cmin, cmax, f"dur_{spec.id}_{bi}")
                        is_day = [model.new_bool_var(f"isday_{spec.id}_{bi}_{d}") for d in range(14)]
                        model.add_exactly_one(is_day)
                        b = _PlanBlock(spec, bi, dur, is_day=is_day)
                        plans.append(b)
                        act_plans.append(b)
                        durs.append(dur)
                        contribs = []
                        for d in range(14):
                            contrib = model.new_int_var(0, cmax, f"dload_{spec.id}_{bi}_{d}")
                            model.add(contrib >= cmin * is_day[d])
                            model.add(contrib <= cmax * is_day[d])
                            contribs.append(contrib)
                            day_load[d].append(contrib)
                            awake_load[d].append(contrib)
                            if max_long_per_day is not None:
                                if cmin > 195:
                                    long_by_day[d].append(is_day[d])
                                elif cmax > 195:
                                    is_long = model.new_bool_var(f"islong_{spec.id}_{bi}_{d}")
                                    model.add(contrib >= 196).only_enforce_if(is_long)
                                    model.add(contrib <= 195).only_enforce_if(is_long.Not())
                                    long_by_day[d].append(is_long)
                        model.add(sum(contribs) == dur)
                    model.add(sum(durs) == T)

                if spec.kind == "flexible_deliverable":
                    target_days = min(n // 2, 5)
                    if target_days > 0:
                        for week in (0, 1):
                            presence_vars = []
                            for d in range(week * 7, week * 7 + 7):
                                p_day = model.new_bool_var(f"pres_{spec.id}_{week}_{d}")
                                model.add_max_equality(p_day, [b.is_day[d] for b in act_plans])
                                presence_vars.append(p_day)
                            model.add(sum(presence_vars) >= target_days)

            blocks_by_spec[spec.id] = act_plans

        for d in range(14):
            model.add(sum(day_load[d]) <= capacity.U_d)
            if max_awake_per_day is not None and awake_load[d]:
                model.add(sum(awake_load[d]) <= max_awake_per_day[d])
            if max_long_per_day is not None and len(long_by_day[d]) > max_long_per_day:
                model.add(sum(long_by_day[d]) <= max_long_per_day)

        # Repartir: mitad por semana y, si se puede, una sesión por día
        spread = []
        for acts in blocks_by_spec.values():
            flex = [b for b in acts if b.is_day]
            if len(flex) < 2:
                continue
            for w in (0, 1):
                over = model.new_int_var(0, len(flex), "")
                model.add(over >= sum(b.is_day[d] for b in flex for d in range(w * 7, w * 7 + 7)) - (len(flex) + 1) // 2)
                spread.append(10 * over)
            for d in range(14):
                extra = model.new_int_var(0, len(flex), "")
                model.add(extra >= sum(b.is_day[d] for b in flex) - 1)
                spread.append(3 * extra)
        if spread:
            model.minimize(sum(spread))

        if _mode == "fixed" and not used_fixed:
            return None
        solver = cp_model.CpSolver()
        solver.parameters.random_seed = 42
        solver.parameters.max_time_in_seconds = budget
        solver.parameters.num_search_workers = num_search_workers
        status = solver.solve(model)
        return solver, status, plans

    if force_mode is not None:
        forced = _solve_once(force_mode, time_limit)
        if forced is None:
            raise BlocksInfeasible(f"modo {force_mode} no aplicable para repartir bloques")
        solver, status, plans = forced
    else:
        linear_budget = min(time_limit, 10.0) if time_limit > 10.0 else time_limit
        solver, status, plans = _solve_once("linear", linear_budget)
        if status == cp_model.UNKNOWN:
            fallback = _solve_once("fixed", time_limit)
            if fallback is not None:
                solver, status, plans = fallback
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise BlocksInfeasible(
            f"No alcanza el tiempo para acomodar todo. Quita horas a alguna actividad (estado {solver.status_name(status)})"
        )
    for b in plans:
        b.dur = int(b.dur) if isinstance(b.dur, int) else int(solver.value(b.dur))
        if b.fixed_day is not None:
            b.day = b.fixed_day
        else:
            b.day = next(d for d in range(14) if solver.value(b.is_day[d]))
    return plans


def _schedule_times(
    plans: list[_PlanBlock],
    start_date: date,
    blocked_intervals: list[tuple[int, int]],
    energy_hard: bool,
    time_limit: float,
    num_search_workers: int,
    energy_profile: dict[str, float] | None = None,
    preferred_tod: dict[int, int] | None = None,
):
    anchors = dict(preferred_tod or {})
    profile = energy_profile or DEFAULT_ENERGY_PROFILE
    model = cp_model.CpModel()
    scheduled: list[_ScheduledBlock] = []
    objective_terms = []

    for b in plans:
        spec = b.spec
        dur = int(b.dur)
        day = int(b.day)
        day_base = day * 1440
        window = None

        if _is_dormir(spec):
            lo = day_base + (1260 if 1290 + dur > 1440 + 450 else 1290)
            hi = day_base + 1380
        elif _is_comer(spec) and b.window is not None:
            ws, we = b.window
            w_start, w_end = day_base + ws, day_base + we
            # Si un evento fijo bloquea la ventana de comida, amplía el margen para no volver inviable el día
            has_clash = any(bs < w_end and be > w_start for bs, be in blocked_intervals)
            if has_clash:
                w_start = max(day_base + RELAXED_AWAKE_START, w_start - 120)
                w_end = min(day_base + RELAXED_AWAKE_END, w_end + 120)
            lo = w_start
            hi = w_end - dur
            window = (w_start, w_end)
        else:
            if energy_hard:
                lo = day_base + AWAKE_START
                hi = day_base + AWAKE_END - dur
            else:
                lo = day_base + RELAXED_AWAKE_START
                hi = day_base + RELAXED_AWAKE_END - dur
                if lo > hi and dur <= 1440:
                    lo = day_base
                    hi = day_base + 1440 - dur

        if lo > hi:
            if energy_hard and not (_is_dormir(spec) or _is_comer(spec)):
                m = cp_model.CpModel()
                m.add(0 == 1)
                solver = cp_model.CpSolver()
                solver.parameters.max_time_in_seconds = time_limit
                solver.parameters.num_search_workers = num_search_workers
                solver.solve(m)
                return solver, cp_model.INFEASIBLE, []
            raise BlocksInfeasible(
                f"{spec.name}: el bloque de {dur} min no cabe en el horario diurno del día {day + 1}"
            )

        start = model.new_int_var(lo, hi, f"s_{spec.id}_{b.idx}")
        end = model.new_int_var(lo + dur, hi + dur, f"e_{spec.id}_{b.idx}")
        model.add(end == start + dur)
        iv = model.new_interval_var(start, dur, end, f"iv_{spec.id}_{b.idx}")

        if _is_dormir(spec):
            sleep_end_cap = max(450, (1260 + dur) - 1440)
            model.add(end <= day_base + 1440 + sleep_end_cap)
        if window is not None:
            model.add(start >= window[0])
            model.add(end <= window[1])

        # Optimización real: cruzar etapa del día (curva de energía aprendida) × prioridad
        if not _is_dormir(spec) and not _is_comer(spec):
            stage_bools = []
            for st_name, st_lo, st_hi in DAY_STAGES:
                b_lo = max(lo, day_base + st_lo)
                b_hi = min(hi, day_base + st_hi - 1)
                if b_lo > b_hi:
                    continue
                bv = model.new_bool_var(f"st_{spec.id}_{b.idx}_{st_name}")
                model.add(start >= b_lo).only_enforce_if(bv)
                model.add(start <= b_hi).only_enforce_if(bv)
                stage_bools.append(bv)
                pen = _stage_penalty(spec, st_name, profile)
                if pen > 0:
                    objective_terms.append(pen * bv)
            if stage_bools:
                model.add_exactly_one(stage_bools)

        # Horas en punto o cuartos, y misma hora cada día
        if not _is_dormir(spec) and not _is_comer(spec):
            if energy_hard:
                quarter = model.new_int_var(0, 16 * 96, "")
                model.add(start == 15 * quarter)
            anchor = anchors.get(spec.id)
            if anchor is None:
                anchor = anchors[spec.id] = model.new_int_var(0, 1439, "")
            gap = model.new_int_var(0, 1440, "")
            model.add_abs_equality(gap, start - day_base - anchor)
            objective_terms.append(gap)

        if spec.kind == "fixed_preferred":
            slots = list(spec.fixed_slots or [])
            if not slots and spec.name.strip().lower() in {"reunión semanal", "reunion semanal"}:
                slots = [{"dow": 6, "start": "09:00", "end": "12:00"}]
            slot_bools = []
            weekday = (start_date.weekday() + day) % 7
            for slot in slots:
                try:
                    dow = int(slot.get("dow", 0))
                    s_min = _parse_min(slot.get("start", 0))
                    e_min = _parse_min(slot.get("end", 0))
                except Exception:
                    continue
                if weekday != dow or e_min <= s_min:
                    continue
                slot_lo = day_base + s_min
                slot_hi = day_base + e_min
                if slot_hi - slot_lo < dur:
                    continue
                ps = model.new_bool_var(f"pref_{spec.id}_{b.idx}_{s_min}")
                model.add(start >= slot_lo).only_enforce_if(ps)
                model.add(end <= slot_hi).only_enforce_if(ps)
                slot_bools.append(ps)
            if slot_bools:
                pref = model.new_bool_var(f"prefany_{spec.id}_{b.idx}")
                model.add_max_equality(pref, slot_bools)
                objective_terms.append(120 * (1 - pref))

        scheduled.append(_ScheduledBlock(b, start, end, iv))

    intervals = [s.interval for s in scheduled]
    for k, (bs, be) in enumerate(blocked_intervals):
        s0 = max(0, int(bs))
        e0 = min(H + 540, int(be))
        if e0 <= s0:
            continue
        iv = model.new_interval_var(s0, e0 - s0, e0, f"blocked_{k}")
        intervals.append(iv)
    model.add_no_overlap(intervals)
    if objective_terms:
        model.minimize(sum(objective_terms))

    solver = cp_model.CpSolver()
    solver.parameters.random_seed = 42
    solver.parameters.max_time_in_seconds = min(time_limit, 6.0)
    solver.parameters.num_search_workers = num_search_workers
    status = solver.solve(model)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return solver, status, []
    return solver, status, scheduled


def generate_blocks(specs, allocations, capacity, start_date, **kwargs) -> dict:
    classes = [s for s in specs if s.fixed_slots and s.fixed_slots[0].get("exact")]
    rows = []
    for s in classes:
        for x in s.fixed_slots:
            for d in range(14):
                if (start_date.weekday() + d) % 7 == int(x["dow"]):
                    a, b = _parse_min(x["start"]), _parse_min(x["end"])
                    rows.append({"activity_id": s.id, "name": s.name, "day": d, "start_min": d * 1440 + a,
                                 "end_min": d * 1440 + b, "energy": s.energy,
                                 "stage": _stage_for_minute(a), "is_urgent": True})
    if rows:
        merged = []
        for a, b in sorted(list(kwargs.get("blocked_intervals") or []) + [(r["start_min"], r["end_min"]) for r in rows]):
            if merged and a <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(merged[-1][1], b))
            else:
                merged.append((a, b))
        kwargs["blocked_intervals"] = merged
        specs = [s for s in specs if s not in classes]
    result = _generate_trimmed(specs, allocations, capacity, start_date, **kwargs)
    result["blocks"] = sorted(result["blocks"] + rows, key=lambda r: r["start_min"])
    return result


def _generate_trimmed(specs, allocations, capacity, start_date, **kwargs) -> dict:
    kwargs.setdefault("time_limit", 8.0)
    try:
        result = _generate_exact(specs, allocations, capacity, start_date, **kwargs)
        result.update(trimmed_pct=0, unplaced_min=0)
        return result
    except BlocksInfeasible:
        events = list(kwargs.get("fixed_events") or [])
        blocked = list(kwargs.get("blocked_intervals") or [])
        blocked += [(e["start_min"], e["end_min"]) for e in events]
        rows, missing = fill_gaps(specs, allocations, blocked, events)
    for row in rows:
        row["stage"] = _stage_for_minute(row["start_min"] % 1440)
    deliverables = []
    for spec in specs:
        quota = int(allocations.get(spec.id, 0) or 0)
        if quota > 0 and spec.kind == "flexible_deliverable":
            for week in (1, 2):
                deliverables.append({"activity": spec.name, "activity_id": spec.id, "week": week,
                                     "quota_min": quota, "target_days": 3, "done_min": 0})
        for row in rows:
            if row["activity_id"] == spec.id and spec.kind == "flexible_deliverable":
                row["deliverable_week"] = 1 if row["day"] < 7 else 2
    profile = kwargs.get("energy_profile") or DEFAULT_ENERGY_PROFILE
    return {
        "blocks": rows,
        "deliverables": deliverables,
        "energy_relaxed": True,
        "energy_alignment_pct": 0,
        "peak_stage": max(profile, key=lambda k: profile[k]),
        "solver_status": "GAPS",
        "solver": "gaps",
        "timezone": kwargs.get("timezone", "America/Lima"),
        "trimmed_pct": 0,
        "unplaced_min": missing,
    }


def _generate_exact(
    specs: list[ActivitySpec],
    allocations: dict[int, int],
    capacity: Capacity,
    start_date: date,
    timezone: str = "America/Lima",
    blocked_intervals: list[tuple[int, int]] | None = None,
    fixed_events: list[dict] | None = None,
    time_limit: float = 15.0,
    num_search_workers: int = 1,
    energy_profile: dict[str, float] | None = None,
    preferred_tod: dict[int, int] | None = None,
) -> dict:
    deadline = time.monotonic() + 8
    profile = energy_profile or DEFAULT_ENERGY_PROFILE
    blocked: list[tuple[int, int]] = list(blocked_intervals or [])
    visible_fixed: list[dict] = []
    for ev in fixed_events or []:
        s_min = max(0, int(ev["start_min"]))
        e_min = min(H, int(ev["end_min"]))
        if e_min <= s_min:
            continue
        blocked.append((s_min, e_min))
        visible_fixed.append(
            {
                "title": str(ev.get("title") or "Evento fijo").strip(),
                "start_min": s_min,
                "end_min": e_min,
            }
        )

    def _try_schedule(day_plans: list[_PlanBlock]):
        relaxed = False
        s, st, sched = _schedule_times(
            day_plans, start_date, blocked, True, time_limit, num_search_workers, energy_profile=profile, preferred_tod=preferred_tod
        )
        if not sched and st in (cp_model.INFEASIBLE, cp_model.MODEL_INVALID):
            relaxed = True
            s, st, sched = _schedule_times(
                day_plans, start_date, blocked, False, time_limit, num_search_workers, energy_profile=profile, preferred_tod=preferred_tod
            )
        return s, st, sched, relaxed

    def _awake_caps(w_start: int, w_end: int) -> list[int]:
        win_len = w_end - w_start
        caps: list[int] = []
        for d in range(14):
            base = d * 1440
            lo_d, hi_d = base + w_start, base + w_end
            segs = sorted(
                (max(lo_d, bs), min(hi_d, be))
                for bs, be in blocked
                if min(hi_d, be) > max(lo_d, bs)
            )
            used = 0
            cur_s, cur_e = -1, -1
            for s0, e0 in segs:
                if s0 > cur_e:
                    if cur_e > cur_s:
                        used += cur_e - cur_s
                    cur_s, cur_e = s0, e0
                else:
                    cur_e = max(cur_e, e0)
            if cur_e > cur_s:
                used += cur_e - cur_s
            caps.append(max(0, min(capacity.U_d, win_len - used)))
        return caps

    strict_caps = _awake_caps(AWAKE_START, AWAKE_END)
    relaxed_caps = _awake_caps(RELAXED_AWAKE_START, RELAXED_AWAKE_END)

    plans = None
    last_exc: BlocksInfeasible | None = None
    for caps_try in (strict_caps, relaxed_caps, None):
        try:
            plans = _plan_days(
                specs,
                allocations,
                capacity,
                start_date,
                time_limit,
                num_search_workers,
                max_awake_per_day=caps_try,
            )
            break
        except BlocksInfeasible as exc:
            last_exc = exc
    if plans is None:
        raise last_exc or BlocksInfeasible("No alcanza el tiempo para acomodar todo. Quita horas a alguna actividad")

    solver, status, scheduled, energy_relaxed = _try_schedule(plans)
    if not scheduled and status in (cp_model.INFEASIBLE, cp_model.MODEL_INVALID):
        for caps_try in (strict_caps, relaxed_caps, None):
            for fallback_mode in ("fixed", "linear"):
                if time.monotonic() > deadline:
                    break
                try:
                    alt_plans = _plan_days(
                        specs,
                        allocations,
                        capacity,
                        start_date,
                        time_limit,
                        num_search_workers,
                        force_mode=fallback_mode,
                        max_long_per_day=2,
                        max_awake_per_day=caps_try,
                    )
                except BlocksInfeasible:
                    continue
                alt_solver, alt_status, alt_scheduled, alt_relaxed = _try_schedule(alt_plans)
                if alt_scheduled:
                    solver, status, scheduled, energy_relaxed = (
                        alt_solver,
                        alt_status,
                        alt_scheduled,
                        alt_relaxed,
                    )
                    break
            if scheduled:
                break
    if not scheduled:
        raise BlocksInfeasible(
            f"no se pudo ubicar los bloques en 14 días (estado {solver.status_name(status)})"
        )

    peak_stage = max(profile, key=lambda k: profile[k])
    out_blocks = []
    high_total = 0
    high_aligned = 0
    for sb in scheduled:
        start = int(solver.value(sb.start))
        end = int(solver.value(sb.end))
        spec = sb.plan.spec
        day = start // 1440
        stage = _stage_for_minute(start % 1440)
        if spec.energy == "high" and not _is_dormir(spec) and not _is_comer(spec):
            high_total += 1
            if stage == peak_stage or profile.get(stage, 3.0) >= max(profile.values()) - 0.5:
                high_aligned += 1
        row = {
            "activity_id": spec.id,
            "name": spec.name,
            "day": int(day),
            "start_min": start,
            "end_min": end,
            "energy": spec.energy,
            "stage": stage,
        }
        if spec.kind == "flexible_deliverable":
            row["deliverable_week"] = 1 if day < 7 else 2
        out_blocks.append(row)

    for ev in visible_fixed:
        cur = ev["start_min"]
        end_total = ev["end_min"]
        while cur < end_total:
            day = cur // 1440
            day_end = min(end_total, (day + 1) * 1440)
            if day < 14 and day_end > cur:
                out_blocks.append(
                    {
                        "activity_id": -1,
                        "name": ev["title"],
                        "day": int(day),
                        "start_min": int(cur),
                        "end_min": int(day_end),
                        "energy": "fixed",
                        "stage": _stage_for_minute(cur % 1440),
                    }
                )
            cur = day_end

    out_blocks.sort(key=lambda r: (r["start_min"], r["end_min"], r["name"]))

    deliverables = []
    for spec in sorted(specs, key=lambda s: (s.id, s.name)):
        x = int(allocations.get(spec.id, 0) or 0)
        if x <= 0 or spec.kind != "flexible_deliverable":
            continue
        T = 2 * x
        try:
            n = _n_blocks(T, spec.chunk_min, spec.chunk_max)
        except BlocksInfeasible:
            continue
        target_days = min(n // 2, 5)
        for week in (1, 2):
            deliverables.append(
                {
                    "activity": spec.name,
                    "activity_id": spec.id,
                    "week": week,
                    "quota_min": x,
                    "target_days": target_days,
                    "done_min": 0,
                }
            )

    alignment_pct = round((high_aligned / high_total) * 100) if high_total > 0 else 100

    return {
        "blocks": out_blocks,
        "deliverables": deliverables,
        "energy_relaxed": energy_relaxed,
        "energy_alignment_pct": alignment_pct,
        "peak_stage": peak_stage,
        "solver_status": solver.status_name(status),
        "solver": "cpsat",
        "timezone": timezone,
    }
