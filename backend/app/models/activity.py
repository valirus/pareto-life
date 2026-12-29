from enum import Enum

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Enum as SAEnum,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class ActivityKind(str, Enum):
    anchor_daily = "anchor_daily"
    fixed_preferred = "fixed_preferred"
    flexible_deliverable = "flexible_deliverable"
    flexible_bucket = "flexible_bucket"


class EnergyLevel(str, Enum):
    high = "high"
    medium = "medium"
    low = "low"
    rest = "rest"


class Activity(Base):
    __tablename__ = "activities"
    __table_args__ = (
        UniqueConstraint("user_id", "name", name="uq_activities_user_name"),
        CheckConstraint(
            "min_min_week <= target_min_week AND target_min_week <= max_min_week",
            name="ck_activities_bands_order",
        ),
        CheckConstraint(
            "min_min_week >= 0 AND max_min_week <= 10080", name="ck_activities_bands_range"
        ),
        CheckConstraint("priority >= 1 AND priority <= 5", name="ck_activities_priority"),
        CheckConstraint("chunk_min >= 1 AND chunk_min <= chunk_max", name="ck_activities_chunks"),
        Index("ix_activities_user_kind", "user_id", "kind"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    pillar_id: Mapped[int] = mapped_column(
        ForeignKey("pillars.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    min_min_week: Mapped[int] = mapped_column(Integer, nullable=False)
    target_min_week: Mapped[int] = mapped_column(Integer, nullable=False)
    max_min_week: Mapped[int] = mapped_column(Integer, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    kind: Mapped[ActivityKind] = mapped_column(
        SAEnum(ActivityKind, native_enum=False, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    energy: Mapped[EnergyLevel] = mapped_column(
        SAEnum(EnergyLevel, native_enum=False, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    chunk_min: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    chunk_max: Mapped[int] = mapped_column(Integer, nullable=False, default=120)
    fixed_slots: Mapped[list | None] = mapped_column(JSON, nullable=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    pillar = relationship("Pillar", back_populates="activities")
