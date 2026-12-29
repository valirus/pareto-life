from sqlalchemy import ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class Pillar(Base):
    __tablename__ = "pillars"
    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_pillars_user_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    color: Mapped[str] = mapped_column(String(7), nullable=False, default="#5A574B")
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    activities = relationship("Activity", back_populates="pillar", cascade="all, delete-orphan")
