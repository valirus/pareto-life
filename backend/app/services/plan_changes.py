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
    keep = [b for b in old if b["day"] < today or b.get("done")]
    rest = [b for b in new if b["day"] >= today]
    for k in keep:
        same = [b for b in rest if b["name"] == k["name"] and b["day"] == k["day"]]
        if same:
            rest.remove(min(same, key=lambda b: abs(b["start_min"] - k["start_min"])))
    rest = [b for b in rest if b["activity_id"] <= 0 or not any(
        b["start_min"] < k["end_min"] and k["start_min"] < b["end_min"] for k in keep)]
    return sorted(keep + rest, key=lambda b: b["start_min"])


def rebase_done(blocks, delta):
    return [{**b, "day": b["day"] - delta, "start_min": b["start_min"] - delta * 1440,
             "end_min": b["end_min"] - delta * 1440}
            for b in blocks or [] if b.get("done") and 0 <= b["day"] - delta < 14]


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
