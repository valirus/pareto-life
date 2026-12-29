from __future__ import annotations

import json
import os
from datetime import date
from typing import Any

from app.ai.parse import PatchParseError, parse_with_retry
from app.ai.providers import ProviderError, build_provider
from app.ai.providers.offline import build_offline_reply
from app.ai.schema import ConstraintPatch
from app.config import get_settings

PROVIDER_NAMES = ("gemini", "nvidia", "inferway", "groq", "offline")
KEY_BY_PROVIDER = {
    "gemini": "GEMINI_API_KEY",
    "nvidia": "NVIDIA_API_KEY",
    "inferway": "INFERWAY_API_KEY",
    "groq": "GROQ_API_KEY",
}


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
        "Eres el asistente de restricciones de pareto-life. Convierte el mensaje del usuario "
        "en un objeto JSON ConstraintPatch válido. Reglas obligatorias:\n"
        "- Responde SOLO con un objeto JSON, sin markdown ni explicaciones fuera del JSON.\n"
        "- Nunca asignes minutos finales ni allocations; solo cambia restricciones.\n"
        "- ops debe tener entre 1 y 12 elementos; cada op necesita reason en español (1..300 chars).\n"
        "- activity debe ser el nombre EXACTO de una actividad existente para set_band, "
        "set_priority, set_energy y disable_activity.\n"
        "- add_activity requiere name, pillar, bands {min,target,max}, priority, kind, energy, chunks {min,max}.\n"
        "- set_buffer usa {buffer_pct} entre 0 y 50.\n"
        "- add_urgent_event usa {title,start,end} ISO-8601, start<end, duración <= 14 días.\n"
        "- Nada de texto libre: si no hay un cambio claro, devuelve un JSON inválido no; "
        "mejor responde con texto breve explicando que no hay cambios.\n"
        f"JSON Schema ConstraintPatch:\n{schema}"
    )


def format_user_prompt(
    message: str,
    activities: list[dict[str, Any]],
    sprint_start: date | None = None,
) -> str:
    lines = []
    if sprint_start:
        lines.append(f"FECHA_INICIO_SPRINT: {sprint_start.isoformat()}")
    lines.append("ACTIVIDADES:")
    for a in activities:
        lines.append(
            "- {name} | pillar={pillar} | min={min_min_week} | target={target_min_week} "
            "| max={max_min_week} | priority={priority} | kind={kind} | energy={energy}".format(
                name=a["name"],
                pillar=a.get("pillar", ""),
                min_min_week=a.get("min_min_week", 0),
                target_min_week=a.get("target_min_week", 0),
                max_min_week=a.get("max_min_week", 0),
                priority=a.get("priority", 3),
                kind=a.get("kind", ""),
                energy=a.get("energy", ""),
            )
        )
    lines.append("MENSAJE DEL USUARIO:")
    lines.append(message)
    return "\n".join(lines)


def run_chat(
    message: str,
    activities: list[dict[str, Any]],
    sprint_start: date | None = None,
) -> tuple[str, ConstraintPatch | None, str]:
    active = resolve_active_provider()
    if active == "offline":
        reply, patch = build_offline_reply(message, activities, base_date=sprint_start)
        return reply, patch, "offline"

    provider = build_provider(active)
    system = build_system_prompt()
    user = format_user_prompt(message, activities, sprint_start)
    try:
        raw = provider.complete(system, user)

        def retry_call(err_text: str) -> str:
            retry_user = (
                user
                + "\n\nERROR DE VALIDACIÓN ANTERIOR:\n"
                + err_text[:1500]
                + "\nDevuelve únicamente el objeto JSON ConstraintPatch corregido."
            )
            return provider.complete(system, retry_user)

        try:
            patch = parse_with_retry(raw, retry_call)
            reply = f"Propuesta lista: {patch.intent}. Revisa la vista previa antes de confirmar."
            return reply, patch, active
        except PatchParseError:
            pass
    except Exception:
        pass
    # Fallback determinista offline si el proveedor falla o devuelve un patch inválido
    reply, patch = build_offline_reply(message, activities, base_date=sprint_start)
    return reply, patch, "offline"
