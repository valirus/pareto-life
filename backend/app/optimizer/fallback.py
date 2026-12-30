"""Respaldo: si CP-SAT no encuentra solución, acomoda por huecos libres sin solapes."""


def fill_gaps(specs, allocations, blocked, fixed_events) -> tuple[list[dict], int]:
    busy = [(int(a), int(b)) for a, b in blocked]
    rows: list[dict] = []

    def gaps(lo, hi):
        cur = lo
        for a, b in sorted(busy):
            if b <= cur or a >= hi:
                continue
            if a > cur:
                yield cur, a
            cur = max(cur, b)
        if cur < hi:
            yield cur, hi

    def find(size, lo, hi):
        for a, b in gaps(lo, hi):
            start = -(-a // 15) * 15
            if start + size <= b:
                return start
        return None

    def take(spec, start, end):
        busy.append((start, end))
        rows.append({"activity_id": spec.id, "name": spec.name, "day": start // 1440,
                     "start_min": start, "end_min": end, "energy": spec.energy})

    def pour(spec, need, lo, hi):
        """Usa los huecos de la ventana, partiendo el bloque si hace falta."""
        for a, b in list(gaps(lo, hi)):
            size = min(need, b - a)
            if size >= 15 or size == need > 0:
                take(spec, a, a + size)
                need -= size
        return need

    missing = 0
    todo = [s for s in specs if int(allocations.get(s.id, 0) or 0) > 0]
    anchors = [s for s in todo if s.kind == "anchor_daily"]
    for spec in sorted(anchors, key=lambda s: s.energy != "rest"):
        total = 2 * int(allocations[spec.id])
        sleep = spec.energy == "rest" or spec.name.lower().startswith("dormir")
        meal = spec.name.lower().startswith("comer")
        windows = [(420, 570), (750, 870), (1140, 1260)] if meal else [None]
        parts = 14 * len(windows)
        q, r = divmod(total, parts)
        for i in range(parts):
            day, need = (i // len(windows)) * 1440, q + (i < r)
            if sleep:
                lo, hi = day + 1200, day + 2040
                ideal = day + min(1380, max(1200, 1860 - need))
            elif meal:
                lo, hi = (day + m for m in windows[i % 3])
                ideal = lo
            else:
                lo, hi, ideal = day + 360, day + 1380, day + 360
            start = find(need, ideal, hi)
            if start is None:
                start = find(need, lo, hi)
            if start is None:
                missing += pour(spec, need, day + 300, day + 2040 if sleep else day + 1440)
            else:
                take(spec, start, start + need)

    flexible = [s for s in todo if s.kind != "anchor_daily"]
    for spec in sorted(flexible, key=lambda s: (-s.priority, s.id)):
        for week in (0, 1):
            need = int(allocations[spec.id])
            days = range(week * 7, week * 7 + 7)
            preferred = 840 if spec.energy in ("low", "rest") else 420
            while need > 0:
                size = max(15, min(need, spec.chunk_max or 120))
                order = sorted(days, key=lambda d: (
                    sum(x["activity_id"] == spec.id and x["day"] == d for x in rows),
                    sum(x["end_min"] - x["start_min"] for x in rows if x["day"] == d),
                ))
                found = None
                while found is None and size >= 15:
                    for d in order:
                        start = find(size, d * 1440 + preferred, d * 1440 + 1380)
                        if start is None:
                            start = find(size, d * 1440 + 360, d * 1440 + 1380)
                        if start is not None:
                            found = start
                            break
                    else:
                        size -= 15
                if found is None:
                    for d in days:
                        need = pour(spec, need, d * 1440 + 300, d * 1440 + 1440)
                    break
                take(spec, found, found + min(size, need))
                need -= min(size, need)
            missing += max(0, need)

    for ev in fixed_events:
        start = int(ev["start_min"])
        rows.append({"activity_id": -1, "name": ev.get("title") or "Evento fijo", "day": start // 1440,
                     "start_min": start, "end_min": int(ev["end_min"]), "energy": "fixed"})
    return sorted(rows, key=lambda x: x["start_min"]), missing // 2
