from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models.user import User
from app.schemas.activity import SeedOut
from app.services.seed_service import seed_primo, seed_template

router = APIRouter(prefix="/api/seed", tags=["seed"])


@router.post("/primo", response_model=SeedOut)
def seed_primo_endpoint(
    replace: bool = False, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> SeedOut:
    try:
        created = seed_primo(db, user.id, replace=replace)
    except ValueError:
        raise HTTPException(status_code=409, detail="Seed data already exists; use replace=true")
    return SeedOut(created=created, detail="Perfil Primo cargado (10,025 min/sem)")


@router.post("/template", response_model=SeedOut)
def seed_template_endpoint(
    replace: bool = False, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> SeedOut:
    try:
        pillars, activities = seed_template(db, user.id, replace=replace)
    except ValueError:
        raise HTTPException(status_code=409, detail="Seed data already exists; use replace=true")
    return SeedOut(
        created=pillars,
        activities_created=activities,
        detail="Plantilla Valentino cargada",
    )
