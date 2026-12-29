from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.optimize import DiffRow


class SprintIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    start_date: date
    timezone: str = "America/Lima"
    pareto_solution: dict[str, Any] | None = None


class ChooseIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    pareto_solution: dict[str, Any]


class SprintOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    start_date: date
    timezone: str
    status: str
    pareto_choice_json: dict[str, Any] | None = None
    blocks_json: list[dict[str, Any]] | None = None
    deliverables_json: list[dict[str, Any]] | None = None
    parent_sprint_id: int | None = None
    label: str | None = None
    created_at: datetime


class ProgressIn(BaseModel):
    done_min: int = Field(ge=0)


class DeliverableOut(BaseModel):
    activity: str
    quota_min: int
    done_min: int
    activity_id: int | None = None
    week: int | None = None
    target_days: int | None = None


class CrisisWindow(BaseModel):
    start: str
    end: str


class UrgentEventIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    start: str
    end: str


class CrisisIn(BaseModel):
    lost_windows: list[CrisisWindow] = Field(default_factory=list)
    urgent_event: UrgentEventIn | None = None
    lost_minutes: int | None = Field(default=None, ge=0)


class ReoptimizeOut(BaseModel):
    plan_b: SprintOut
    diff: list[DiffRow]
    utility_loss_total: float
    warnings: list[dict[str, Any]] = Field(default_factory=list)
    delta_weekly_min: int = 0
    new_capacity_min: int = 0
