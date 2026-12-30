from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.api.deps import get_current_user
from app.db import get_db
from app.models.chat import ChatMessage
from app.models.sprint import Sprint
from app.models.user import User
from app.schemas.sprint import (
    ChooseIn,
    CrisisIn,
    DeliverableOut,
    ProgressIn,
    ReoptimizeOut,
    SprintIn,
    SprintOut,
)
from app.services.reoptimize_service import CrisisError, reoptimize_sprint
from app.services.shift_service import move_block
from app.services.sprint_service import ChoiceError, choose_sprint, generate_for_choice

router = APIRouter(prefix="/api/sprints", tags=["sprints"])


def _owned_sprint(db: Session, user_id: int, sprint_id: int) -> Sprint:
    sprint = db.scalar(select(Sprint).where(Sprint.id == sprint_id, Sprint.user_id == user_id))
    if sprint is None:
        raise HTTPException(status_code=404, detail="Sprint not found")
    return sprint


@router.post("", response_model=SprintOut, status_code=201)
def create_sprint(
    payload: SprintIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Sprint:
    sprint = Sprint(
        user_id=user.id,
        start_date=payload.start_date,
        timezone=payload.timezone,
        status="active",
    )
    if payload.pareto_solution is not None:
        try:
            choice, blocks, deliverables = generate_for_choice(
                db,
                user.id,
                payload.start_date,
                payload.timezone,
                payload.pareto_solution,
            )
        except ChoiceError as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        sprint.pareto_choice_json = choice
        sprint.blocks_json = blocks
        sprint.deliverables_json = deliverables
    db.add(sprint)
    db.commit()
    db.refresh(sprint)
    return sprint


@router.get("", response_model=list[SprintOut])
def list_sprints(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[Sprint]:
    return list(
        db.scalars(
            select(Sprint)
            .where(Sprint.user_id == user.id)
            .order_by(Sprint.created_at.desc(), Sprint.id.desc())
        )
    )


@router.delete("", status_code=204)
def delete_all_sprints(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Response:
    db.execute(
        update(ChatMessage).where(ChatMessage.user_id == user.id).values(sprint_id=None)
    )
    db.execute(
        update(Sprint).where(Sprint.user_id == user.id).values(parent_sprint_id=None)
    )
    for sp in db.scalars(select(Sprint).where(Sprint.user_id == user.id)):
        db.delete(sp)
    db.commit()
    return Response(status_code=204)


@router.get("/{sprint_id}", response_model=SprintOut)
def get_sprint(
    sprint_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Sprint:
    return _owned_sprint(db, user.id, sprint_id)


@router.delete("/{sprint_id}", status_code=204)
def delete_sprint(
    sprint_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Response:
    sprint = _owned_sprint(db, user.id, sprint_id)
    db.execute(
        update(ChatMessage)
        .where(ChatMessage.user_id == user.id, ChatMessage.sprint_id == sprint.id)
        .values(sprint_id=None)
    )
    db.execute(
        update(Sprint)
        .where(Sprint.user_id == user.id, Sprint.parent_sprint_id == sprint.id)
        .values(parent_sprint_id=None)
    )
    db.delete(sprint)
    db.commit()
    return Response(status_code=204)


@router.post("/{sprint_id}/choose", response_model=SprintOut)
def choose(
    sprint_id: int,
    payload: ChooseIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Sprint:
    sprint = _owned_sprint(db, user.id, sprint_id)
    try:
        return choose_sprint(db, sprint, payload.pareto_solution)
    except ChoiceError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc))


@router.post("/{sprint_id}/blocks/{block_index}/toggle-done", response_model=SprintOut)
def toggle_block_done(
    sprint_id: int,
    block_index: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Sprint:
    sprint = _owned_sprint(db, user.id, sprint_id)
    blocks = [dict(b) for b in (sprint.blocks_json or [])]
    if block_index < 0 or block_index >= len(blocks):
        raise HTTPException(status_code=404, detail="Block not found")

    blk = blocks[block_index]
    new_done = not bool(blk.get("done", False))
    blk["done"] = new_done
    blocks[block_index] = blk
    sprint.blocks_json = blocks
    flag_modified(sprint, "blocks_json")

    dur_min = max(0, int(blk.get("end_min", 0)) - int(blk.get("start_min", 0)))
    block_week = 1 if int(blk.get("day", 0)) < 7 else 2
    act_id = blk.get("activity_id")
    act_name = str(blk.get("name", "")).strip().lower()

    deliverables = [dict(d) for d in (sprint.deliverables_json or [])]
    updated_deliv = False
    for idx, d in enumerate(deliverables):
        same_week = d.get("week") is None or int(d.get("week")) == block_week
        same_act = (
            (act_id is not None and d.get("activity_id") == act_id)
            or str(d.get("activity", "")).strip().lower() == act_name
        )
        if same_week and same_act:
            cur_done = int(d.get("done_min", 0))
            d["done_min"] = max(0, cur_done + dur_min) if new_done else max(0, cur_done - dur_min)
            deliverables[idx] = d
            updated_deliv = True
            break

    if updated_deliv:
        sprint.deliverables_json = deliverables
        flag_modified(sprint, "deliverables_json")

    db.commit()
    db.refresh(sprint)
    return sprint


@router.post("/{sprint_id}/deliverables/{index}/progress", response_model=DeliverableOut)
def update_progress(
    sprint_id: int,
    index: int,
    payload: ProgressIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DeliverableOut:
    sprint = _owned_sprint(db, user.id, sprint_id)
    deliverables = [dict(d) for d in (sprint.deliverables_json or [])]
    if index < 0 or index >= len(deliverables):
        raise HTTPException(status_code=404, detail="Deliverable not found")
    item = dict(deliverables[index])
    item["done_min"] = payload.done_min
    deliverables[index] = item
    sprint.deliverables_json = deliverables
    flag_modified(sprint, "deliverables_json")
    db.commit()
    db.refresh(sprint)
    return DeliverableOut(**item)


@router.post("/{sprint_id}/reoptimize", response_model=ReoptimizeOut)
def reoptimize(
    sprint_id: int,
    payload: CrisisIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ReoptimizeOut:
    sprint = _owned_sprint(db, user.id, sprint_id)
    try:
        out = reoptimize_sprint(db, sprint, payload)
    except CrisisError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc))
    return ReoptimizeOut.model_validate(out)


class BlockMove(BaseModel):
    day: int = Field(ge=0, le=13)
    start_min: int = Field(ge=0, le=1439)
    duration_min: int = Field(ge=15, le=720)


def _block_sprint(db: Session, user_id: int, sprint_id: int, index: int) -> Sprint:
    sprint = _owned_sprint(db, user_id, sprint_id)
    if not 0 <= index < len(sprint.blocks_json or []):
        raise HTTPException(status_code=404, detail="Bloque no encontrado")
    return sprint


@router.put("/{sprint_id}/blocks/{index}", response_model=SprintOut)
def edit_block(
    sprint_id: int,
    index: int,
    payload: BlockMove,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Sprint:
    sprint = _block_sprint(db, user.id, sprint_id, index)
    start = payload.day * 1440 + payload.start_min
    try:
        sprint.blocks_json, _ = move_block(sprint.blocks_json, index, start, start + payload.duration_min)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    db.commit()
    db.refresh(sprint)
    return sprint


@router.delete("/{sprint_id}/blocks/{index}", response_model=SprintOut)
def remove_block(
    sprint_id: int,
    index: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Sprint:
    sprint = _block_sprint(db, user.id, sprint_id, index)
    sprint.blocks_json = [b for i, b in enumerate(sprint.blocks_json) if i != index]
    db.commit()
    db.refresh(sprint)
    return sprint
