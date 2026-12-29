from dataclasses import dataclass, field


@dataclass
class ActivitySpec:
    id: int
    name: str
    pillar: str
    min_min_week: int
    target_min_week: int
    max_min_week: int
    priority: int
    kind: str
    energy: str
    chunk_min: int
    chunk_max: int
    fixed_slots: list[dict] = field(default_factory=list)
    active: bool = True
