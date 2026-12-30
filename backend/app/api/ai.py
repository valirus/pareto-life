from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.router import resolve_active_provider, run_chat
from app.ai.schema import ConstraintPatch
from app.services.shift_service import describe_shift, names_activity, parse_shift
from app.api.deps import get_current_user
from app.db import get_db
from app.models.chat import ChatMessage
from app.models.overhead import OverheadBuffer
from app.models.sprint import Sprint
from app.models.user import User
from app.schemas.ai import (
    ApplyIn,
    ApplyOut,
    ChatIn,
    ChatOut,
    ProviderOut,
    SimulateIn,
    SimulateOut,
)
from app.services.habit_service import format_habit_context
from app.services.ai_patch_service import (
    DEFAULT_TZ,
    PatchApplyError,
    PatchConflictError,
    activity_dicts_for_user,
    apply_patch,
    filter_patch_for_activities,
    simulate_patch,
)

router = APIRouter(prefix="/api/ai", tags=["ai"])

MAX_REQUEST_BYTES = 8 * 1024


async def enforce_payload_limit(request: Request) -> None:
    body = await request.body()
    if len(body) > MAX_REQUEST_BYTES:
        raise HTTPException(status_code=422, detail="El payload excede 8 KB")


@router.get("/providers", response_model=ProviderOut)
def get_providers(_: User = Depends(get_current_user)) -> ProviderOut:
    return ProviderOut(active=resolve_active_provider())


@router.post(
    "/chat",
    response_model=ChatOut,
    dependencies=[Depends(enforce_payload_limit)],
)
def chat(
    payload: ChatIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ChatOut:
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=422, detail="El mensaje no puede estar vacío")

    sprint: Sprint | None = None
    if payload.sprint_id is not None:
        sprint = db.scalar(
            select(Sprint).where(
                Sprint.id == payload.sprint_id, Sprint.user_id == user.id
            )
        )
        if sprint is None:
            raise HTTPException(status_code=404, detail="Sprint not found")
    else:
        sprint = db.scalar(
            select(Sprint)
            .where(Sprint.user_id == user.id, Sprint.blocks_json.is_not(None))
            .order_by(Sprint.created_at.desc(), Sprint.id.desc())
            .limit(1)
        )

    activities = activity_dicts_for_user(db, user.id)
    tz_name = sprint.timezone if sprint is not None and sprint.timezone else DEFAULT_TZ
    delta = parse_shift(message)
    blocks = sprint.blocks_json if sprint is not None else None
    if delta is not None:
        patch, provider = None, "offline"
        if not blocks:
            reply = "Primero crea tu horario en Planificar y luego lo muevo."
        elif names_activity(message, [a["name"] for a in activities]):
            reply = "Por ahora aquí muevo todo junto. Para mover una sola, ve a Calendario y tócala."
        else:
            reply = describe_shift(blocks, delta)
            patch = ConstraintPatch(
                intent="Mover todo el horario",
                ops=[{"op": "shift_schedule", "value": {"minutes": delta}, "reason": "Lo pediste tú"}],
            )
    else:
        history = list(db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id)
                                  .order_by(ChatMessage.id.desc()).limit(6)))[::-1]
        done = {}
        for b in blocks or []:
            total = done.setdefault(b["name"], [0, 0])
            total[0] += bool(b.get("done"))
            total[1] += 1
        context = "\nAVANCE (bloques hechos/planeados en 14 días): " + ", ".join(
            f"{n} {d}/{t}" for n, (d, t) in done.items())
        context += "\nCONVERSACIÓN PREVIA:\n" + "\n".join(
            f"{m.role}: {m.content[:300]}" for m in history)
        reply, patch, provider = run_chat(
            message,
            activities,
            sprint.start_date if sprint is not None else None,
            timezone_name=tz_name,
            habit_context=format_habit_context(db, user.id) + context,
            sprint_blocks=sprint.blocks_json if sprint is not None else None,
            overhead_context=(
                lambda ov: {"buffer_pct": ov.buffer_pct, "fixed_overhead_min_week": ov.fixed_overhead_min_week}
                if ov else {"buffer_pct": 10, "fixed_overhead_min_week": 0}
            )(db.get(OverheadBuffer, user.id)),
        )

    if patch is not None:
        filtered, notes = filter_patch_for_activities(patch, activities)
        if filtered is None:
            detail = "; ".join(notes) if notes else "no hay operaciones válidas"
            reply = f"{reply} No apliqué cambios: {detail}"
            patch = None
        else:
            patch = filtered

    user_msg = ChatMessage(
        user_id=user.id,
        sprint_id=sprint.id if sprint is not None else None,
        role="user",
        content=message,
        provider=provider,
    )
    assistant_msg = ChatMessage(
        user_id=user.id,
        sprint_id=sprint.id if sprint is not None else None,
        role="assistant",
        content=reply,
        patch_json=patch.model_dump(mode="json") if patch is not None else None,
        patch_status="proposed" if patch is not None else None,
        provider=provider,
    )
    db.add(user_msg)
    db.add(assistant_msg)
    db.commit()
    db.refresh(assistant_msg)

    return ChatOut(
        reply=reply,
        patch=patch,
        patch_id=assistant_msg.id if patch is not None else None,
        provider=provider,
    )


@router.post(
    "/patches/{patch_id}/simulate",
    response_model=SimulateOut,
    dependencies=[Depends(enforce_payload_limit)],
)
def simulate(
    patch_id: int,
    payload: SimulateIn | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SimulateOut:
    try:
        out = simulate_patch(db, user.id, patch_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="Patch not found")
    except PatchConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except PatchApplyError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return SimulateOut(**out)


@router.post(
    "/patches/{patch_id}/apply",
    response_model=ApplyOut,
    dependencies=[Depends(enforce_payload_limit)],
)
def apply(
    patch_id: int,
    payload: ApplyIn | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ApplyOut:
    confirm = bool(payload.confirm) if payload is not None else False
    try:
        sprint_id = apply_patch(db, user.id, patch_id, confirm)
    except LookupError:
        raise HTTPException(status_code=404, detail="Patch not found")
    except PatchConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except PatchApplyError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return ApplyOut(sprint_id=sprint_id)
