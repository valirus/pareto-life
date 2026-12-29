import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models.activity import Activity
from app.models.overhead import OverheadBuffer
from app.models.pillar import Pillar
from app.models.user import User
from app.optimizer.capacity import useful_capacity
from app.optimizer.benchmark import run_benchmark
from app.optimizer.pareto import pareto_frontier
from app.optimizer.types import ActivitySpec
from app.schemas.optimize import BenchmarkOut, ParetoIn, ParetoOut

router = APIRouter(prefix="/api/optimize", tags=["optimize"])


def load_user_specs(db: Session, user_id: int) -> list[ActivitySpec]:
    rows = db.execute(
        select(Activity, Pillar)
        .join(Pillar, Pillar.id == Activity.pillar_id)
        .where(Activity.user_id == user_id, Activity.active.is_(True))
        .order_by(Activity.position, Activity.id)
    ).all()
    specs: list[ActivitySpec] = []
    for act, pillar in rows:
        specs.append(
            ActivitySpec(
                id=act.id,
                name=act.name,
                pillar=pillar.name,
                min_min_week=act.min_min_week,
                target_min_week=act.target_min_week,
                max_min_week=act.max_min_week,
                priority=act.priority,
                kind=str(act.kind.value if hasattr(act.kind, "value") else act.kind),
                energy=str(act.energy.value if hasattr(act.energy, "value") else act.energy),
                chunk_min=act.chunk_min,
                chunk_max=act.chunk_max,
                fixed_slots=list(act.fixed_slots or []),
                active=act.active,
            )
        )
    return specs


def load_user_capacity(db: Session, user_id: int):
    overhead = db.get(OverheadBuffer, user_id)
    buffer_pct = overhead.buffer_pct if overhead else 10
    fixed = overhead.fixed_overhead_min_week if overhead else 0
    return useful_capacity(buffer_pct, fixed)


@router.post("/pareto", response_model=ParetoOut)
def compute_pareto(
    payload: ParetoIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ParetoOut:
    specs = load_user_specs(db, user.id)
    if not specs:
        raise HTTPException(status_code=422, detail="No active activities; create or seed data first")
    cap = load_user_capacity(db, user.id)
    started = time.perf_counter()
    result = pareto_frontier(specs, cap.U, solver=payload.solver)
    result["runtime_ms"] = int((time.perf_counter() - started) * 1000)
    return ParetoOut(**result)


@router.get("/benchmark", response_model=BenchmarkOut)
def benchmark(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BenchmarkOut:
    specs = load_user_specs(db, user.id)
    if not specs:
        raise HTTPException(status_code=422, detail="No active activities; create or seed data first")
    cap = load_user_capacity(db, user.id)
    result = run_benchmark(specs, cap.U)
    return BenchmarkOut(
        **result,
        generated_at=datetime.now(timezone.utc).isoformat(),
    )
