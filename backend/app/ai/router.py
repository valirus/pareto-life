from __future__ import annotations

import json
import logging
import os
import re
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.ai.parse import PatchParseError, parse_with_retry
from app.ai.providers import build_provider
from app.ai.providers.offline import DEFAULT_TZ, build_offline_reply
from app.ai.schema import ConstraintPatch
from app.config import get_settings

logger = logging.getLogger(__name__)

PROVIDER_NAMES = ("gemini", "nvidia", "inferway", "groq", "offline")
KEY_BY_PROVIDER = {
    "gemini": "GEMINI_API_KEY",
    "nvidia": "NVIDIA_API_KEY",
    "inferway": "INFERWAY_API_KEY",
    "groq": "GROQ_API_KEY",
}
WEEKDAYS_ES = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]


def _env(name: str, default: str = "") -> str:
    if name in os.environ:
        return os.environ[name]
    return str(getattr(get_settings(), name, default) or "")


def resolve_active_provider() -> str:
    requested = _env("AI_PROVIDER", "offline").strip().lower()
    if requested not in PROVIDER_NAMES or requested == "offline":
        return "offline"
    key_name = KEY_BY_PROVIDER.get(requested)
    if not key_name or not _env(key_name):
        return "offline"
    return requested


def build_system_prompt() -> str:
    schema = json.dumps(ConstraintPatch.model_json_schema(), ensure_ascii=False)
    return (
        "Eres el asistente de planificación de pareto-life (zona horaria Perú, America/Lima, UTC-5).\n"
        "Tu misión: ayudar al usuario de forma simple y clara a (1) agendar eventos a la hora exacta que pida, "
        "(2) ajustar su colchón de traslados/preparación/holgura, o (3) decidir QUÉ SACRIFICAR según el peso (priority 1..5) y las horas semanales/diarias de cada actividad.\n"
        "Reglas obligatorias:\n"
        "- Escribe para alguien sin conocimientos técnicos, en frases cortas.\n"
        "- Nunca uses set_buffer para mover horas del horario. Para mover todo usa op='shift_schedule' con {'minutes': N} (positivo = más tarde).\n"
        "- Si piden consejo, preguntan algo o falta un dato (hora, día), NO inventes cambios: responde SOLO "
        "{\"answer\": \"texto\"} con consejos concretos basados en su horario y avance (máx 6 frases).\n"
        "- Si piden un cambio, responde SOLO con un JSON ConstraintPatch válido (sin markdown).\n"
        "- Para eventos con fecha/hora usa op='add_urgent_event' con {title, start, end} en ISO-8601 "
        "CON OFFSET DE PERÚ '-05:00' (ej: '2026-12-30T18:00:00-05:00'). Respeta estrictamente hoy/mañana/día de la semana "
        "respecto a FECHA_HORA_ACTUAL_PERU.\n"
        "- Si el usuario menciona tiempo de traslado, viaje, cambiarse de ropa, preparación o holgura "
        "(ej. 'tardo 30 min en ir al trabajo'), calcula el total semanal en minutos y usa op='set_buffer' con "
        "{'fixed_overhead_min_week': total_min_sem} (o ajusta 'buffer_pct' si habla de porcentaje de margen).\n"
        "- Cuando el usuario pida qué sacrificar o liberar horas, recorta primero actividades flexibles con menor priority (1..3) "
        "respetando min_min_week <= target_min_week <= max_min_week, protegiendo Dormir, Comer y actividades priority 5.\n"
        "- En 'intent' escribe un resumen claro en español de lo que propones.\n"
        "- En 'notes' escribe una recomendación breve y directa (máx 3 frases) explicando qué sacrificas o cómo queda en el horario.\n"
        "- 'activity' debe coincidir EXACTAMENTE con el nombre de una actividad existente para set_band, set_priority, set_energy y disable_activity.\n"
        f"JSON Schema ConstraintPatch:\n{schema}"
    )


def _summarize_sprint_blocks(
    sprint_blocks: list[dict[str, Any]] | None,
    sprint_start: date | None,
) -> str:
    if not sprint_blocks or sprint_start is None:
        return ""
    by_day: dict[int, list[str]] = {}
    for b in sprint_blocks:
        day = int(b.get("day", -1))
        if 0 <= day < 7:
            s_mod = int(b.get("start_min", 0)) % 1440
            e_mod = int(b.get("end_min", 0)) % 1440
            by_day.setdefault(day, []).append(
                f"{s_mod // 60:02d}:{s_mod % 60:02d}-{e_mod // 60:02d}:{e_mod % 60:02d} {b.get('name', '')}"
            )
    if not by_day:
        return ""
    out = ["BLOQUES YA PROGRAMADOS (semana 1):"]
    for day in sorted(by_day):
        d = sprint_start + timedelta(days=day)
        lbl = f"{WEEKDAYS_ES[d.weekday()]} {d.isoformat()}"
        out.append(f"- {lbl}: " + ", ".join(by_day[day][:8]))
    return "\n".join(out)


def format_user_prompt(
    message: str,
    activities: list[dict[str, Any]],
    sprint_start: date | None = None,
    timezone_name: str = DEFAULT_TZ,
    habit_context: str = "",
    sprint_blocks: list[dict[str, Any]] | None = None,
    overhead_context: dict[str, int] | None = None,
) -> str:
    try:
        tz = ZoneInfo(timezone_name)
    except Exception:
        tz = ZoneInfo(DEFAULT_TZ)
        timezone_name = DEFAULT_TZ

    now_local = datetime.now(tz)
    weekday_name = WEEKDAYS_ES[now_local.weekday()]
    tomorrow = now_local.date() + timedelta(days=1)

    lines = [
        f"ZONA_HORARIA: {timezone_name} (UTC-5)",
        f"FECHA_HORA_ACTUAL_PERU: {now_local.isoformat(timespec='minutes')} ({weekday_name})",
        f"MAÑANA_PERU: {tomorrow.isoformat()} ({WEEKDAYS_ES[tomorrow.weekday()]})",
    ]
    if sprint_start:
        sprint_end = sprint_start + timedelta(days=13)
        lines.append(f"VENTANA_HORARIO_ACTUAL: {sprint_start.isoformat()} a {sprint_end.isoformat()}")

    if overhead_context:
        lines.append(
            f"COLCHÓN ACTUAL: buffer_pct={overhead_context.get('buffer_pct', 10)}%, "
            f"traslados_y_holgura_fija={overhead_context.get('fixed_overhead_min_week', 0)} min/sem"
        )

    lines.append("ACTIVIDADES (peso=priority de 1 a 5; horas en minutos/semana):")
    for a in activities:
        hrs_wk = round(int(a.get("target_min_week", 0)) / 60.0, 1)
        lines.append(
            "- {name} | peso={priority}/5 | meta={hrs_wk}h/sem (min={min_m}, target={target_m}, max={max_m} min) "
            "| pillar={pillar} | kind={kind} | energy={energy}".format(
                name=a["name"],
                priority=a.get("priority", 3),
                hrs_wk=hrs_wk,
                min_m=a.get("min_min_week", 0),
                target_m=a.get("target_min_week", 0),
                max_m=a.get("max_min_week", 0),
                pillar=a.get("pillar", ""),
                kind=a.get("kind", ""),
                energy=a.get("energy", ""),
            )
        )
    blocks_summary = _summarize_sprint_blocks(sprint_blocks, sprint_start)
    if blocks_summary:
        lines.append(blocks_summary)
    if habit_context:
        lines.append(habit_context)
    lines.append("MENSAJE DEL USUARIO:")
    lines.append(message)
    return "\n".join(lines)


def _offline(message, *args, **kwargs):
    reply, patch = build_offline_reply(message, *args, **kwargs)
    m = message.strip().lower()
    if patch and any(o.op.value == "add_urgent_event" for o in patch.ops) and (
        "?" in m or re.match(r"(no|ya|qu[eé]|c[oó]mo|cu[aá]ndo)\b", m)
    ):
        return "Ahora no puedo responder eso, así que no propuse cambios. Inténtalo en un momento.", None
    return reply, patch


def run_chat(
    message: str,
    activities: list[dict[str, Any]],
    sprint_start: date | None = None,
    timezone_name: str = DEFAULT_TZ,
    habit_context: str = "",
    sprint_blocks: list[dict[str, Any]] | None = None,
    overhead_context: dict[str, int] | None = None,
) -> tuple[str, ConstraintPatch | None, str]:
    active = resolve_active_provider()
    if active == "offline":
        reply, patch = _offline(
            message,
            activities,
            base_date=sprint_start,
            timezone_name=timezone_name,
            sprint_blocks=sprint_blocks,
        )
        return reply, patch, "offline"

    provider = build_provider(active)
    system = build_system_prompt()
    user = format_user_prompt(
        message,
        activities,
        sprint_start,
        timezone_name=timezone_name,
        habit_context=habit_context,
        sprint_blocks=sprint_blocks,
        overhead_context=overhead_context,
    )
    try:
        raw = provider.complete(system, user)
        try:
            data = json.loads(raw.strip().strip("`").removeprefix("json"))
        except ValueError:
            data = None
        if isinstance(data, dict) and isinstance(data.get("answer"), str):
            return data["answer"].strip(), None, active

        def retry_call(err_text: str) -> str:
            retry_user = (
                user
                + "\n\nERROR DE VALIDACIÓN ANTERIOR:\n"
                + err_text[:1500]
                + "\nDevuelve únicamente el objeto JSON ConstraintPatch corregido (con offset -05:00 para fechas)."
            )
            return provider.complete(system, retry_user)

        try:
            patch = parse_with_retry(raw, retry_call)
            reply = patch.notes.strip() if patch.notes else f"Propuesta lista: {patch.intent}."
            return reply, patch, active
        except PatchParseError as exc:
            logger.warning("AI provider %s devolvió patch inválido: %s", active, exc)
    except Exception as exc:
        logger.warning("AI provider %s falló, cayendo a offline: %s", active, exc)

    reply, patch = _offline(
        message,
        activities,
        base_date=sprint_start,
        timezone_name=timezone_name,
        sprint_blocks=sprint_blocks,
    )
    return reply, patch, "offline"
