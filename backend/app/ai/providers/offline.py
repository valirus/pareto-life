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
    if "de la noche" in norm or "en la noche" in norm or "por la noche" in norm:
        period_hint = "noche"
    elif "de la tarde" in norm or "en la tarde" in norm or "por la tarde" in norm:
        period_hint = "tarde"
    elif "de la manana" in norm or "en la manana" in norm or "por la manana" in norm:
        period_hint = "manana"

    # Patrón: "de 3 a 5 pm", "de 15:00 a 17:30", "desde las 6pm hasta las 7:30pm", "3pm - 5pm"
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
            # Si solo la segunda hora tiene pm ("de 3 a 5 pm"), heredar pm a la primera si tiene sentido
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

    # Patrón simple: "a las 6pm", "a las 19:30"
    single_pat = re.search(r"a\s+las\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?", norm)
    if single_pat:
        h1 = int(single_pat.group(1))
        m1 = int(single_pat.group(2) or 0)
        mer1 = single_pat.group(3)
        if h1 <= 23 and m1 < 60:
            sh = _to_24h(h1, mer1, period_hint)
            eh = min(23, sh + 1)
            return (sh, m1), (eh, m1)

    return None


def _parse_event_date(norm: str, now_local: datetime, start_hm: tuple[int, int]) -> date:
    today = now_local.date()

    # Fecha explícita YYYY-MM-DD
    m_iso = re.search(r"\b(20\d{2})-(\d{1,2})-(\d{1,2})\b", norm)
    if m_iso:
        try:
            return date(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3)))
        except ValueError:
            pass

    # Fecha DD/MM
    m_dmy = re.search(r"\b(\d{1,2})/(\d{1,2})(?:/(20\d{2}))?\b", norm)
    if m_dmy:
        try:
            yr = int(m_dmy.group(3)) if m_dmy.group(3) else today.year
            return date(yr, int(m_dmy.group(2)), int(m_dmy.group(1)))
        except ValueError:
            pass

    if "pasado manana" in norm:
        return today + timedelta(days=2)
    if "manana" in norm and "de la manana" not in norm and "en la manana" not in norm and "por la manana" not in norm:
        return today + timedelta(days=1)
    if "hoy" in norm:
        return today

    for day_name, dow in WEEKDAYS.items():
        if re.search(rf"\b{day_name}\b", norm):
            delta = (dow - today.weekday()) % 7
            if delta == 0:
                candidate = datetime.combine(today, time(start_hm[0], start_hm[1]), tzinfo=now_local.tzinfo)
                if candidate <= now_local:
                    delta = 7
            return today + timedelta(days=delta)

    # Si no dijo día: usar hoy si esa hora aún no pasó en Perú, si no mañana
    candidate_today = datetime.combine(today, time(start_hm[0], start_hm[1]), tzinfo=now_local.tzinfo)
    if candidate_today > now_local:
        return today
    return today + timedelta(days=1)


def _clean_event_title(message: str, names: list[str]) -> str:
    # Si mencionó una actividad existente (ej. "pon guitarra mañana de 6 a 7pm"), usarla
    matched = _find_activity(message, names)
    if matched:
        return matched

    t = message.strip()
    # Quitar frase inicial de comando
    t = re.sub(
        r"^(?:por favor\s+)?(?:crea(?:me)?|crear|agrega(?:me)?|agregar|pon(?:me)?|poner|"
        r"agenda(?:me)?|agendar|programa(?:me)?|programar|reserva(?:me)?|reservar|"
        r"olvide(?:\s+que\s+tengo)?|olvidé(?:\s+que\s+tengo)?|tengo|surgio|surgió|"
        r"añade(?:me)?|anade(?:me)?)\s+",
        "",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(r"^(?:un\s+|una\s+|el\s+|la\s+)?(?:evento\s+(?:de\s+|urgente\s+)?)", "", t, flags=re.IGNORECASE)
    # Quitar rangos horarios y fechas
    t = re.sub(
        r"(?:de(?:sde)?(?:\s+las)?\s+)?\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*"
        r"(?:a|hasta|-|–)\s*(?:las\s+)?\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?",
        "",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(r"a\s+las\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?", "", t, flags=re.IGNORECASE)
    t = re.sub(
        r"\b(?:hoy|mañana|manana|pasado\s+mañana|pasado\s+manana|este|esta|el\s+proximo|el\s+próximo|"
        r"lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado|domingo|"
        r"de\s+la\s+mañana|de\s+la\s+manana|en\s+la\s+mañana|por\s+la\s+mañana|"
        r"de\s+la\s+tarde|en\s+la\s+tarde|por\s+la\s+tarde|"
        r"de\s+la\s+noche|en\s+la\s+noche|por\s+la\s+noche|para\s+el|el|la|en|de)\b",
        " ",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(r"\s+", " ", t).strip(" ,.-:;")
    if len(t) < 2:
        return "Evento programado"
    return t[:1].upper() + t[1:199]


def _extract_hours_requested(norm: str) -> int | None:
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:h|hrs|hora|horas)\b", norm)
    if not m:
        return None
    val = float(m.group(1).replace(",", "."))
    if val <= 0 or val > 60:
        return None
    return int(round(val * 60))


def _build_sacrifice_recommendation(
    message: str, activities: list[dict[str, Any]]
) -> tuple[str, ConstraintPatch | None]:
    norm = _norm(message)
    desired_cut = _extract_hours_requested(norm)

    # Identificar actividades sacrificables: no anclas de dormir/comer, ordenadas por menor peso (prioridad)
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
            "Para liberar espacio, necesitarías bajar el mínimo de alguna actividad de peso bajo en Mis actividades.",
            None,
        )

    # Si el usuario no indicó horas, sugerimos liberar ~4h (240 min) de las actividades de menor peso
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
                reason=f"Peso {priority}/5: recorta {_fmt_hours(cut)}/sem para proteger tus prioridades altas.",
            )
        )
        summary_lines.append(
            f"• {act['name']} (peso {priority}/5): baja de {_fmt_hours(target)}/sem a "
            f"{_fmt_hours(new_target)}/sem (−{_fmt_hours(cut)}/sem, aprox. −{_fmt_hours(round(cut / 7))}/día)"
        )
        remaining -= cut

    if not ops:
        return (
            "No encontré suficiente margen para recortar sin romper tus mínimos actuales.",
            None,
        )

    total_freed = (desired_cut if desired_cut is not None else 240) - max(0, remaining)
    prot_names = ", ".join(str(a["name"]) for a in protected[:4])
    reply = (
        f"Para liberar {_fmt_hours(total_freed)} esta semana sin afectar lo más importante, "
        f"te recomiendo sacrificar primero tus actividades de menor peso:\n"
        + "\n".join(summary_lines)
        + (f"\nTus actividades clave ({prot_names}) quedan intactas." if prot_names else "")
        + "\nPuedes previsualizar cómo quedaría tu calendario y aplicarlo en un clic."
    )
    patch = ConstraintPatch(
        intent=f"Liberar {_fmt_hours(total_freed)}/sem recortando actividades de menor peso",
        ops=ops,
        notes="Recomendación basada en el peso (prioridad 1-5) y margen semanal de cada actividad.",
    )
    return reply, patch


def build_offline_reply(
    message: str,
    activities: list[dict[str, Any]],
    base_date: date | None = None,
    timezone_name: str = DEFAULT_TZ,
) -> tuple[str, ConstraintPatch | None]:
    text = message.strip()
    names = [str(a["name"]) for a in activities]
    by_name = {str(a["name"]): a for a in activities}
    norm = _norm(text)
    tz = _tz(timezone_name)
    now_local = datetime.now(tz)

    def make_patch(intent: str, ops: list[PatchOp], custom_reply: str | None = None) -> tuple[str, ConstraintPatch]:
        patch = ConstraintPatch(
            intent=intent,
            ops=ops,
            notes=f"Hora local aplicada: {timezone_name} (UTC-5).",
        )
        reply = custom_reply or f"Listo: {intent}. Revisa la vista previa en el calendario y confirma para aplicarlo."
        return reply, patch

    # 1) Recomendación de qué sacrificar / sobrecarga / horas perdidas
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
            "recomiend",
            "pierdo ",
            "perdi ",
            "liberar ",
            "me faltan horas",
        )
    ):
        return _build_sacrifice_recommendation(text, activities)

    # 2) Evento con fecha/hora específica (respeta horario de Perú America/Lima)
    time_range = _parse_time_range(norm)
    event_trigger = any(
        k in norm
        for k in (
            "crea",
            "agrega",
            "pon ",
            "poner",
            "agenda",
            "programa",
            "reserva",
            "olvide",
            "evento",
            "imprevisto",
            "surgio",
            "reunion",
            "cita",
            "clase",
            "tramite",
            "tengo ",
            "anade",
        )
    )
    if time_range is not None and (event_trigger or any(w in norm for w in ("hoy", "manana", *WEEKDAYS.keys()))):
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
            reason=f"Bloque fijo el {day_lbl} de {sh:02d}:{sm:02d} a {eh:02d}:{em:02d} (hora Perú).",
        )
        reply = (
            f"Puedo agendar «{title}» el {day_lbl} de {sh:02d}:{sm:02d} a {eh:02d}:{em:02d} "
            f"(hora de Perú, {_fmt_hours(dur_min)}) y reacomodar el resto de tu horario para que no choque. "
            "Previsualízalo en el calendario o aplícalo directamente."
        )
        return make_patch(
            f"Agendar «{title}» el {day_lbl} ({sh:02d}:{sm:02d}–{eh:02d}:{em:02d})",
            [op],
            custom_reply=reply,
        )

    # 3) Evento imprevisto sin hora explícita ("olvidé un trámite")
    if any(k in norm for k in ("olvide", "evento urgente", "imprevisto", "surgio")):
        title = _clean_event_title(text, names)
        ev_date = _parse_event_date(norm, now_local, (10, 0))
        start_dt = datetime.combine(ev_date, time(10, 0), tzinfo=tz)
        end_dt = datetime.combine(ev_date, time(12, 0), tzinfo=tz)
        op = PatchOp(
            op=PatchOpType.add_urgent_event,
            value={
                "title": title,
                "start": start_dt.isoformat(),
                "end": end_dt.isoformat(),
            },
            reason="Evento imprevisto en horario de Perú (10:00–12:00 por defecto).",
        )
        return make_patch(f"Agregar «{title}» (10:00–12:00 hora Perú)", [op])

    # 4) Más descanso / sueño
    if any(k in norm for k in ("mas descanso", "necesito descanso", "mas sueno")):
        rest = next(
            (c for c in names if any(k in _norm(c) for k in ("dormir", "descanso", "sueno"))),
            None,
        )
        if rest:
            act = by_name[rest]
            old_target = int(act["target_min_week"])
            old_max = int(act["max_min_week"])
            target = min(old_max, min(10080, old_target + max(60, old_target // 10)))
            maxv = max(old_max, target)
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=rest,
                value={"target_min_week": target, "max_min_week": maxv},
                reason="Aumentar descanso semanal según tu pedido.",
            )
            return make_patch(f"Subir {rest} a {_fmt_hours(target)}/sem", [op])
        op = PatchOp(
            op=PatchOpType.set_buffer,
            value={"buffer_pct": 15},
            reason="Ampliar el margen semanal para descanso e imprevistos.",
        )
        return make_patch("Ampliar margen de descanso al 15%", [op])

    # 5) Quitar / pausar una actividad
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

    # 6) Reducir una actividad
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
            new_max = max(new_target, old_max)
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=act_name,
                value={"target_min_week": new_target, "max_min_week": new_max},
                reason=f"Reducir {act_name} de {_fmt_hours(old_target)} a {_fmt_hours(new_target)}/sem.",
            )
            return make_patch(f"Reducir {act_name} a {_fmt_hours(new_target)}/sem", [op])

    # 7) Más tiempo / priorizar una actividad
    more_tail = _extract_after(message, ["mas ", "prioriza ", "priorizar ", "aumenta ", "aumentar ", "sube ", "subir "])
    if more_tail is not None:
        act_name = _find_activity(more_tail, names)
        if act_name:
            act = by_name[act_name]
            old_target = int(act["target_min_week"])
            old_max = int(act["max_min_week"])
            custom_add = _extract_hours_requested(norm)
            add = custom_add if custom_add is not None else max(60, old_target // 5)
            new_target = min(old_max, min(10080, old_target + add))
            new_max = max(old_max, new_target)
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=act_name,
                value={"target_min_week": new_target, "max_min_week": new_max},
                reason=f"Aumentar {act_name} a {_fmt_hours(new_target)}/sem.",
            )
            return make_patch(f"Subir {act_name} a {_fmt_hours(new_target)}/sem", [op])

    reply = (
        "Puedo ayudarte a agendar eventos con hora exacta (hora Perú) o decirte qué sacrificar. Prueba escribir:\n"
        "• «Crea un evento de guitarra mañana de 6 a 7:30 pm»\n"
        "• «¿Qué sacrifico para liberar 4 horas esta semana?»\n"
        "• «Menos Ocio» o «Necesito más descanso»"
    )
    return reply, None


class OfflineProvider(Provider):
    name = "offline"

    def complete(self, system: str, user: str) -> str:
        activities: list[dict[str, Any]] = []
        act_block = re.search(r"ACTIVIDADES:\n(.*?)\nMENSAJE DEL USUARIO:\n", user, re.S)
        if act_block:
            for line in act_block.group(1).splitlines():
                line = line.strip()
                if not line.startswith("- "):
                    continue
                parts = [p.strip() for p in line[2:].split("|")]
                if len(parts) >= 6:
                    try:
                        activities.append(
                            {
                                "name": parts[0],
                                "pillar": parts[1].split("=", 1)[-1],
                                "min_min_week": int(parts[2].split("=", 1)[-1]),
                                "target_min_week": int(parts[3].split("=", 1)[-1]),
                                "max_min_week": int(parts[4].split("=", 1)[-1]),
                                "priority": int(parts[5].split("=", 1)[-1]),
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
