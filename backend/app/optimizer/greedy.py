"""Colocador de respaldo: siempre entrega un horario y dice cuánto no entró."""
import math


def _min(v):
    h, m = str(v).split(":")[:2]
    return int(h) * 60 + int(m)


def greedy_blocks(specs, allocations, start_date, blocked=()):
    busy, out, load = list(blocked), [], [0] * 14
    wanted = missed = 0

    def free(a, b):
        return a >= 0 and b <= 14 * 1440 and all(b <= x or a >= y for x, y in busy)

    def put(s, day, a, length):
        busy.append((a, a + length))
        load[day] += length
        tod = a % 1440
        out.append({"activity_id": s.id, "name": s.name, "day": day, "start_min": a,
                    "end_min": a + length, "energy": s.energy,
                    "stage": "morning" if tod < 720 else "afternoon" if tod < 1080 else "night"})

    def find(day, pref, length, lo=360, hi=1380):
        for tod in sorted(range(lo, hi - length + 1, 15), key=lambda t: abs(t - pref)):
            a = day * 1440 + tod
            if free(a - 5, a + length + 5):
                return a

    exact = [s for s in specs if s.fixed_slots and s.fixed_slots[0].get("exact")]
    for s in exact:
        for x in s.fixed_slots:
            for d in range(14):
                if (start_date.weekday() + d) % 7 == int(x["dow"]):
                    a, b = _min(x["start"]), _min(x["end"])
                    put(s, d, d * 1440 + a, b - a)

    def rank(s):
        n = s.name.lower()
        return (0 if "dorm" in n else 1 if "comer" in n else 2, -s.priority)

    for s in sorted((s for s in specs if s not in exact), key=rank):
        total, name = int(allocations.get(s.id, 0)), s.name.lower()
        if total <= 0:
            continue
        if "dorm" in name:
            length = min(total // 7, 600) // 15 * 15
            for d in range(14):
                wanted += length
                a = d * 1440 + 1380
                end = min(a + length, 14 * 1440)
                if free(a, end):
                    put(s, d, a, end - a)
                else:
                    missed += length
            continue
        if "comer" in name:
            length = max(15, total // 21 // 5 * 5)
            for d in range(14):
                for pref in (450, 780, 1200):
                    wanted += length
                    a = find(d, pref, length, pref - 90, pref + 120)
                    if a is None:
                        missed += length
                    else:
                        put(s, d, a, length)
            continue
        size = max(15, s.chunk_max or 60)
        count = math.ceil(total / size)
        length = max(15, math.ceil(total / count / 15) * 15)
        pref = {"high": 480, "medium": 900, "low": 1080}.get(s.energy, 900)
        for week in (0, 1):
            used = []
            for _ in range(count):
                wanted += length
                days = sorted(range(week * 7, week * 7 + 7), key=lambda d: (used.count(d), load[d], d))
                for d in days:
                    a = find(d, pref, length)
                    if a is not None:
                        put(s, d, a, length)
                        used.append(d)
                        pref = a % 1440
                        break
                else:
                    missed += length
    out.sort(key=lambda r: r["start_min"])
    return out, round(100 * missed / wanted) if wanted else 0
