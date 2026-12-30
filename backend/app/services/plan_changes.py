"""Conservar lo avanzado y explicar en palabras qué cambia."""
from datetime import date, timedelta

DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]


def _clock(m):
    return f"{m % 1440 // 60:02d}:{m % 60:02d}"


def preferred_tod(blocks):
    out = {}
    for b in blocks or []:
        out.setdefault(b["activity_id"], b["start_min"] % 1440)
    return out


def carry_over(old, new, today):
    if not old or today >= 14:
        return new
    past = [b for b in old or [] if b["day"] < today]
    done = {(b["name"], b["day"]) for b in old or [] if b.get("done")}
    rest = [{**b, "done": True} if (b["name"], b["day"]) in done else b
            for b in new if b["day"] >= today]
    return sorted(past + rest, key=lambda b: b["start_min"])


def describe_changes(old, new, start: date, today=0, limit=14):
    today = today if today < 14 else 0
    def group(blocks):
        g = {}
        for b in blocks or []:
            if b["day"] >= today:
                g.setdefault((b["day"], b["name"]), []).append(
                    f"{_clock(b['start_min'])}-{_clock(b['end_min'])}")
        return g

    a, b = group(old), group(new)
    lines = []
    for day, name in sorted(set(a) | set(b)):
        x, y = sorted(a.get((day, name), [])), sorted(b.get((day, name), []))
        if x == y:
            continue
        d = start + timedelta(days=day)
        head = f"{DIAS[d.weekday()]} {d.day} · {name}: "
        if not x:
            lines.append(head + "nuevo " + ", ".join(y))
        elif not y:
            lines.append(head + "se quita " + ", ".join(x))
        else:
            lines.append(head + ", ".join(x) + " → " + ", ".join(y))
    if not lines:
        return ["Tu calendario queda igual."]
    extra = len(lines) - limit
    return lines[:limit] + ([f"Y {extra} cambios más."] if extra > 0 else [])
