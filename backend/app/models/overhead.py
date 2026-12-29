from sqlalchemy import CheckConstraint, ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class OverheadBuffer(Base):
    __tablename__ = "overhead_buffer"
    __table_args__ = (
        CheckConstraint("buffer_pct >= 0 AND buffer_pct <= 50", name="ck_overhead_buffer_pct"),
        CheckConstraint("fixed_overhead_min_week >= 0", name="ck_overhead_fixed_nonneg"),
    )

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    buffer_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    fixed_overhead_min_week: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
