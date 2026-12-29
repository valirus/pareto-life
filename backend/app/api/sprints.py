from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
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


@router.get("/{sprint_id}", response_model=SprintOut)
def get_sprint(
    sprint_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Sprint:
    return _owned_sprint(db, user.id, sprint_id)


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


@router.post("/{sprint_id}/deliverables/{index}/progress", response_model=DeliverableOut)
def update_progress(
    sprint_id: int,
    index: int,
    payload: ProgressIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DeliverableOut:
    sprint = _owned_sprint(db, user.id, sprint_id)
    deliverables = list(sprint.deliverables_json or [])
    if index < 0 or index >= len(deliverables):
        raise HTTPException(status_code=404, detail="Deliverable not found")
    item = dict(deliverables[index])
    item["done_min"] = payload.done_min
    deliverables[index] = item
    sprint.deliverables_json = deliverables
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
