import os
import sqlite3
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def _run_alembic(args: list[str], db_path: Path):
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{db_path}"
    env["APP_ENV"] = "test"
    env["SECRET_KEY"] = "x" * 40
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
    )


def test_alembic_upgrade_downgrade_upgrade(tmp_path):
    db_path = tmp_path / "mig.db"
    up = _run_alembic(["upgrade", "head"], db_path)
    assert up.returncode == 0, up.stderr
    conn = sqlite3.connect(db_path)
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    conn.close()
    assert {"users", "pillars", "activities", "overhead_buffer", "sprints", "chat_messages"} <= tables
    # chat_messages has created_at (fix 7)
    conn = sqlite3.connect(db_path)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(chat_messages)")}
    conn.close()
    assert "created_at" in cols

    down = _run_alembic(["downgrade", "base"], db_path)
    assert down.returncode == 0, down.stderr
    conn = sqlite3.connect(db_path)
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    conn.close()
    assert "users" not in tables

    up2 = _run_alembic(["upgrade", "head"], db_path)
    assert up2.returncode == 0, up2.stderr
