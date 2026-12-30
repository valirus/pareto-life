from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class PillarIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = Field(min_length=1, max_length=60)
    color: str = Field(default="#5A574B", pattern=r"^#[0-9A-Fa-f]{6}$")
    position: int = 0


class PillarUpdate(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=60)
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    position: int | None = None


class PillarOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    color: str
    position: int


class ActivityIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = Field(min_length=1, max_length=120)
    pillar_id: int | None = None
    auto_classify: bool = False
    min_min_week: int = Field(ge=0, le=10080)
    target_min_week: int = Field(ge=0, le=10080)
    max_min_week: int = Field(ge=0, le=10080)
    priority: int = Field(ge=1, le=5)
    kind: Literal["anchor_daily", "fixed_preferred", "flexible_deliverable", "flexible_bucket"]
    energy: Literal["high", "medium", "low", "rest"]
    chunk_min: int = Field(ge=1)
    chunk_max: int = Field(ge=1)
    fixed_slots: list[dict[str, Any]] | None = None
    position: int = 0
    active: bool = True

    @field_validator("name")
    @classmethod
    def _strip_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("name cannot be blank")
        return v


class ActivityUpdate(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=120)
    pillar_id: int | None = None
    min_min_week: int | None = Field(default=None, ge=0, le=10080)
    target_min_week: int | None = Field(default=None, ge=0, le=10080)
    max_min_week: int | None = Field(default=None, ge=0, le=10080)
    priority: int | None = Field(default=None, ge=1, le=5)
    kind: Literal["anchor_daily", "fixed_preferred", "flexible_deliverable", "flexible_bucket"] | None = None
    energy: Literal["high", "medium", "low", "rest"] | None = None
    chunk_min: int | None = Field(default=None, ge=1)
    chunk_max: int | None = Field(default=None, ge=1)
    fixed_slots: list[dict[str, Any]] | None = None
    position: int | None = None
    active: bool | None = None


class ActivityOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    pillar_id: int
    name: str
    min_min_week: int
    target_min_week: int
    max_min_week: int
    priority: int
    kind: str
    energy: str
    chunk_min: int
    chunk_max: int
    fixed_slots: list[dict[str, Any]] | None
    position: int
    active: bool
    pillar_name: str | None = None
    pillar_color: str | None = None


class OverheadIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    buffer_pct: int = Field(ge=0, le=50)
    fixed_overhead_min_week: int = Field(ge=0)


class OverheadOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    buffer_pct: int
    fixed_overhead_min_week: int


class SeedOut(BaseModel):
    created: int
    detail: str | None = None
    activities_created: int | None = None
