from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.ai.schema import ConstraintPatch
from app.schemas.optimize import DiffRow


class ProviderOut(BaseModel):
    active: str


class ChatIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sprint_id: int | None = None
    message: str = Field(min_length=1, max_length=4000)


class ChatOut(BaseModel):
    reply: str
    patch: ConstraintPatch | None = None
    patch_id: int | None = None
    provider: str


class SimulateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm: bool = False


class SimulateOut(BaseModel):
    diff_preview: list[DiffRow] = Field(default_factory=list)
    plan_b_summary: dict[str, Any] = Field(default_factory=dict)
    feasible: bool


class ApplyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm: bool = False


class ApplyOut(BaseModel):
    sprint_id: int
