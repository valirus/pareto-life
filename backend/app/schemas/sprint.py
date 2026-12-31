from datetime import date, datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.optimize import DiffRow


class SprintIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    start_date: date = Field(ge=date(2020, 1, 1), le=date(2100, 12, 31))
    timezone: str = "America/Lima"
    pareto_solution: dict[str, Any] | None = None

    @field_validator("timezone")
    @classmethod
    def _validate_timezone(cls, v: str) -> str:
        try:
            ZoneInfo(v)
        except Exception as exc:
            raise ValueError(
                f"zona horaria inválida: {v!r}; usa una clave IANA válida (p. ej. America/Lima)"
            ) from exc
        return v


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

    @field_validator("created_at")
    @classmethod
    def _as_utc(cls, v: datetime) -> datetime:
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)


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
