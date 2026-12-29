from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models.sprint import Sprint
from app.models.user import User
from app.services.export_service import blocks_to_csv, blocks_to_ics, sprint_to_json

router = APIRouter(prefix="/api/sprints", tags=["export"])


def _owned_sprint(db: Session, user_id: int, sprint_id: int) -> Sprint:
    sprint = db.scalar(select(Sprint).where(Sprint.id == sprint_id, Sprint.user_id == user_id))
    if sprint is None:
        raise HTTPException(status_code=404, detail="Sprint not found")
    return sprint


@router.get("/{sprint_id}/export.ics")
def export_ics(
    sprint_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Response:
    sprint = _owned_sprint(db, user.id, sprint_id)
    data = blocks_to_ics(
        sprint.blocks_json or [],
        sprint.start_date,
        sprint.timezone,
        sprint.id,
    )
    return Response(
        content=data,
        media_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="pareto-sprint-{sprint.id}.ics"',
        },
    )


@router.get("/{sprint_id}/export.csv")
def export_csv(
    sprint_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Response:
    sprint = _owned_sprint(db, user.id, sprint_id)
    content = blocks_to_csv(sprint.blocks_json or [], sprint.start_date)
    return Response(
        content=content.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="pareto-sprint-{sprint.id}.csv"',
        },
    )


@router.get("/{sprint_id}/export.json")
def export_json(
    sprint_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Response:
    sprint = _owned_sprint(db, user.id, sprint_id)
    payload = {
        "sprint": {
            "id": sprint.id,
            "start_date": sprint.start_date.isoformat(),
            "timezone": sprint.timezone,
            "status": sprint.status,
            "label": sprint.label,
            "parent_sprint_id": sprint.parent_sprint_id,
        },
        "blocks": sprint.blocks_json or [],
        "deliverables": sprint.deliverables_json or [],
    }
    return Response(
        content=sprint_to_json(payload).encode("utf-8"),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="pareto-sprint-{sprint.id}.json"',
        },
    )
