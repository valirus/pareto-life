"""add habit_logs table

Revision ID: 0002_add_habit_logs
Revises: 0001_initial
Create Date: 2026-12-29
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_add_habit_logs"
down_revision: Union[str, None] = "0001_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("habit_logs"):
        op.create_table(
            "habit_logs",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column(
                "user_id",
                sa.Integer(),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "activity_id",
                sa.Integer(),
                sa.ForeignKey("activities.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("activity_name", sa.String(length=120), nullable=True),
            sa.Column("slot", sa.String(length=20), nullable=False),
            sa.Column("energy_level", sa.Integer(), nullable=False),
            sa.Column("focus_level", sa.Integer(), nullable=False),
            sa.Column("completed", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column(
                "logged_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.CheckConstraint("energy_level >= 1 AND energy_level <= 5", name="ck_habit_logs_energy"),
            sa.CheckConstraint("focus_level >= 1 AND focus_level <= 5", name="ck_habit_logs_focus"),
            sa.CheckConstraint(
                "slot IN ('morning','midday','afternoon','evening')",
                name="ck_habit_logs_slot",
            ),
        )
    existing_idx = {idx["name"] for idx in inspector.get_indexes("habit_logs")}
    if "ix_habit_logs_user_id" not in existing_idx:
        op.create_index("ix_habit_logs_user_id", "habit_logs", ["user_id"])
    if "ix_habit_logs_user_logged" not in existing_idx:
        op.create_index(
            "ix_habit_logs_user_logged",
            "habit_logs",
            ["user_id", "logged_at", "id"],
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if inspector.has_table("habit_logs"):
        op.drop_table("habit_logs")
