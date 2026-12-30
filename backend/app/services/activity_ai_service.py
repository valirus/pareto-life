from __future__ import annotations

import json
import logging
import re
import unicodedata
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.providers import build_provider
from app.ai.router import resolve_active_provider
from app.models.activity import Activity
from app.models.overhead import OverheadBuffer
from app.models.pillar import Pillar

logger = logging.getLogger(__name__)

CANONICAL_PILLARS: dict[str, str] = {
    "Estudio / Trabajo": "#34506B",
    "Salud": "#3C6B4A",
    "Descanso": "#5C5A6E",
    "Ocio / Personal": "#8A6116",
    "Social": "#9C5A33",
}


def _norm(text: str) -> str:
    s = unicodedata.normalize("NFD", text.lower().strip())
    return "".join(ch for ch in s if unicodedata.category(ch) != "Mn")


@dataclass(frozen=True)
class ActivityClassification:
    pillar_name: str
    pillar_color: str
    energy: str
    kind: str
    transition_min_per_session: int
    transition_reason: str
    source: str = "heuristic"


def _heuristic_classify(
    name: str,
    kind_hint: str | None = None,
    energy_hint: str | None = None,
) -> ActivityClassification:
    n = _norm(name)

    def _has(*words: str) -> bool:
        return any(re.search(rf"\b{re.escape(w)}", n) for w in words)

    # 1) Descanso / sueño
    if _has("dormir", "sueno", "siesta", "descans", "medit", "relaj"):
        return ActivityClassification(
            pillar_name="Descanso",
            pillar_color=CANONICAL_PILLARS["Descanso"],
            energy="rest",
            kind="anchor_daily" if _has("dormir", "sueno") or kind_hint == "anchor_daily" else "flexible_bucket",
            transition_min_per_session=15 if _has("dormir", "sueno") else 5,
            transition_reason="Rutina de preparación y despertar (~15 min/día)" if _has("dormir", "sueno") else "Pausa breve (~5 min/sesión)",
        )

    # 2) Comer / nutrición
    if _has("comer", "comida", "desayun", "almuerz", "cena", "nutric"):
        return ActivityClassification(
            pillar_name="Salud",
            pillar_color=CANONICAL_PILLARS["Salud"],
            energy="rest",
            kind="anchor_daily",
            transition_min_per_session=15,
            transition_reason="Preparar y recoger comidas (~15 min/día)",
        )

    # 3) Salud / ejercicio / deporte
    if _has(
        "ejerc", "gym", "gimnas", "entren", "correr", "trotar", "deport",
        "futbol", "basket", "baloncest", "natac", "nadar", "yoga", "pilates",
        "bicic", "ciclism", "caminar", "pes", "cardio", "salud", "terapia", "fisio",
    ):
        is_venue = _has("gym", "gimnas", "futbol", "basket", "baloncest", "natac", "nadar", "deport", "terapia")
        tr = 25 if is_venue else 15
        reason = (
            "Traslado, cambiarse y ducha (~25 min/sesión)"
            if is_venue
            else "Cambiarse, calentamiento y ducha (~15 min/sesión)"
        )
        return ActivityClassification(
            pillar_name="Salud",
            pillar_color=CANONICAL_PILLARS["Salud"],
            energy="medium",
            kind=kind_hint if kind_hint in ("anchor_daily", "fixed_preferred") else "flexible_deliverable",
            transition_min_per_session=tr,
            transition_reason=reason,
        )

    # 4) Trabajo / clases / estudio / enfoque
    if _has(
        "trabaj", "oficina", "chamba", "empleo", "practica", "reunion",
        "clase", "universid", "coleg", "academ", "facult",
        "estudi", "tesis", "investig", "codig", "program", "proyect",
        "matem", "fisic", "quimic", "ingles", "idiom", "curso", "tarea",
        "examen", "lectura", "leer", "escrib", "diseno", "laborat",
    ):
        is_commute = _has("trabaj", "oficina", "chamba", "empleo", "clase", "universid", "coleg", "academ", "facult", "practica", "laborat")
        tr = 30 if is_commute else 10
        reason = (
            "Traslado y preparación (~30 min/sesión)"
            if is_commute
            else "Preparación y pausas entre bloques (~10 min/sesión)"
        )
        inferred_kind = (
            kind_hint
            if kind_hint in ("anchor_daily", "fixed_preferred")
            else ("fixed_preferred" if is_commute else "flexible_deliverable")
        )
        return ActivityClassification(
            pillar_name="Estudio / Trabajo",
            pillar_color=CANONICAL_PILLARS["Estudio / Trabajo"],
            energy="high",
            kind=inferred_kind,
            transition_min_per_session=tr,
            transition_reason=reason,
        )

    # 5) Social / comunidad / salidas
    if _has("social", "amig", "famil", "pareja", "novi", "salir", "salida", "igles", "congreg", "predic", "volunt", "reun"):
        return ActivityClassification(
            pillar_name="Social",
            pillar_color=CANONICAL_PILLARS["Social"],
            energy="low",
            kind=kind_hint if kind_hint in ("anchor_daily", "fixed_preferred") else "flexible_bucket",
            transition_min_per_session=25,
            transition_reason="Alistarse y traslado (~25 min/sesión)",
        )

    # 6) Ocio / hobbies / personal
    if _has("ocio", "hobby", "hobbie", "guitarr", "music", "piano", "dibuj", "pint", "juego", "jugar", "videojueg", "pelicul", "serie", "netflix", "anime", "pase", "viaj", "cocin", "arte"):
        return ActivityClassification(
            pillar_name="Ocio / Personal",
            pillar_color=CANONICAL_PILLARS["Ocio / Personal"],
            energy="low",
            kind=kind_hint if kind_hint == "anchor_daily" else "flexible_bucket",
            transition_min_per_session=5,
            transition_reason="Holgura breve (~5 min/sesión)",
        )

    # Fallback neutro
    return ActivityClassification(
        pillar_name="Ocio / Personal" if energy_hint == "low" else "Estudio / Trabajo",
        pillar_color=CANONICAL_PILLARS["Ocio / Personal" if energy_hint == "low" else "Estudio / Trabajo"],
        energy=energy_hint if energy_hint in ("high", "medium", "low", "rest") else "medium",
        kind=kind_hint or "flexible_deliverable",
        transition_min_per_session=10,
        transition_reason="Transición y holgura base (~10 min/sesión)",
    )


def classify_activity(
    name: str,
    kind_hint: str | None = None,
    energy_hint: str | None = None,
    use_llm: bool = True,
) -> ActivityClassification:
    base = _heuristic_classify(name, kind_hint=kind_hint, energy_hint=energy_hint)
    if not use_llm:
        return base
    provider_name = resolve_active_provider()
    if provider_name == "offline":
        return base

    system = (
        "Clasifica una actividad semanal para un planificador de tiempo. "
        "Responde SOLO un JSON con estas claves exactas: "
        '{"pillar_name": "Estudio / Trabajo|Salud|Descanso|Ocio / Personal|Social", '
        '"energy": "high|medium|low|rest", '
        '"transition_min_per_session": entero 0..60 (minutos de traslado, cambiarse de ropa o preparación por sesión), '
        '"transition_reason": "frase corta en español <= 80 chars"}.'
    )
    user = f"Actividad: {name} | tipo sugerido: {kind_hint or 'flexible'}"
    try:
        provider = build_provider(provider_name)
        raw = provider.complete(system, user).strip()
        m = re.search(r"\{[\s\S]*\}", raw)
        if not m:
            return base
        data = json.loads(m.group(0))
        pname = str(data.get("pillar_name", "")).strip()
        energy = str(data.get("energy", "")).strip()
        tr = int(data.get("transition_min_per_session", base.transition_min_per_session))
        reason = str(data.get("transition_reason") or base.transition_reason).strip()[:120]
        if pname not in CANONICAL_PILLARS:
            pname = base.pillar_name
        if energy not in ("high", "medium", "low", "rest"):
            energy = base.energy
        tr = max(0, min(60, tr))
        return ActivityClassification(
            pillar_name=pname,
            pillar_color=CANONICAL_PILLARS[pname],
            energy=energy,
            kind=base.kind,
            transition_min_per_session=tr,
            transition_reason=reason,
            source=provider_name,
        )
    except Exception as exc:
        logger.debug("AI classify fallback (%s): %s", provider_name, exc)
        return base


def ensure_pillar(db: Session, user_id: int, name: str, color: str | None = None) -> Pillar:
    clean = name.strip()
    existing = db.scalar(
        select(Pillar).where(Pillar.user_id == user_id, Pillar.name.ilike(clean))
    )
    if existing is not None:
        return existing
    count = len(list(db.scalars(select(Pillar.id).where(Pillar.user_id == user_id))))
    pillar = Pillar(
        user_id=user_id,
        name=clean,
        color=color or CANONICAL_PILLARS.get(clean, "#5A574B"),
        position=count,
    )
    db.add(pillar)
    db.flush()
    return pillar


def smart_bounds_for_activity(
    name: str,
    kind: str,
    target_min_week: int,
) -> dict[str, int]:
    n = _norm(name)
    target = max(15, min(10080, int(target_min_week)))
    if kind == "anchor_daily" or n.startswith("dormir") or n.startswith("comer"):
        daily = max(15, round(target / 7))
        # No inflar rutinas diarias como Dormir/Comer cuando sobran horas en la semana
        min_w = max(15, round(target * 0.90))
        max_w = target
        if n.startswith("dormir"):
            cmin = max(180, min(daily, round(daily * 0.85)))
            cmax = min(720, max(cmin, round(daily * 1.15)))
        elif n.startswith("comer"):
            meal = max(15, round(daily / 3))
            cmin = max(15, round(meal * 0.7))
            cmax = min(120, max(cmin, round(meal * 1.4)))
        else:
            cmin = max(15, min(60, round(daily * 0.75)))
            cmax = min(600, max(cmin, round(daily * 1.25)))
        return {
            "min_min_week": min(min_w, target),
            "target_min_week": target,
            "max_min_week": max(max_w, target),
            "chunk_min": cmin,
            "chunk_max": max(cmin, cmax),
        }

    # Actividades semanales: techo razonable (+15%) para que Pareto pueda variar sin inflar absurdos
    min_w = max(30, round(target * 0.60))
    max_w = min(10080, max(target, round(target * 1.15)))
    cmin = min(30, target)
    cmax = max(cmin, min(180, max(60, target)))
    return {
        "min_min_week": min(min_w, target),
        "target_min_week": target,
        "max_min_week": max(max_w, target),
        "chunk_min": cmin,
        "chunk_max": cmax,
    }


def _estimate_sessions_per_week(kind: str, target_min_week: int, chunk_max: int) -> int:
    if kind == "anchor_daily":
        return 7
    avg_block = max(45, min(150, chunk_max or 90))
    return max(1, min(7, round(target_min_week / avg_block)))


def estimate_transition_overhead(
    activities: list[Activity],
    classifications: dict[int, ActivityClassification] | None = None,
) -> tuple[int, list[dict[str, Any]]]:
    breakdown: list[dict[str, Any]] = []
    total = 0
    for act in activities:
        if not act.active or act.target_min_week <= 0:
            continue
        cls = (classifications or {}).get(act.id) or _heuristic_classify(
            act.name, kind_hint=str(act.kind), energy_hint=str(act.energy)
        )
        sessions = _estimate_sessions_per_week(str(act.kind), act.target_min_week, act.chunk_max)
        weekly_min = int(cls.transition_min_per_session * sessions)
        total += weekly_min
        if weekly_min > 0:
            breakdown.append(
                {
                    "activity": act.name,
                    "pillar": cls.pillar_name,
                    "sessions_per_week": sessions,
                    "min_per_session": cls.transition_min_per_session,
                    "weekly_min": weekly_min,
                    "reason": cls.transition_reason,
                }
            )
    # Redondear a múltiplos de 15 min y limitar a máx 25 h/sem
    rounded = min(1500, int(round(total / 15.0) * 15))
    return rounded, breakdown


def auto_organize_user_activities(
    db: Session,
    user_id: int,
    *,
    update_overhead: bool = True,
    use_llm: bool = True,
) -> dict[str, Any]:
    acts = list(
        db.scalars(
            select(Activity)
            .where(Activity.user_id == user_id, Activity.active.is_(True))
            .order_by(Activity.position, Activity.id)
        )
    )
    classifications: dict[int, ActivityClassification] = {}
    for act in acts:
        cls = classify_activity(
            act.name,
            kind_hint=str(act.kind),
            energy_hint=str(act.energy),
            use_llm=use_llm,
        )
        classifications[act.id] = cls
        pillar = ensure_pillar(db, user_id, cls.pillar_name, cls.pillar_color)
        act.pillar_id = pillar.id
        act.energy = cls.energy
        act.kind = cls.kind
        bounds = smart_bounds_for_activity(act.name, cls.kind, act.target_min_week)
        act.min_min_week = bounds["min_min_week"]
        act.max_min_week = bounds["max_min_week"]
        act.chunk_min = bounds["chunk_min"]
        act.chunk_max = bounds["chunk_max"]

    estimated_overhead, breakdown = estimate_transition_overhead(acts, classifications)
    ov = db.get(OverheadBuffer, user_id)
    if ov is None:
        ov = OverheadBuffer(
            user_id=user_id,
            buffer_pct=10,
            fixed_overhead_min_week=estimated_overhead if update_overhead else 0,
        )
        db.add(ov)
    elif update_overhead:
        ov.fixed_overhead_min_week = estimated_overhead

    db.commit()
    return {
        "updated_count": len(acts),
        "buffer_pct": ov.buffer_pct,
        "fixed_overhead_min_week": ov.fixed_overhead_min_week,
        "breakdown": breakdown,
    }
