from datetime import date, datetime, timezone

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class Sprint(Base):
    __tablename__ = "sprints"
    __table_args__ = (Index("ix_sprints_user_status", "user_id", "status"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    timezone: Mapped[str] = mapped_column(String(50), nullable=False, default="America/Lima")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")
    pareto_choice_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    blocks_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
    deliverables_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
    parent_sprint_id: Mapped[int | None] = mapped_column(
        ForeignKey("sprints.id", ondelete="SET NULL"), nullable=True
    )
    label: Mapped[str | None] = mapped_column(String(10), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
