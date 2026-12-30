from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models.pillar import Pillar
from app.models.user import User
from app.schemas.activity import PillarIn, PillarOut, PillarUpdate

router = APIRouter(prefix="/api/pillars", tags=["pillars"])


def _owned_pillar(db: Session, user_id: int, pillar_id: int) -> Pillar:
    pillar = db.scalar(select(Pillar).where(Pillar.id == pillar_id, Pillar.user_id == user_id))
    if pillar is None:
        raise HTTPException(status_code=404, detail="Pillar not found")
    return pillar


@router.get("", response_model=list[PillarOut])
def list_pillars(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[Pillar]:
    return list(
        db.scalars(
            select(Pillar).where(Pillar.user_id == user.id).order_by(Pillar.position, Pillar.id)
        )
    )


@router.post("", response_model=PillarOut, status_code=201)
def create_pillar(
    payload: PillarIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Pillar:
    pillar = Pillar(user_id=user.id, name=payload.name.strip(), color=payload.color, position=payload.position)
    db.add(pillar)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Pillar name already exists")
    db.refresh(pillar)
    return pillar


@router.put("/{pillar_id}", response_model=PillarOut)
@router.patch("/{pillar_id}", response_model=PillarOut)
def update_pillar(
    pillar_id: int,
    payload: PillarUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Pillar:
    pillar = _owned_pillar(db, user.id, pillar_id)
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        data["name"] = data["name"].strip()
    for k, v in data.items():
        setattr(pillar, k, v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Pillar name already exists")
    db.refresh(pillar)
    return pillar


@router.delete("/{pillar_id}", status_code=204)
def delete_pillar(
    pillar_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    pillar = _owned_pillar(db, user.id, pillar_id)
    db.delete(pillar)
    db.commit()
