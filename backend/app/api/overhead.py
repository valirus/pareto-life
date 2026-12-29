from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models.overhead import OverheadBuffer
from app.models.user import User
from app.schemas.activity import OverheadIn, OverheadOut

router = APIRouter(prefix="/api/overhead", tags=["overhead"])


def _get_or_create(db: Session, user_id: int) -> OverheadBuffer:
    row = db.get(OverheadBuffer, user_id)
    if row is None:
        row = OverheadBuffer(user_id=user_id, buffer_pct=10, fixed_overhead_min_week=0)
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


@router.get("", response_model=OverheadOut)
def get_overhead(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> OverheadBuffer:
    return _get_or_create(db, user.id)


@router.put("", response_model=OverheadOut)
def put_overhead(
    payload: OverheadIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> OverheadBuffer:
    row = _get_or_create(db, user.id)
    row.buffer_pct = payload.buffer_pct
    row.fixed_overhead_min_week = payload.fixed_overhead_min_week
    db.commit()
    db.refresh(row)
    return row
