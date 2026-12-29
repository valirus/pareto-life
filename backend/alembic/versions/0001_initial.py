"""initial schema

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-28
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0001_initial"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("email", name="uq_users_email"),
    )
    op.create_index("ix_users_email", "users", ["email"])

    op.create_table(
        "pillars",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("color", sa.String(length=7), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.UniqueConstraint("user_id", "name", name="uq_pillars_user_name"),
    )
    op.create_index("ix_pillars_user_id", "pillars", ["user_id"])

    op.create_table(
        "activities",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("pillar_id", sa.Integer(), sa.ForeignKey("pillars.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("min_min_week", sa.Integer(), nullable=False),
        sa.Column("target_min_week", sa.Integer(), nullable=False),
        sa.Column("max_min_week", sa.Integer(), nullable=False),
        sa.Column("priority", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("energy", sa.String(length=32), nullable=False),
        sa.Column("chunk_min", sa.Integer(), nullable=False),
        sa.Column("chunk_max", sa.Integer(), nullable=False),
        sa.Column("fixed_slots", sa.JSON(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.UniqueConstraint("user_id", "name", name="uq_activities_user_name"),
        sa.CheckConstraint("min_min_week <= target_min_week AND target_min_week <= max_min_week", name="ck_activities_bands_order"),
        sa.CheckConstraint("min_min_week >= 0 AND max_min_week <= 10080", name="ck_activities_bands_range"),
        sa.CheckConstraint("priority >= 1 AND priority <= 5", name="ck_activities_priority"),
        sa.CheckConstraint("chunk_min >= 1 AND chunk_min <= chunk_max", name="ck_activities_chunks"),
        sa.CheckConstraint("kind IN ('anchor_daily','fixed_preferred','flexible_deliverable','flexible_bucket')", name="ck_activities_kind"),
        sa.CheckConstraint("energy IN ('high','medium','low','rest')", name="ck_activities_energy"),
    )
    op.create_index("ix_activities_user_id", "activities", ["user_id"])
    op.create_index("ix_activities_pillar_id", "activities", ["pillar_id"])
    op.create_index("ix_activities_user_kind", "activities", ["user_id", "kind"])

    op.create_table(
        "overhead_buffer",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("buffer_pct", sa.Integer(), nullable=False, server_default="10"),
        sa.Column("fixed_overhead_min_week", sa.Integer(), nullable=False, server_default="0"),
        sa.CheckConstraint("buffer_pct >= 0 AND buffer_pct <= 50", name="ck_overhead_buffer_pct"),
        sa.CheckConstraint("fixed_overhead_min_week >= 0", name="ck_overhead_fixed_nonneg"),
    )

    op.create_table(
        "sprints",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("timezone", sa.String(length=50), nullable=False, server_default="America/Lima"),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="active"),
        sa.Column("pareto_choice_json", sa.JSON(), nullable=True),
        sa.Column("blocks_json", sa.JSON(), nullable=True),
        sa.Column("deliverables_json", sa.JSON(), nullable=True),
        sa.Column("parent_sprint_id", sa.Integer(), sa.ForeignKey("sprints.id", ondelete="SET NULL"), nullable=True),
        sa.Column("label", sa.String(length=10), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_sprints_user_id", "sprints", ["user_id"])
    op.create_index("ix_sprints_user_status", "sprints", ["user_id", "status"])

    op.create_table(
        "chat_messages",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("sprint_id", sa.Integer(), sa.ForeignKey("sprints.id", ondelete="SET NULL"), nullable=True),
        sa.Column("role", sa.String(length=20), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("patch_json", sa.JSON(), nullable=True),
        sa.Column("patch_status", sa.String(length=20), nullable=True),
        sa.Column("provider", sa.String(length=20), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_chat_messages_user_id", "chat_messages", ["user_id"])
    op.create_index(
        "ix_chat_messages_user_sprint_created",
        "chat_messages",
        ["user_id", "sprint_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_table("chat_messages")
    op.drop_table("sprints")
    op.drop_table("overhead_buffer")
    op.drop_table("activities")
    op.drop_table("pillars")
    op.drop_table("users")
