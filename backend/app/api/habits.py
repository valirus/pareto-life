from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models.activity import Activity
from app.models.habit_log import HabitLog
from app.models.user import User
from app.services.habit_service import build_habit_insights

router = APIRouter(prefix="/api/habits", tags=["habits"])


class HabitLogCreate(BaseModel):
    slot: Literal["morning", "midday", "afternoon", "evening"]
    energy_level: int = Field(ge=1, le=5)
    focus_level: int = Field(ge=1, le=5)
    completed: bool = True
    activity_id: int | None = None
    activity_name: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=500)


class HabitLogOut(BaseModel):
    id: int
    activity_id: int | None
    activity_name: str | None
    slot: str
    energy_level: int
    focus_level: int
    completed: bool
    note: str | None
    logged_at: datetime

    @field_validator("logged_at")
    @classmethod
    def _as_utc(cls, v: datetime) -> datetime:
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)


@router.get("/logs", response_model=list[HabitLogOut])
def list_habit_logs(
    limit: int = Query(default=20, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[HabitLogOut]:
    rows = db.scalars(
        select(HabitLog)
        .where(HabitLog.user_id == user.id)
        .order_by(desc(HabitLog.logged_at), desc(HabitLog.id))
        .limit(limit)
    ).all()
    return [
        HabitLogOut(
            id=r.id,
            activity_id=r.activity_id,
            activity_name=r.activity_name,
            slot=r.slot,
            energy_level=r.energy_level,
            focus_level=r.focus_level,
            completed=r.completed,
            note=r.note,
            logged_at=r.logged_at,
        )
        for r in rows
    ]


@router.post("/logs", response_model=HabitLogOut, status_code=201)
def create_habit_log(
    payload: HabitLogCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HabitLogOut:
    act_name = payload.activity_name.strip() if payload.activity_name else None
    act_id = payload.activity_id
    if act_id is not None:
        act = db.scalar(
            select(Activity).where(Activity.id == act_id, Activity.user_id == user.id)
        )
        if act is None:
            act_id = None
        else:
            act_name = act.name

    log = HabitLog(
        user_id=user.id,
        activity_id=act_id,
        activity_name=act_name,
        slot=payload.slot,
        energy_level=payload.energy_level,
        focus_level=payload.focus_level,
        completed=payload.completed,
        note=payload.note.strip() if payload.note and payload.note.strip() else None,
        logged_at=datetime.now(timezone.utc),
    )
    db.add(log)
    db.commit()
    db.refresh(log)
    return HabitLogOut(
        id=log.id,
        activity_id=log.activity_id,
        activity_name=log.activity_name,
        slot=log.slot,
        energy_level=log.energy_level,
        focus_level=log.focus_level,
        completed=log.completed,
        note=log.note,
        logged_at=log.logged_at,
    )


@router.delete("/logs/{log_id}", status_code=204)
def delete_habit_log(
    log_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    log = db.scalar(
        select(HabitLog).where(HabitLog.id == log_id, HabitLog.user_id == user.id)
    )
    if log is None:
        raise HTTPException(status_code=404, detail="Registro no encontrado")
    db.delete(log)
    db.commit()


@router.get("/insights")
def get_habit_insights(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return build_habit_insights(db, user.id)
