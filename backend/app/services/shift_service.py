"""Mover todo el horario antes o después, sin recalcular nada."""
import re
import unicodedata

_NUM = {"un": 1, "una": 1, "dos": 2, "tres": 3}


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text.lower()).encode("ascii", "ignore").decode()


def parse_shift(message: str) -> int | None:
    t = _plain(message)
    dur = (r"(?:(?P<h>\d+(?:[.,]\d+)?|un|una|dos|tres)\s*(?:horas?|h)\b(?P<half>\s+y\s+media)?"
           r"|(?P<m>\d+)\s*(?:minutos?|min)\b|(?P<hm>media\s+hora)|(?P<ho>hora\s+y\s+media))")
    found = re.search(dur + r"\s+(?:(?:mas\s+)?(?P<dir>tarde|temprano)|(?P<dir2>despues|antes)\b(?!\s+de))", t)
    verb = None
    if not found:
        found = re.search(r"\b(?P<verb>atrasa|retrasa|adelanta)\w*\b[^.]{0,30}?" + dur, t)
        if not found:
            return None
        verb = found.group("verb")
    g = found.groupdict()
    if g["ho"]:
        minutes = 90
    elif g["hm"]:
        minutes = 30
    elif g["m"]:
        minutes = int(g["m"])
    else:
        hours = _NUM.get(g["h"]) or float(g["h"].replace(",", "."))
        minutes = int(hours * 60) + (30 if g["half"] else 0)
    if not 0 < minutes <= 360:
        return None
    earlier = verb == "adelanta" or g.get("dir") == "temprano" or g.get("dir2") == "antes"
    return -minutes if earlier else minutes


def names_activity(message: str, names: list[str]) -> bool:
    t = _plain(message)
    return any(re.search(rf"\b{re.escape(_plain(n))}\b", t) for n in names)


def is_fixed(block: dict) -> bool:
    return bool(block.get("is_urgent")) or int(block.get("activity_id") or 0) <= 0


def shift_blocks(blocks: list[dict], delta: int) -> list[dict]:
    out = []
    for block in blocks:
        b = dict(block)
        if not is_fixed(b):
            start = max(0, int(b["start_min"]) + delta)
            end = int(b["end_min"]) + delta
            if end <= start:
                continue
            b.update(start_min=start, end_min=end, day=start // 1440)
        out.append(b)
    # Lo que quede encima de un evento fijo (o de otro bloque) pasa al siguiente hueco
    busy = [(b["start_min"], b["end_min"]) for b in out if is_fixed(b)]
    cursor = 0
    for b in sorted((b for b in out if not is_fixed(b)), key=lambda b: b["start_min"]):
        size = b["end_min"] - b["start_min"]
        new = max(b["start_min"], cursor)
        while hit := [e for s, e in busy if s < new + size and new < e]:
            new = max(hit)
        b.update(start_min=new, end_min=new + size, day=new // 1440)
        cursor = new + size
    return sorted(out, key=lambda b: (b["start_min"], b["end_min"]))


def describe_shift(blocks: list[dict], delta: int) -> str:
    def clock(m: int) -> str:
        return f"{m % 1440 // 60:02d}:{m % 60:02d}"

    movable = [b for b in blocks if not is_fixed(b) and b.get("energy") != "rest"]
    examples = "; ".join(
        f"{b['name']}: de {clock(b['start_min'])} a {clock(b['start_min'] + delta)}" for b in movable[:3]
    )
    when = "más tarde" if delta > 0 else "más temprano"
    return (f"Moveré todo {abs(delta)} minutos {when}, también la hora de dormir. "
            f"Tus eventos fijos no se mueven. Ejemplo: {examples}.")


def move_block(blocks: list[dict], index: int, start: int, end: int) -> tuple[list[dict], int]:
    """Coloca el bloque y empuja hacia adelante los que choquen. Los eventos fijos no se mueven."""
    target = dict(blocks[index], start_min=start, end_min=end, day=start // 1440)
    others = [dict(b) for i, b in enumerate(blocks) if i != index]
    busy = [(b["start_min"], b["end_min"]) for b in others if is_fixed(b)]
    if any(s < end and start < e for s, e in busy):
        raise ValueError("A esa hora tienes un evento fijo. Elige otra.")
    busy.append((start, end))
    moved, cursor = 0, 0
    for b in sorted((b for b in others if not is_fixed(b)), key=lambda b: b["start_min"]):
        if b["end_min"] <= start:
            continue
        size = b["end_min"] - b["start_min"]
        new = max(b["start_min"], cursor)
        while hit := [e for s, e in busy if s < new + size and new < e]:
            new = max(hit)
        moved += new != b["start_min"]
        b.update(start_min=new, end_min=new + size, day=new // 1440)
        cursor = new + size
    result = others + [target]
    end_of_plan = 14 * 1440
    for b in others:
        if is_fixed(b) or b["start_min"] < end_of_plan:
            continue
        # Lo empujado más allá de las 2 semanas vuelve al último hueco libre
        size = b["end_min"] - b["start_min"]
        new = end_of_plan - size
        while hit := [x["start_min"] for x in result
                      if x is not b and x["start_min"] < new + size and new < x["end_min"]]:
            new = min(hit) - size
        if new < 0:
            raise ValueError("No queda hueco para lo que se desplaza. Acorta la actividad.")
        b.update(start_min=new, end_min=new + size, day=new // 1440)
    return sorted(result, key=lambda b: (b["start_min"], b["end_min"])), moved
