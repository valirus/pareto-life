from __future__ import annotations

import json
import re
import unicodedata
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.ai.providers.base import Provider
from app.ai.schema import ConstraintPatch, PatchOp, PatchOpType

DEFAULT_TZ = "America/Lima"

WEEKDAYS = {
    "lunes": 0,
    "martes": 1,
    "miercoles": 2,
    "jueves": 3,
    "viernes": 4,
    "sabado": 5,
    "domingo": 6,
}

WEEKDAYS_LABEL = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]


def _norm(text: str) -> str:
    text = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in text if unicodedata.category(ch) != "Mn")


def _tz(timezone_name: str = DEFAULT_TZ) -> ZoneInfo:
    try:
        return ZoneInfo(timezone_name)
    except Exception:
        return ZoneInfo(DEFAULT_TZ)


def _fmt_hours(minutes: int) -> str:
    h, m = divmod(max(0, int(round(minutes))), 60)
    if h == 0:
        return f"{m}m"
    if m == 0:
        return f"{h}h"
    return f"{h}h {m}m"


def _fmt_clock(min_of_day: int) -> str:
    norm_m = ((int(round(min_of_day)) % 1440) + 1440) % 1440
    h, m = divmod(norm_m, 60)
    return f"{h:02d}:{m:02d}"


def _find_activity(message: str, names: list[str]) -> str | None:
    norm_msg = _norm(message)
    matches = [name for name in names if _norm(name) in norm_msg]
    if matches:
        return max(matches, key=len)
    return None


def _extract_after(message: str, triggers: list[str]) -> str | None:
    norm = _norm(message)
    for trig in triggers:
        idx = norm.find(trig)
        if idx >= 0:
            tail = message[idx + len(trig) :].strip(" :,-.")
            if tail:
                return tail
    return None


def _to_24h(hour: int, meridiem: str | None, period_hint: str | None = None) -> int:
    h = hour % 24
    if meridiem:
        mer = meridiem.lower().replace(".", "").strip()
        if mer == "pm" and h < 12:
            return h + 12
        if mer == "am" and h == 12:
            return 0
        return h
    if period_hint:
        if period_hint in ("tarde", "noche") and 1 <= h <= 11:
            return h + 12
        if period_hint == "manana" and h == 12:
            return 0
    return h


def _parse_time_range(norm: str) -> tuple[tuple[int, int], tuple[int, int]] | None:
    period_hint = None
    if any(k in norm for k in ("de la noche", "en la noche", "por la noche")):
        period_hint = "noche"
    elif any(k in norm for k in ("de la tarde", "en la tarde", "por la tarde")):
        period_hint = "tarde"
    elif any(k in norm for k in ("de la manana", "en la manana", "por la manana")):
        period_hint = "manana"

    range_pat = re.search(
        r"(?:de(?:sde)?(?:\s+las)?\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*"
        r"(?:a|hasta|-|–)\s*(?:las\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?",
        norm,
    )
    if range_pat:
        h1 = int(range_pat.group(1))
        m1 = int(range_pat.group(2) or 0)
        mer1 = range_pat.group(3)
        h2 = int(range_pat.group(4))
        m2 = int(range_pat.group(5) or 0)
        mer2 = range_pat.group(6)

        if h1 <= 23 and h2 <= 23 and m1 < 60 and m2 < 60:
            # Evitar falsos positivos como "de 1 a 5" de prioridad
            if not mer1 and not mer2 and h1 <= 5 and h2 <= 5 and "prioridad" in norm:
                return None
            eff_mer1 = mer1
            if not eff_mer1 and mer2:
                mer2_clean = mer2.replace(".", "").lower()
                if mer2_clean == "pm" and h1 < h2 and h1 <= 11:
                    eff_mer1 = "pm"
                elif mer2_clean == "am" and h1 <= h2:
                    eff_mer1 = "am"

            sh = _to_24h(h1, eff_mer1, period_hint)
            eh = _to_24h(h2, mer2, period_hint)
            if (eh, m2) <= (sh, m1) and not mer2 and eh < 12:
                eh += 12
            if (eh, m2) <= (sh, m1):
                eh, m2 = min(23, sh + 1), m1
            return (sh, m1), (eh, m2)

    single_pat = re.search(r"a\s+las\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?", norm)
    if single_pat:
        h1 = int(single_pat.group(1))
        m1 = int(single_pat.group(2) or 0)
        mer1 = single_pat.group(3)
        if h1 <= 23 and m1 < 60:
            sh = _to_24h(h1, mer1, period_hint)
            dur = _extract_hours_requested(norm) or 60
            end_total = min(23 * 60 + 45, sh * 60 + m1 + dur)
            eh, em = divmod(end_total, 60)
            return (sh, m1), (eh, em)

    return None


def _extract_weekday(norm: str) -> int | None:
    for day_name, dow in WEEKDAYS.items():
        if re.search(rf"\b{day_name}\b", norm):
            return dow
    return None


def _parse_event_date(norm: str, now_local: datetime, start_hm: tuple[int, int]) -> date:
    today = now_local.date()

    m_iso = re.search(r"\b(20\d{2})-(\d{1,2})-(\d{1,2})\b", norm)
    if m_iso:
        try:
            return date(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3)))
        except ValueError:
            pass

    m_dmy = re.search(r"\b(\d{1,2})/(\d{1,2})(?:/(20\d{2}))?\b", norm)
    if m_dmy:
        try:
            yr = int(m_dmy.group(3)) if m_dmy.group(3) else today.year
            return date(yr, int(m_dmy.group(2)), int(m_dmy.group(1)))
        except ValueError:
            pass

    if "pasado manana" in norm:
        return today + timedelta(days=2)
    if "manana" in norm and not any(k in norm for k in ("de la manana", "en la manana", "por la manana")):
        return today + timedelta(days=1)
    if "hoy" in norm:
        return today

    dow = _extract_weekday(norm)
    if dow is not None:
        delta = (dow - today.weekday()) % 7
        if delta == 0:
            candidate = datetime.combine(today, time(start_hm[0], start_hm[1]), tzinfo=now_local.tzinfo)
            if candidate <= now_local:
                delta = 7
        return today + timedelta(days=delta)

    candidate_today = datetime.combine(today, time(start_hm[0], start_hm[1]), tzinfo=now_local.tzinfo)
    if candidate_today > now_local:
        return today
    return today + timedelta(days=1)


def _extract_hours_requested(norm: str) -> int | None:
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:h|hs|hrs|hora|horas)\b", norm)
    if m:
        val = float(m.group(1).replace(",", "."))
        if 0 < val <= 60:
            return int(round(val * 60))
    m_min = re.search(r"(\d{2,3})\s*(?:min|minutos)\b", norm)
    if m_min:
        val = int(m_min.group(1))
        if 15 <= val <= 480:
            return val
    return None


def _clean_event_title(message: str, names: list[str]) -> str:
    matched = _find_activity(message, names)
    if matched:
        return matched

    t = message.strip()
    # Si viene con estructura "... para que el martes tenga clases de 8 a 12" o "..., quiero estudiar 2 horas de matematicas este domingo"
    clause = re.search(
        r"(?:para\s+que\s+(?:el\s+|la\s+)?\w+\s+teng[ao]\s+|quiero\s+|necesito\s+|tengo\s+)(.+)$",
        t,
        flags=re.IGNORECASE,
    )
    if clause:
        t = clause.group(1).strip()

    t = re.sub(
        r"^(?:por favor\s+)?(?:ayudame\s+a\s+|ayúdame\s+a\s+)?(?:reorganizar\s+(?:mi\s+)?calendario\s+(?:para\s+que\s+)?)?"
        r"(?:crea(?:me)?|crear|agrega(?:me)?|agregar|pon(?:me)?|poner|"
        r"agenda(?:me)?|agendar|programa(?:me)?|programar|reserva(?:me)?|reservar|"
        r"olvide(?:\s+que\s+tengo)?|olvidé(?:\s+que\s+tengo)?|tengo|surgio|surgió|"
        r"añade(?:me)?|anade(?:me)?)\s+",
        "",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(r"^(?:un\s+|una\s+|el\s+|la\s+|mas\s+cosas\s+al\s+\w+[,\s]*)?(?:evento\s+(?:de\s+|urgente\s+)?)", "", t, flags=re.IGNORECASE)
    t = re.sub(
        r"(?:de(?:sde)?(?:\s+las)?\s+)?\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*"
        r"(?:a|hasta|-|–)\s*(?:las\s+)?\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?",
        "",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(r"a\s+las\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\b\d+(?:[.,]\d+)?\s*(?:h|hs|hrs|hora|horas|min|minutos)\s*(?:de\s+)?", "", t, flags=re.IGNORECASE)
    t = re.sub(
        r"\b(?:hoy|mañana|manana|pasado\s+mañana|pasado\s+manana|este|esta|el\s+proximo|el\s+próximo|"
        r"lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado|domingo|"
        r"de\s+la\s+mañana|de\s+la\s+manana|en\s+la\s+mañana|por\s+la\s+mañana|"
        r"de\s+la\s+tarde|en\s+la\s+tarde|por\s+la\s+tarde|"
        r"de\s+la\s+noche|en\s+la\s+noche|por\s+la\s+noche|para\s+el|por\s+favor)\b",
        " ",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(r"^\s*(?:de|del|en|el|la|al|a)\s+", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\s+(?:de|del|en|el|la|al|a)\s*$", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\s+", " ", t).strip(" ,.-:;?¿!¡")
    if len(t) < 2:
        return "Evento programado"
    return t[:1].upper() + t[1:120]


def _blocks_for_date(
    target_date: date,
    base_date: date | None,
    sprint_blocks: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    if not sprint_blocks or base_date is None:
        return []
    day_idx = (target_date - base_date).days
    if day_idx < 0 or day_idx >= 14:
        # Buscar mismo día de la semana dentro de la primera semana del sprint
        target_dow = target_date.weekday()
        for d in range(7):
            if (base_date + timedelta(days=d)).weekday() == target_dow:
                day_idx = d
                break
        else:
            return []
    out = [b for b in sprint_blocks if int(b.get("day", -1)) == day_idx]
    out.sort(key=lambda b: int(b.get("start_min", 0)))
    return out


def _find_free_slot_on_date(
    target_date: date,
    duration_min: int,
    base_date: date | None,
    sprint_blocks: list[dict[str, Any]] | None,
    period_hint: str | None = None,
) -> tuple[int, int]:
    """Busca un hueco libre de duration_min (en minutos del día 0..1440) respetando bloques existentes."""
    day_blocks = _blocks_for_date(target_date, base_date, sprint_blocks)
    busy: list[tuple[int, int]] = []
    for b in day_blocks:
        day = int(b.get("day", 0))
        s = max(0, int(b.get("start_min", 0)) - day * 1440)
        e = min(1440, int(b.get("end_min", 0)) - day * 1440)
        if e > s:
            busy.append((s, e))
    busy.sort()

    # Ventana preferida según pista del usuario
    if period_hint == "manana":
        win_start, win_end = 8 * 60, 13 * 60
    elif period_hint == "tarde":
        win_start, win_end = 14 * 60, 19 * 60
    elif period_hint == "noche":
        win_start, win_end = 18 * 60, 22 * 60
    else:
        win_start, win_end = 9 * 60, 21 * 60

    def search_window(ws: int, we: int) -> tuple[int, int] | None:
        cursor = ws
        for bs, be in busy:
            if be <= ws:
                continue
            if bs >= we:
                break
            if bs - cursor >= duration_min:
                return (cursor, cursor + duration_min)
            cursor = max(cursor, be)
        if we - cursor >= duration_min:
            return (cursor, cursor + duration_min)
        return None

    slot = search_window(win_start, win_end)
    if slot:
        return slot
    slot = search_window(7 * 60, 22 * 60)
    if slot:
        return slot
    # Si el día está lleno, elegir un bloque limpio de mañana o tarde (CP-SAT reacomodará lo flexible)
    default_start = 15 * 60 if period_hint == "tarde" else (19 * 60 if period_hint == "noche" else 10 * 60)
    return (default_start, min(22 * 60, default_start + duration_min))


def _build_day_advice(
    message: str,
    activities: list[dict[str, Any]],
    base_date: date | None,
    sprint_blocks: list[dict[str, Any]] | None,
    now_local: datetime,
) -> tuple[str, ConstraintPatch | None]:
    norm = _norm(message)
    dow = _extract_weekday(norm)
    today = now_local.date()

    if dow is not None:
        delta = (dow - today.weekday()) % 7
        target_date = today + timedelta(days=delta)
        day_name = WEEKDAYS_LABEL[dow]
    elif "manana" in norm and "de la manana" not in norm:
        target_date = today + timedelta(days=1)
        day_name = f"mañana ({WEEKDAYS_LABEL[target_date.weekday()]})"
    else:
        target_date = today
        day_name = f"hoy ({WEEKDAYS_LABEL[today.weekday()]})"

    blocks = _blocks_for_date(target_date, base_date, sprint_blocks)

    if not blocks:
        top_acts = sorted(
            [a for a in activities if str(a.get("kind", "")) != "anchor_daily"],
            key=lambda a: (-int(a.get("priority", 3)), -int(a.get("target_min_week", 0))),
        )[:3]
        top_str = ", ".join(a["name"] for a in top_acts) or "tus actividades clave"
        return (
            f"Todavía no tengo bloques generados para {day_name}. Para hacerlo más productivo te recomiendo:\n"
            f"1. Bloquea tus primeras 2 horas de la mañana (08:30–10:30) para {top_str}.\n"
            f"2. Deja tareas mecánicas o hobbies para después de las 17:00.\n"
            f"3. Genera tu calendario en «Planificar» y luego pregúntame de nuevo para analizar tus bloques reales.",
            None,
        )

    active_blocks = []
    sleep_min = 0
    meal_min = 0
    late_high = []
    for b in blocks:
        dur = max(0, int(b["end_min"]) - int(b["start_min"]))
        name_l = _norm(str(b.get("name", "")))
        tod_start = int(b["start_min"]) - int(b["day"]) * 1440
        if "dormir" in name_l or b.get("energy") == "rest":
            sleep_min += dur
        elif "comer" in name_l:
            meal_min += dur
        else:
            active_blocks.append((tod_start, dur, b))
            if b.get("energy") == "high" and tod_start >= 16 * 60:
                late_high.append(b)

    active_min = sum(dur for _, dur, _ in active_blocks)
    free_min = max(0, 1440 - sleep_min - meal_min - active_min)
    summary_blocks = ", ".join(
        f"{b['name']} ({_fmt_clock(tod)}–{_fmt_clock(tod + dur)})"
        for tod, dur, b in active_blocks[:5]
    )

    tips: list[str] = []
    if active_min > 10 * 60:
        tips.append(
            f"• **Sobrecarga detectada:** tienes {_fmt_hours(active_min)} activas ese día y solo {_fmt_hours(free_min)} libres. "
            "Recortar 1–2 h de actividades de prioridad baja mejorará tu foco real."
        )
    else:
        tips.append(
            f"• **Buen equilibrio:** tienes {_fmt_hours(active_min)} activas y {_fmt_hours(free_min)} de margen libre."
        )

    if late_high:
        names_lh = ", ".join(str(b["name"]) for b in late_high[:2])
        tips.append(
            f"• **Bloques exigentes muy tarde:** {names_lh} está programado después de las 16:00. "
            "Te conviene moverlo a la mañana (08:00–12:00) cuando tu energía mental está más alta."
        )
    else:
        tips.append(
            "• **Regla de foco:** protege tu primer bloque de alta prioridad sin distracciones y agrupa tareas ligeras al final de la tarde."
        )

    if free_min >= 90:
        slot_s, slot_e = _find_free_slot_on_date(target_date, 90, base_date, sprint_blocks, "manana")
        tips.append(
            f"• **Hueco aprovechable:** tienes espacio libre alrededor de {_fmt_clock(slot_s)}–{_fmt_clock(slot_e)}. "
            f"Si quieres, dime «agrega 1.5h de [actividad] el {WEEKDAYS_LABEL[target_date.weekday()]}» y lo fijo ahí."
        )

    reply = (
        f"Revisé tu horario de **{day_name}** ({_fmt_hours(active_min)} activas · {_fmt_hours(sleep_min)} sueño · {_fmt_hours(free_min)} libres):\n"
        + (f"Bloques actuales: {summary_blocks}.\n\n" if summary_blocks else "\n")
        + "Mis recomendaciones para hacerlo más productivo:\n"
        + "\n".join(tips)
    )
    return reply, None


def _build_sacrifice_recommendation(
    message: str, activities: list[dict[str, Any]]
) -> tuple[str, ConstraintPatch | None]:
    norm = _norm(message)
    desired_cut = _extract_hours_requested(norm)

    cuttable = []
    protected = []
    for a in activities:
        kind = str(a.get("kind", ""))
        name_norm = _norm(str(a["name"]))
        is_anchor = kind == "anchor_daily" or name_norm.startswith("dormir") or name_norm.startswith("comer")
        target = int(a.get("target_min_week", 0))
        min_v = int(a.get("min_min_week", 0))
        priority = int(a.get("priority", 3))
        slack = max(0, target - min_v)
        if is_anchor or priority >= 5:
            protected.append(a)
        if not is_anchor and slack >= 30:
            cuttable.append((priority, -slack, a))

    cuttable.sort(key=lambda item: (item[0], item[1]))

    if not cuttable:
        return (
            "Todas tus actividades flexibles ya están en su mínimo semanal. "
            "Para liberar espacio, baja el mínimo de alguna actividad secundaria en «Actividades».",
            None,
        )

    remaining = desired_cut if desired_cut is not None else 240
    ops: list[PatchOp] = []
    summary_lines: list[str] = []

    for priority, _, act in cuttable:
        if remaining <= 0 or len(ops) >= 4:
            break
        target = int(act["target_min_week"])
        min_v = int(act["min_min_week"])
        slack = target - min_v
        cut = min(slack, remaining)
        if cut < 30:
            continue
        new_target = target - cut
        ops.append(
            PatchOp(
                op=PatchOpType.set_band,
                activity=str(act["name"]),
                value={"target_min_week": new_target},
                reason=f"Prioridad {priority}/5: recorta {_fmt_hours(cut)}/sem para proteger tus prioridades clave.",
            )
        )
        summary_lines.append(
            f"• {act['name']} (prioridad {priority}/5): {_fmt_hours(target)}/sem → {_fmt_hours(new_target)}/sem (−{_fmt_hours(cut)}/sem)"
        )
        remaining -= cut

    if not ops:
        return "No encontré margen suficiente para recortar sin romper tus mínimos actuales.", None

    total_freed = (desired_cut if desired_cut is not None else 240) - max(0, remaining)
    prot_names = ", ".join(str(a["name"]) for a in protected[:4])
    reply = (
        f"Para liberar {_fmt_hours(total_freed)} esta semana sin afectar lo más importante, "
        f"te sugiero recortar primero tus actividades de menor prioridad:\n"
        + "\n".join(summary_lines)
        + (f"\nQuedan protegidas: {prot_names}." if prot_names else "")
        + "\nPuedes simular el cambio o aplicarlo directo."
    )
    patch = ConstraintPatch(
        intent=f"Liberar {_fmt_hours(total_freed)}/sem recortando prioridades bajas",
        ops=ops,
        notes="Basado en la prioridad (1–5) y el margen semanal de cada actividad.",
    )
    return reply, patch




def _parse_commute_patch(message: str) -> tuple[str, ConstraintPatch] | None:
    norm = _norm(message)
    triggers = ("traslado", "viaje", "ir al", "ir a ", "volver", "ida y vuelta", "cambiarme", "ropa", "holgura", "colchon", "margen", "ducha", "alistarme")
    if not any(t in norm for t in triggers):
        return None
    m_pct = re.search(r"(\d{1,2})\s*%", norm)
    if m_pct and any(k in norm for k in ("colchon", "margen", "buffer", "holgura")):
        pct = max(0, min(50, int(m_pct.group(1))))
        patch = ConstraintPatch(
            intent=f"Ajustar colchón automático a {pct}%",
            ops=[PatchOp(op=PatchOpType.set_buffer, value={"buffer_pct": pct}, reason=f"Margen general ajustado a {pct}%")],
            notes=f"Colchón general ajustado al {pct}% de tu semana.",
        )
        return patch.notes, patch

    m_min = re.search(r"(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hora|horas|m|min|mins|minuto|minutos)\b", norm)
    if not m_min:
        return None
    qty = float(m_min.group(1).replace(",", "."))
    unit = m_min.group(2)
    per_trip = int(round(qty * 60)) if unit.startswith("h") else int(round(qty))
    if per_trip <= 0:
        return None

    m_days = re.search(r"(\d+)\s*(?:dias|dia|veces)", norm)
    if "todos los dias" in norm or "diario" in norm or "diaria" in norm:
        days = 7
    elif m_days:
        days = max(1, min(7, int(m_days.group(1))))
    elif any(k in norm for k in ("semana", "semanal")):
        days = 1
    else:
        days = 5

    round_trip = 2 if ("ida y vuelta" in norm or "ir y volver" in norm or ("ir al" in norm and "solo ida" not in norm)) else 1
    weekly = min(5040, per_trip * round_trip * days)
    if days == 1 and round_trip == 1:
        desc = f"{_fmt_hours(weekly)}/semana"
    else:
        tramo = "ida y vuelta" if round_trip == 2 else "por sesión"
        desc = f"{per_trip} min ({tramo}) × {days} días = {_fmt_hours(weekly)}/sem"

    patch = ConstraintPatch(
        intent=f"Ajustar traslados y holgura a {_fmt_hours(weekly)}/sem",
        ops=[
            PatchOp(
                op=PatchOpType.set_buffer,
                value={"fixed_overhead_min_week": weekly},
                reason=f"Traslado/holgura: {desc}",
            )
        ],
        notes=f"Ajusté tu colchón fijo de traslados y preparación a {_fmt_hours(weekly)} por semana ({desc}).",
    )
    return patch.notes, patch


def build_offline_reply(
    message: str,
    activities: list[dict[str, Any]],
    base_date: date | None = None,
    timezone_name: str = DEFAULT_TZ,
    sprint_blocks: list[dict[str, Any]] | None = None,
) -> tuple[str, ConstraintPatch | None]:
    text = message.strip()
    names = [str(a["name"]) for a in activities]
    by_name = {str(a["name"]): a for a in activities}
    norm = _norm(text)
    commute_hit = _parse_commute_patch(text)
    if commute_hit is not None:
        return commute_hit
    tz = _tz(timezone_name)
    now_local = datetime.now(tz)

    def make_patch(intent: str, ops: list[PatchOp], custom_reply: str | None = None) -> tuple[str, ConstraintPatch]:
        patch = ConstraintPatch(
            intent=intent,
            ops=ops,
            notes=f"Zona horaria aplicada: {timezone_name} (UTC-5).",
        )
        reply = custom_reply or f"Propuesta lista: {intent}. Puedes simular cómo queda tu calendario o aplicarla directamente."
        return reply, patch

    # 1) Recomendación / análisis de productividad para un día o la semana
    if any(
        k in norm
        for k in (
            "productiv",
            "como mejor",
            "que me recomiend",
            "consejo",
            "analiz",
            "como ves mi",
            "como esta mi",
            "resumen de mi",
        )
    ) and not any(k in norm for k in ("sacrific", "recorto", "liberar")):
        return _build_day_advice(text, activities, base_date, sprint_blocks, now_local)

    # 2) Qué sacrificar / liberar horas / sobrecarga
    if any(
        k in norm
        for k in (
            "sacrific",
            "que recorto",
            "que bajo",
            "que quito",
            "no me alcanza",
            "saturad",
            "sobrecarg",
            "liberar ",
            "me faltan horas",
            "pierdo ",
            "perdi ",
        )
    ):
        return _build_sacrifice_recommendation(text, activities)

    # 3) Evento con hora exacta (ej. "reorganizar mi calendario para que el martes tenga clases de 8 a 12")
    time_range = _parse_time_range(norm)
    if time_range is not None:
        (sh, sm), (eh, em) = time_range
        ev_date = _parse_event_date(norm, now_local, (sh, sm))
        start_dt = datetime.combine(ev_date, time(sh, sm), tzinfo=tz)
        end_dt = datetime.combine(ev_date, time(eh, em), tzinfo=tz)
        if end_dt <= start_dt:
            end_dt = start_dt + timedelta(hours=1)

        title = _clean_event_title(text, names)
        day_lbl = f"{WEEKDAYS_LABEL[ev_date.weekday()]} {ev_date.day:02d}/{ev_date.month:02d}"
        dur_min = int((end_dt - start_dt).total_seconds() // 60)

        op = PatchOp(
            op=PatchOpType.add_urgent_event,
            value={
                "title": title,
                "start": start_dt.isoformat(),
                "end": end_dt.isoformat(),
            },
            reason=f"Fijar «{title}» el {day_lbl} de {sh:02d}:{sm:02d} a {eh:02d}:{em:02d} (hora Perú).",
        )
        reply = (
            f"Listo: puedo fijar «{title}» el {day_lbl} de {sh:02d}:{sm:02d} a {eh:02d}:{em:02d} "
            f"({_fmt_hours(dur_min)}) y reorganizar automáticamente el resto del día con CP-SAT para que nada choque."
        )
        return make_patch(
            f"Fijar «{title}» el {day_lbl} ({sh:02d}:{sm:02d}–{eh:02d}:{em:02d})",
            [op],
            custom_reply=reply,
        )

    # 4) Crear actividad recurrente semanal ("nueva actividad de inglés 3 horas a la semana")
    if any(k in norm for k in ("nueva actividad", "crear actividad", "agregar actividad", "a la semana", "por semana", "/sem")) and any(
        k in norm for k in ("agrega", "crea", "anade", "quiero", "nueva")
    ):
        req_min = _extract_hours_requested(norm) or 180
        title = _clean_event_title(re.sub(r"\b(?:nueva\s+actividad|actividad|a\s+la\s+semana|por\s+semana|/sem)\b", "", text, flags=re.IGNORECASE), [])
        if title.casefold() not in {n.casefold() for n in names}:
            pillars = [str(a.get("pillar", "")) for a in activities if a.get("pillar")]
            default_pillar = pillars[0] if pillars else "Personal"
            cmin = 30 if req_min < 120 else 60
            cmax = min(180, max(cmin, req_min))
            op = PatchOp(
                op=PatchOpType.add_activity,
                value={
                    "name": title,
                    "pillar": default_pillar,
                    "bands": {
                        "min": max(30, int(round(req_min * 0.5))),
                        "target": req_min,
                        "max": min(10080, int(round(req_min * 1.5))),
                    },
                    "priority": 3,
                    "kind": "flexible_deliverable",
                    "energy": "medium",
                    "chunks": {"min": cmin, "max": cmax},
                },
                reason=f"Agregar nueva actividad semanal «{title}» ({_fmt_hours(req_min)}/sem).",
            )
            return make_patch(
                f"Crear actividad «{title}» ({_fmt_hours(req_min)}/sem)",
                [op],
                custom_reply=f"Puedo crear la actividad «{title}» con meta de {_fmt_hours(req_min)}/sem en el área {default_pillar} y recalcular tu horario.",
            )

    # 5) Agregar bloque en un día específico CON duración pero SIN hora exacta
    # Ej: "quiero agregar mas cosas al domingo, quiero estudiar 2 horas de matematicas este domingo"
    dur_req = _extract_hours_requested(norm)
    has_day_ref = _extract_weekday(norm) is not None or any(w in norm for w in ("hoy", "manana", "pasado manana"))
    if has_day_ref and (dur_req is not None or any(k in norm for k in ("agrega", "pon", "quiero", "estudiar", "hacer", "reunion", "clase", "cita", "evento", "olvide", "imprevisto"))):
        duration = max(30, min(360, dur_req or 120))
        period_hint = (
            "manana" if any(k in norm for k in ("de la manana", "en la manana", "por la manana")) else
            "tarde" if any(k in norm for k in ("de la tarde", "en la tarde", "por la tarde")) else
            "noche" if any(k in norm for k in ("de la noche", "en la noche", "por la noche")) else
            None
        )
        ev_date = _parse_event_date(norm, now_local, (10, 0))
        s_mod, e_mod = _find_free_slot_on_date(ev_date, duration, base_date, sprint_blocks, period_hint)
        sh, sm = divmod(s_mod, 60)
        eh, em = divmod(e_mod, 60)
        start_dt = datetime.combine(ev_date, time(sh, sm), tzinfo=tz)
        end_dt = datetime.combine(ev_date, time(eh, em), tzinfo=tz)

        title = _clean_event_title(text, names)
        day_lbl = f"{WEEKDAYS_LABEL[ev_date.weekday()]} {ev_date.day:02d}/{ev_date.month:02d}"
        op = PatchOp(
            op=PatchOpType.add_urgent_event,
            value={
                "title": title,
                "start": start_dt.isoformat(),
                "end": end_dt.isoformat(),
            },
            reason=f"Bloque sugerido el {day_lbl} de {sh:02d}:{sm:02d} a {eh:02d}:{em:02d} ({_fmt_hours(duration)}).",
        )
        reply = (
            f"Encontré un buen espacio el {day_lbl} de {sh:02d}:{sm:02d} a {eh:02d}:{em:02d} ({_fmt_hours(duration)}) "
            f"para «{title}». Si prefieres otra hora exacta dime (ej. «de 4 a 6pm») o aplícalo así para reacomodar tu día."
        )
        return make_patch(
            f"Agendar «{title}» el {day_lbl} ({sh:02d}:{sm:02d}–{eh:02d}:{em:02d})",
            [op],
            custom_reply=reply,
        )

    # 6) Más descanso / sueño
    if any(k in norm for k in ("mas descanso", "necesito descanso", "mas sueno", "dormir mas")):
        rest = next((c for c in names if any(k in _norm(c) for k in ("dormir", "descanso", "sueno"))), None)
        if rest:
            act = by_name[rest]
            old_target = int(act["target_min_week"])
            old_max = int(act["max_min_week"])
            add = _extract_hours_requested(norm) or max(60, old_target // 10)
            target = min(10080, old_target + add)
            maxv = max(old_max, target)
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=rest,
                value={"target_min_week": target, "max_min_week": maxv},
                reason=f"Aumentar {rest} en {_fmt_hours(add)}/sem.",
            )
            return make_patch(f"Subir {rest} a {_fmt_hours(target)}/sem", [op])
        op = PatchOp(
            op=PatchOpType.set_buffer,
            value={"buffer_pct": 15},
            reason="Ampliar el margen semanal para descanso e imprevistos.",
        )
        return make_patch("Ampliar margen de descanso al 15%", [op])

    # 7) Quitar / pausar una actividad
    removed_tail = _extract_after(message, ["quita ", "quitar ", "elimina ", "eliminar ", "pausa ", "pausar ", "sin "])
    if removed_tail is not None:
        act_name = _find_activity(removed_tail, names)
        if act_name:
            op = PatchOp(
                op=PatchOpType.disable_activity,
                activity=act_name,
                value={},
                reason=f"Pausar temporalmente {act_name} para liberar tiempo.",
            )
            return make_patch(f"Pausar {act_name}", [op])

    # 8) Reducir una actividad
    reduce_tail = _extract_after(
        message,
        ["menos ", "no puedo con ", "no puedo ", "reducir ", "reduce ", "bajar ", "baja ", "recortar ", "recorta "],
    )
    if reduce_tail is not None:
        act_name = _find_activity(reduce_tail, names)
        if act_name:
            act = by_name[act_name]
            old_target = int(act["target_min_week"])
            old_min = int(act["min_min_week"])
            old_max = int(act["max_min_week"])
            custom_cut = _extract_hours_requested(norm)
            cut = custom_cut if custom_cut is not None else max(60, old_target // 4)
            new_target = max(old_min, old_target - cut)
            if new_target >= old_target:
                return f"{act_name} ya está en su mínimo semanal ({_fmt_hours(old_min)}/sem).", None
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=act_name,
                value={"target_min_week": new_target, "max_min_week": max(new_target, old_max)},
                reason=f"Reducir {act_name} de {_fmt_hours(old_target)} a {_fmt_hours(new_target)}/sem.",
            )
            return make_patch(f"Reducir {act_name} a {_fmt_hours(new_target)}/sem", [op])

    # 9) Subir / priorizar una actividad
    more_tail = _extract_after(message, ["mas ", "prioriza ", "priorizar ", "aumenta ", "aumentar ", "sube ", "subir "])
    if more_tail is not None:
        act_name = _find_activity(more_tail, names)
        if act_name:
            act = by_name[act_name]
            old_target = int(act["target_min_week"])
            old_max = int(act["max_min_week"])
            custom_add = _extract_hours_requested(norm)
            add = custom_add if custom_add is not None else max(60, old_target // 5)
            new_target = min(10080, old_target + add)
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=act_name,
                value={"target_min_week": new_target, "max_min_week": max(old_max, new_target)},
                reason=f"Aumentar {act_name} a {_fmt_hours(new_target)}/sem.",
            )
            return make_patch(f"Subir {act_name} a {_fmt_hours(new_target)}/sem", [op])

    reply = (
        "Puedo ayudarte con cosas concretas sobre tu horario. Por ejemplo:\n"
        "• «Reorganiza mi martes para tener clases de 8 a 12»\n"
        "• «Quiero estudiar 2 horas de matemáticas este domingo»\n"
        "• «¿Qué me recomiendas para que mi jueves sea más productivo?»\n"
        "• «¿Qué sacrifico para liberar 4 horas esta semana?»"
    )
    return reply, None


class OfflineProvider(Provider):
    name = "offline"

    def complete(self, system: str, user: str) -> str:
        activities: list[dict[str, Any]] = []
        act_block = re.search(r"ACTIVIDADES.*?:\n(.*?)\nMENSAJE DEL USUARIO:\n", user, re.S)
        if act_block:
            for line in act_block.group(1).splitlines():
                line = line.strip()
                if not line.startswith("- "):
                    continue
                parts = [p.strip() for p in line[2:].split("|")]
                if len(parts) >= 3:
                    try:
                        m_min = re.search(r"min=(\d+)", line)
                        m_tgt = re.search(r"target=(\d+)", line)
                        m_max = re.search(r"max=(\d+)", line)
                        m_pri = re.search(r"(?:peso|priority)=(\d+)", line)
                        m_pil = re.search(r"pillar=([^|]+)", line)
                        m_knd = re.search(r"kind=([^|]+)", line)
                        m_eng = re.search(r"energy=([^|]+)", line)
                        if m_min and m_tgt and m_max and m_pri:
                            activities.append(
                                {
                                    "name": parts[0],
                                    "pillar": m_pil.group(1).strip() if m_pil else "",
                                    "min_min_week": int(m_min.group(1)),
                                    "target_min_week": int(m_tgt.group(1)),
                                    "max_min_week": int(m_max.group(1)),
                                    "priority": int(m_pri.group(1)),
                                    "kind": m_knd.group(1).strip() if m_knd else "flexible_deliverable",
                                    "energy": m_eng.group(1).strip() if m_eng else "medium",
                                }
                            )
                    except (ValueError, IndexError):
                        continue
        msg_match = re.search(r"MENSAJE DEL USUARIO:\n(.*)", user, re.S)
        message = msg_match.group(1).strip() if msg_match else user
        reply, patch = build_offline_reply(message, activities)
        if patch is None:
            return reply
        return json.dumps(patch.model_dump(mode="json"), ensure_ascii=False)
