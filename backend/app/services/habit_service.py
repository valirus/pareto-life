from __future__ import annotations

import json
import logging
from collections import defaultdict
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.ai.providers import build_provider
from app.ai.router import resolve_active_provider
from app.models.activity import Activity
from app.models.habit_log import HabitLog
from app.models.pillar import Pillar

logger = logging.getLogger(__name__)

SLOTS = ("morning", "midday", "afternoon", "evening")
SLOT_LABELS = {
    "morning": "Mañana (06:30–11:30)",
    "midday": "Mediodía (11:30–14:30)",
    "afternoon": "Tarde (14:30–18:30)",
    "evening": "Noche (18:30–22:30)",
}
SLOT_SHORT = {
    "morning": "Mañana",
    "midday": "Mediodía",
    "afternoon": "Tarde",
    "evening": "Noche",
}
DEFAULT_ENERGY_PROFILE: dict[str, float] = {
    "morning": 4.2,
    "midday": 3.4,
    "afternoon": 2.9,
    "evening": 2.4,
}
PRIOR_WEIGHT = 2.0
_COACH_CACHE: dict[tuple[int, int, int, str], tuple[str, list[str], str]] = {}


def compute_energy_profile(db: Session, user_id: int) -> dict[str, Any]:
    logs = list(
        db.scalars(
            select(HabitLog)
            .where(HabitLog.user_id == user_id)
            .order_by(desc(HabitLog.logged_at), desc(HabitLog.id))
            .limit(120)
        ).all()
    )

    weighted_sum = {s: DEFAULT_ENERGY_PROFILE[s] * PRIOR_WEIGHT for s in SLOTS}
    weight_total = {s: PRIOR_WEIGHT for s in SLOTS}
    counts = {s: 0 for s in SLOTS}
    act_stats: dict[str, dict[str, Any]] = {}
    completed_count = 0

    for idx, log in enumerate(logs):
        slot = log.slot if log.slot in SLOTS else "morning"
        # Más peso a registros recientes
        recency = max(0.35, 1.0 - idx * 0.015)
        perf = 0.6 * float(log.energy_level) + 0.4 * float(log.focus_level)
        weighted_sum[slot] += perf * recency
        weight_total[slot] += recency
        counts[slot] += 1
        if log.completed:
            completed_count += 1

        if log.activity_name:
            entry = act_stats.setdefault(
                log.activity_name,
                {"count": 0, "done": 0, "perf_sum": 0.0, "slot_perf": defaultdict(list)},
            )
            entry["count"] += 1
            entry["done"] += 1 if log.completed else 0
            entry["perf_sum"] += perf
            entry["slot_perf"][slot].append(perf)

    scores = {s: round(weighted_sum[s] / weight_total[s], 2) for s in SLOTS}
    peak_slot = max(SLOTS, key=lambda s: scores[s])
    valley_slot = min(SLOTS, key=lambda s: scores[s])
    total_logs = len(logs)
    completion_rate = round((completed_count / total_logs) * 100) if total_logs > 0 else 100

    activity_patterns: list[dict[str, Any]] = []
    for name, st in act_stats.items():
        best_slot = max(
            st["slot_perf"].items(),
            key=lambda kv: sum(kv[1]) / len(kv[1]),
        )[0]
        activity_patterns.append(
            {
                "activity": name,
                "entries": st["count"],
                "completion_pct": round((st["done"] / st["count"]) * 100),
                "avg_score": round(st["perf_sum"] / st["count"], 1),
                "best_slot": best_slot,
                "best_slot_label": SLOT_SHORT[best_slot],
            }
        )
    activity_patterns.sort(key=lambda r: (-r["entries"], r["activity"]))

    recent_notes = [
        f"[{SLOT_SHORT.get(l.slot, l.slot)}] {l.activity_name or 'General'}: {l.note.strip()}"
        for l in logs[:8]
        if l.note and l.note.strip()
    ]

    return {
        "scores": scores,
        "counts": counts,
        "peak_slot": peak_slot,
        "peak_label": SLOT_LABELS[peak_slot],
        "valley_slot": valley_slot,
        "valley_label": SLOT_LABELS[valley_slot],
        "total_logs": total_logs,
        "completion_rate": completion_rate,
        "is_personalized": total_logs >= 2,
        "activity_patterns": activity_patterns[:6],
        "recent_notes": recent_notes,
    }


def format_habit_context(db: Session, user_id: int) -> str:
    prof = compute_energy_profile(db, user_id)
    if prof["total_logs"] == 0:
        return (
            "HÁBITOS APRENDIDOS: Sin registros todavía "
            "(se usa curva base: pico en Mañana 06:30–11:30, valle en Noche 18:30–22:30)."
        )
    curve = ", ".join(f"{SLOT_SHORT[s]}={prof['scores'][s]}/5 ({prof['counts'][s]} reg)" for s in SLOTS)
    lines = [
        f"HÁBITOS APRENDIDOS ({prof['total_logs']} registros, cumplimiento {prof['completion_rate']}%):",
        f"- Curva de energía/foco: {curve}",
        f"- Pico de mayor rendimiento: {prof['peak_label']}",
        f"- Valle de menor energía: {prof['valley_label']}",
    ]
    for ap in prof["activity_patterns"][:4]:
        lines.append(
            f"- {ap['activity']}: rinde mejor en {ap['best_slot_label']} "
            f"(score {ap['avg_score']}/5, cumplimiento {ap['completion_pct']}%)"
        )
    if prof["recent_notes"]:
        lines.append("- Notas recientes: " + " | ".join(prof["recent_notes"][:3]))
    return "\n".join(lines)


def _deterministic_coaching(
    profile: dict[str, Any], activities: list[dict[str, Any]]
) -> tuple[str, list[str]]:
    high_pri = [
        a["name"]
        for a in sorted(activities, key=lambda x: (-x["priority"], -x["target_min_week"]))
        if a["priority"] >= 4 and not a["name"].lower().startswith(("dormir", "comer"))
    ][:2]
    low_energy = [a["name"] for a in activities if a["energy"] == "low"][:2]

    if profile["total_logs"] == 0:
        summary = (
            "Todavía estamos usando una curva base (pico en la mañana). "
            "Registra 2 o 3 momentos de tu día para que el optimizador aprenda cuándo rindes mejor "
            "y reubique tus actividades clave automáticamente."
        )
        tips = [
            f"Protege tu {profile['peak_label'].lower()} para tus prioridades altas"
            + (f" ({', '.join(high_pri)})." if high_pri else "."),
            "Registra cómo terminas cada bloque desde el Calendario o desde Inicio.",
        ]
        return summary, tips

    summary = (
        f"Con base en tus {profile['total_logs']} registros, tu pico real de energía y enfoque está en "
        f"{profile['peak_label']} ({profile['scores'][profile['peak_slot']]}/5) y tu etapa más baja en "
        f"{profile['valley_label']} ({profile['scores'][profile['valley_slot']]}/5). "
        f"Tu cumplimiento actual es del {profile['completion_rate']}%."
    )
    tips: list[str] = []
    if high_pri:
        tips.append(
            f"Reserva la franja de {SLOT_SHORT[profile['peak_slot']].lower()} para {', '.join(high_pri)}: "
            "al generar tu próximo horario el motor priorizará ese cruce automáticamente."
        )
    if low_energy:
        tips.append(
            f"Mueve tareas livianas como {', '.join(low_energy)} hacia {SLOT_SHORT[profile['valley_slot']].lower()} "
            "para no gastar tu pico de concentración."
        )
    low_comp = [p for p in profile["activity_patterns"] if p["completion_pct"] < 65]
    if low_comp:
        first = low_comp[0]
        tips.append(
            f"En «{first['activity']}» tienes {first['completion_pct']}% de cumplimiento; "
            f"prueba bajar un poco sus horas semanales o moverla a {first['best_slot_label'].lower()}."
        )
    elif profile["activity_patterns"]:
        top = profile["activity_patterns"][0]
        tips.append(
            f"Tu mejor rendimiento registrado en «{top['activity']}» fue en {top['best_slot_label'].lower()} "
            f"({top['avg_score']}/5)."
        )
    return summary, tips[:3]


def build_habit_insights(db: Session, user_id: int) -> dict[str, Any]:
    profile = compute_energy_profile(db, user_id)
    rows = db.execute(
        select(Activity, Pillar)
        .join(Pillar, Pillar.id == Activity.pillar_id)
        .where(Activity.user_id == user_id, Activity.active.is_(True))
        .order_by(desc(Activity.priority), Activity.id)
    ).all()
    activities = [
        {
            "name": act.name,
            "pillar": pil.name,
            "priority": act.priority,
            "energy": str(act.energy.value if hasattr(act.energy, "value") else act.energy),
            "target_min_week": act.target_min_week,
        }
        for act, pil in rows
    ]

    summary, tips = _deterministic_coaching(profile, activities)
    ai_source = "model"

    last_log_id = (
        db.scalar(
            select(HabitLog.id)
            .where(HabitLog.user_id == user_id)
            .order_by(desc(HabitLog.logged_at), desc(HabitLog.id))
            .limit(1)
        )
        or 0
    )
    active_provider = resolve_active_provider()
    cache_key = (user_id, int(profile["total_logs"]), int(last_log_id), active_provider)
    if cache_key in _COACH_CACHE:
        summary, tips, ai_source = _COACH_CACHE[cache_key]
        return {**profile, "summary": summary, "tips": tips, "coach_source": ai_source}
    if active_provider != "offline" and profile["total_logs"] >= 1:
        try:
            provider = build_provider(active_provider)
            system = (
                "Eres un coach de hábitos y planificación en español claro y cercano. "
                "Analiza la curva de energía aprendida del usuario, sus registros y sus prioridades. "
                "Devuelve SOLO un JSON válido con formato: "
                '{"summary": "párrafo natural de 2-3 frases", "tips": ["consejo concreto 1", "consejo concreto 2", "consejo concreto 3"]}. '
                "Sin markdown ni jerga técnica."
            )
            user_prompt = (
                format_habit_context(db, user_id)
                + "\nMETAS ACTIVAS:\n"
                + "\n".join(
                    f"- {a['name']} (prioridad {a['priority']}/5, {round(a['target_min_week']/60, 1)}h/sem, energía {a['energy']})"
                    for a in activities[:10]
                )
            )
            raw = provider.complete(system, user_prompt).strip()
            if raw.startswith("```"):
                raw = raw.strip("`")
                if raw.lower().startswith("json"):
                    raw = raw[4:].strip()
            parsed = json.loads(raw)
            if isinstance(parsed, dict) and isinstance(parsed.get("summary"), str):
                summary = parsed["summary"].strip()
                if isinstance(parsed.get("tips"), list):
                    clean_tips = [str(t).strip() for t in parsed["tips"] if str(t).strip()]
                    if clean_tips:
                        tips = clean_tips[:3]
                ai_source = active_provider
                if len(_COACH_CACHE) > 256:
                    _COACH_CACHE.clear()
                _COACH_CACHE[cache_key] = (summary, tips, ai_source)
        except Exception as exc:
            logger.warning("No se pudo generar coaching IA (%s), usando resumen local: %s", active_provider, exc)

    return {
        **profile,
        "summary": summary,
        "tips": tips,
        "coach_source": ai_source,
    }
