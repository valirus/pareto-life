from __future__ import annotations

import json
import re
import unicodedata
from datetime import date, datetime, time, timedelta
from typing import Any

from app.ai.providers.base import Provider
from app.ai.schema import ConstraintPatch, PatchOp, PatchOpType


def _norm(text: str) -> str:
    text = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in text if unicodedata.category(ch) != "Mn")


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


def _parse_event_window(message: str, base_date: date) -> tuple[str, str]:
    """Deterministic one/two-hour event window on the next day (or parsed time)."""
    day = base_date + timedelta(days=1)
    norm = _norm(message)
    start_hour, end_hour = 9, 11
    m = re.search(r"de\s+(\d{1,2})(?::(\d{2}))?\s+a\s+(\d{1,2})(?::(\d{2}))?", norm)
    if m:
        start_hour = min(23, int(m.group(1)))
        start_min = int(m.group(2) or 0)
        end_hour = min(23, int(m.group(3)))
        end_min = int(m.group(4) or 0)
        if (end_hour, end_min) <= (start_hour, start_min):
            end_hour, end_min = min(23, start_hour + 1), start_min
    else:
        m2 = re.search(r"a\s+las\s+(\d{1,2})(?::(\d{2}))?", norm)
        if m2:
            start_hour = min(23, int(m2.group(1)))
            start_min = int(m2.group(2) or 0)
            end_hour, end_min = min(23, start_hour + 1), start_min
        else:
            start_min = 0
            end_min = 0
    start = datetime.combine(day, time(start_hour, start_min))
    end = datetime.combine(day, time(end_hour, end_min))
    if end <= start:
        end = start + timedelta(hours=1)
    return start.isoformat(), end.isoformat()


def build_offline_reply(
    message: str,
    activities: list[dict[str, Any]],
    base_date: date | None = None,
) -> tuple[str, ConstraintPatch | None]:
    text = message.strip()
    names = [str(a["name"]) for a in activities]
    by_name = {str(a["name"]): a for a in activities}
    norm = _norm(text)

    def make_patch(intent: str, ops: list[PatchOp]) -> tuple[str, ConstraintPatch]:
        patch = ConstraintPatch(
            intent=intent,
            ops=ops,
            notes="Propuesta generada por reglas offline deterministas.",
        )
        reply = f"Propongo: {intent}. Revisa la vista previa y confirma antes de aplicar."
        return reply, patch

    # 1) Urgent event: "olvidé ...", "tengo ... urgente", "evento urgente ..."
    if any(k in norm for k in ("olvide", "olvidé", "evento urgente", "imprevisto", "surgio", "surgió")):
        title = _extract_after(
            message,
            ["olvide que tengo", "olvide", "olvidé que tengo", "olvidé", "evento urgente", "imprevisto", "surgio", "surgió"],
        ) or "Evento urgente"
        title = title[:200]
        start, end = _parse_event_window(text, base_date or date.today())
        op = PatchOp(
            op=PatchOpType.add_urgent_event,
            value={"title": title, "start": start, "end": end},
            reason="El usuario indicó un evento imprevisto.",
        )
        return make_patch(f"Agregar evento urgente «{title}»", [op])

    # 2) More rest: "necesito más descanso" / "más sueño"
    if any(k in norm for k in ("mas descanso", "más descanso", "necesito descanso", "mas sueño", "más sueño")):
        rest = None
        for candidate in names:
            cn = _norm(candidate)
            if any(k in cn for k in ("dormir", "descanso", "sueno", "sueño")):
                rest = candidate
                break
        if rest:
            act = by_name[rest]
            old_target = int(act["target_min_week"])
            old_max = int(act["max_min_week"])
            # Cap the widened target at the activity's own weekly max so the
            # proposal stays schedulable by the anchor block generator.
            target = min(old_max, min(10080, old_target + max(30, old_target // 10)))
            maxv = max(old_max, target)
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=rest,
                value={"target_min_week": target, "max_min_week": maxv},
                reason="El usuario pidió más descanso.",
            )
            return make_patch(f"Aumentar la banda de descanso de {rest}", [op])
        op = PatchOp(
            op=PatchOpType.set_buffer,
            value={"buffer_pct": 15},
            reason="El usuario pidió más descanso; se amplía el colchón semanal.",
        )
        return make_patch("Ampliar el colchón de descanso al 15%", [op])

    # 3) Disable / remove an activity: "quitar X", "sin X", "elimina X"
    removed_tail = _extract_after(message, ["quita ", "quitar ", "elimina ", "eliminar ", "sin "])
    if removed_tail is not None:
        act_name = _find_activity(removed_tail, names)
        if act_name:
            op = PatchOp(
                op=PatchOpType.disable_activity,
                activity=act_name,
                value={},
                reason=f"El usuario pidió quitar {act_name}.",
            )
            return make_patch(f"Desactivar {act_name}", [op])

    # 4) Reduce / can't handle an activity: "menos X", "no puedo con X", "reducir X"
    reduce_tail = _extract_after(
        message,
        ["menos ", "no puedo con ", "no puedo ", "reducir ", "reduce ", "bajar ", "baja "],
    )
    if reduce_tail is not None:
        act_name = _find_activity(reduce_tail, names)
        if act_name:
            act = by_name[act_name]
            old_target = int(act["target_min_week"])
            old_min = int(act["min_min_week"])
            old_max = int(act["max_min_week"])
            new_target = max(old_min, old_target - max(30, old_target // 5))
            if new_target >= old_target:
                new_target = max(old_min, old_target - 1)
            new_max = max(new_target, old_max - max(30, old_max // 5))
            value = {}
            if new_target != old_target:
                value["target_min_week"] = new_target
            if new_max != old_max:
                value["max_min_week"] = new_max
            if not value:
                reply = f"No hay margen para reducir {act_name} sin bajar de su mínimo."
                return reply, None
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=act_name,
                value=value,
                reason=f"El usuario pidió dedicar menos tiempo a {act_name}.",
            )
            return make_patch(f"Reducir la banda de {act_name}", [op])

    # 5) More of an activity / prioritize: "más X", "prioriza X"
    more_tail = _extract_after(message, ["mas ", "más ", "prioriza ", "priorizar ", "aumenta ", "aumentar "])
    if more_tail is not None:
        act_name = _find_activity(more_tail, names)
        if act_name:
            act = by_name[act_name]
            old_target = int(act["target_min_week"])
            old_max = int(act["max_min_week"])
            new_target = min(old_max, min(10080, old_target + max(30, old_target // 5)))
            new_max = max(old_max, new_target)
            op = PatchOp(
                op=PatchOpType.set_band,
                activity=act_name,
                value={"target_min_week": new_target, "max_min_week": new_max},
                reason=f"El usuario pidió más tiempo para {act_name}.",
            )
            return make_patch(f"Aumentar la banda de {act_name}", [op])

    reply = (
        "No detecté un cambio de restricciones en tu mensaje. Puedes decir, por ejemplo: "
        "«menos Ocio», «no puedo con Hobby Guitarra», «necesito más descanso» o "
        "«olvidé un trámite mañana de 10 a 12»."
    )
    return reply, None


class OfflineProvider(Provider):
    name = "offline"

    def complete(self, system: str, user: str) -> str:
        # Parse the deterministic prompt format built by app.ai.router.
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
