from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models.activity import Activity
from app.models.pillar import Pillar
from app.models.user import User
from app.schemas.activity import ActivityIn, ActivityOut, ActivityUpdate

router = APIRouter(prefix="/api/activities", tags=["activities"])


def _owned_activity(db: Session, user_id: int, activity_id: int) -> Activity:
    act = db.scalar(select(Activity).where(Activity.id == activity_id, Activity.user_id == user_id))
    if act is None:
        raise HTTPException(status_code=404, detail="Activity not found")
    return act


def _owned_pillar(db: Session, user_id: int, pillar_id: int) -> Pillar:
    p = db.scalar(select(Pillar).where(Pillar.id == pillar_id, Pillar.user_id == user_id))
    if p is None:
        raise HTTPException(status_code=404, detail="Pillar not found")
    return p


def _to_out(act: Activity, pillar: Pillar | None = None) -> ActivityOut:
    out = ActivityOut.model_validate(act)
    if pillar is not None:
        out.pillar_name = pillar.name
        out.pillar_color = pillar.color
    return out


@router.get("", response_model=list[ActivityOut])
def list_activities(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> list[ActivityOut]:
    rows = db.execute(
        select(Activity, Pillar)
        .join(Pillar, Pillar.id == Activity.pillar_id)
        .where(Activity.user_id == user.id)
        .order_by(Activity.position, Activity.id)
    ).all()
    return [_to_out(act, pillar) for act, pillar in rows]


@router.post("", response_model=ActivityOut, status_code=201)
def create_activity(
    payload: ActivityIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> ActivityOut:
    if not (payload.min_min_week <= payload.target_min_week <= payload.max_min_week):
        raise HTTPException(status_code=422, detail="Bands must satisfy min <= target <= max")
    if payload.chunk_min > payload.chunk_max:
        raise HTTPException(status_code=422, detail="chunk_min must be <= chunk_max")
    pillar = _owned_pillar(db, user.id, payload.pillar_id)
    act = Activity(
        user_id=user.id,
        pillar_id=pillar.id,
        name=payload.name,
        min_min_week=payload.min_min_week,
        target_min_week=payload.target_min_week,
        max_min_week=payload.max_min_week,
        priority=payload.priority,
        kind=payload.kind,
        energy=payload.energy,
        chunk_min=payload.chunk_min,
        chunk_max=payload.chunk_max,
        fixed_slots=payload.fixed_slots,
        position=payload.position,
        active=payload.active,
    )
    db.add(act)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Activity name already exists")
    db.refresh(act)
    return _to_out(act, pillar)


@router.put("/{activity_id}", response_model=ActivityOut)
@router.patch("/{activity_id}", response_model=ActivityOut)
def update_activity(
    activity_id: int,
    payload: ActivityUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ActivityOut:
    act = _owned_activity(db, user.id, activity_id)
    data = payload.model_dump(exclude_unset=True)
    if "pillar_id" in data and data["pillar_id"] is not None:
        pillar = _owned_pillar(db, user.id, data["pillar_id"])
    else:
        pillar = db.get(Pillar, act.pillar_id)
    merged = {
        "min_min_week": data.get("min_min_week", act.min_min_week),
        "target_min_week": data.get("target_min_week", act.target_min_week),
        "max_min_week": data.get("max_min_week", act.max_min_week),
        "chunk_min": data.get("chunk_min", act.chunk_min),
        "chunk_max": data.get("chunk_max", act.chunk_max),
    }
    if not (merged["min_min_week"] <= merged["target_min_week"] <= merged["max_min_week"]):
        raise HTTPException(status_code=422, detail="Bands must satisfy min <= target <= max")
    if merged["chunk_min"] > merged["chunk_max"]:
        raise HTTPException(status_code=422, detail="chunk_min must be <= chunk_max")
    for k, v in data.items():
        setattr(act, k, v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Activity name already exists")
    db.refresh(act)
    return _to_out(act, pillar)


@router.delete("/{activity_id}", status_code=204)
def delete_activity(
    activity_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    act = _owned_activity(db, user.id, activity_id)
    db.delete(act)
    db.commit()
