from typing import Any, Literal

from pydantic import BaseModel, Field


class ParetoIn(BaseModel):
    solver: Literal["milp", "cpsat"] = "milp"


class ParetoSolutionOut(BaseModel):
    allocations: dict[str, int]
    axis_scores: list[float]
    solver: str
    feasible: bool


class ParetoOut(BaseModel):
    solutions: list[ParetoSolutionOut]
    metrics: dict[str, Any]
    runtime_ms: int
    infeasible_eps: list[dict[str, Any]] = Field(default_factory=list)


class DiffRow(BaseModel):
    activity: str
    plan_a_min: int
    plan_b_min: int
    delta_min: int
    pct_target: float
    utility_loss: float


class BenchmarkRow(BaseModel):
    method: str
    nondominated: int
    hypervolume_2D: float
    hypervolume_3D: float
    spacing: float
    feasible_pct: float
    runtime_ms: float


class BenchmarkOut(BaseModel):
    methods: list[BenchmarkRow]
    seed: int
    generated_at: str
