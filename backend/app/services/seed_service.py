import json
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import REPO_ROOT
from app.models.activity import Activity
from app.models.overhead import OverheadBuffer
from app.models.pillar import Pillar

PILLAR_COLORS = {
    "Propósito": "#7A2E1C",
    "Formación": "#34506B",
    "Salud": "#3C6B4A",
    "Hobbies": "#8A6116",
    "Descanso": "#5C5A6E",
    "Social": "#9C5A33",
    "Investigación": "#34506B",
    "Código": "#34506B",
    "Estudio": "#7A2E1C",
    "Ocio": "#8A6116",
}


def load_primo_seed() -> dict:
    path: Path = REPO_ROOT / "data" / "primo_seed.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _clear_user_data(db: Session, user_id: int) -> None:
    db.execute(delete(Activity).where(Activity.user_id == user_id))
    db.execute(delete(Pillar).where(Pillar.user_id == user_id))
    db.flush()


def seed_primo(db: Session, user_id: int, replace: bool = False) -> int:
    existing = db.scalar(select(Activity.id).where(Activity.user_id == user_id).limit(1))
    if existing is not None:
        if not replace:
            raise ValueError("already_seeded")
        _clear_user_data(db, user_id)
    else:
        existing_pillar = db.scalar(select(Pillar.id).where(Pillar.user_id == user_id).limit(1))
        if existing_pillar is not None and replace:
            _clear_user_data(db, user_id)

    data = load_primo_seed()
    pillars: dict[str, Pillar] = {}
    for idx, act in enumerate(data["activities"]):
        pname = act["pillar"]
        if pname not in pillars:
            pillar = Pillar(
                user_id=user_id,
                name=pname,
                color=PILLAR_COLORS.get(pname, "#5A574B"),
                position=len(pillars),
            )
            db.add(pillar)
            db.flush()
            pillars[pname] = pillar
        db.add(
            Activity(
                user_id=user_id,
                pillar_id=pillars[pname].id,
                name=act["name"],
                min_min_week=act["min_min_week"],
                target_min_week=act["target_min_week"],
                max_min_week=act["max_min_week"],
                priority=act["priority"],
                kind=act["kind"],
                energy=act["energy"],
                chunk_min=act["chunk_min"],
                chunk_max=act["chunk_max"],
                fixed_slots=act.get("fixed_slots"),
                position=idx,
                active=True,
            )
        )
    overhead = db.get(OverheadBuffer, user_id)
    if overhead is None:
        db.add(
            OverheadBuffer(
                user_id=user_id,
                buffer_pct=int(data.get("recommended_buffer_pct", 10)),
                fixed_overhead_min_week=0,
            )
        )
    else:
        overhead.buffer_pct = int(data.get("recommended_buffer_pct", 10))
        overhead.fixed_overhead_min_week = 0
    db.commit()
    return len(data["activities"])


TEMPLATE_PILLARS = ["Investigación", "Código", "Salud", "Estudio", "Ocio"]

TEMPLATE_ACTIVITIES = [
    {
        "name": "Investigación profunda",
        "pillar": "Investigación",
        "min_min_week": 300,
        "target_min_week": 600,
        "max_min_week": 900,
        "priority": 5,
        "kind": "flexible_deliverable",
        "energy": "high",
        "chunk_min": 60,
        "chunk_max": 180,
    },
    {
        "name": "Código",
        "pillar": "Código",
        "min_min_week": 300,
        "target_min_week": 600,
        "max_min_week": 900,
        "priority": 5,
        "kind": "flexible_deliverable",
        "energy": "high",
        "chunk_min": 60,
        "chunk_max": 180,
    },
    {
        "name": "Ejercicio",
        "pillar": "Salud",
        "min_min_week": 120,
        "target_min_week": 210,
        "max_min_week": 360,
        "priority": 4,
        "kind": "flexible_bucket",
        "energy": "medium",
        "chunk_min": 30,
        "chunk_max": 90,
    },
    {
        "name": "Estudio",
        "pillar": "Estudio",
        "min_min_week": 180,
        "target_min_week": 360,
        "max_min_week": 540,
        "priority": 3,
        "kind": "flexible_deliverable",
        "energy": "high",
        "chunk_min": 45,
        "chunk_max": 120,
    },
    {
        "name": "Ocio",
        "pillar": "Ocio",
        "min_min_week": 180,
        "target_min_week": 420,
        "max_min_week": 720,
        "priority": 2,
        "kind": "flexible_bucket",
        "energy": "low",
        "chunk_min": 30,
        "chunk_max": 120,
    },
]


def seed_template(db: Session, user_id: int, replace: bool = False) -> tuple[int, int]:
    existing = db.scalar(select(Pillar.id).where(Pillar.user_id == user_id).limit(1))
    if existing is not None:
        if not replace:
            raise ValueError("already_seeded")
        _clear_user_data(db, user_id)

    pillars: dict[str, Pillar] = {}
    for idx, name in enumerate(TEMPLATE_PILLARS):
        pillar = Pillar(
            user_id=user_id,
            name=name,
            color=PILLAR_COLORS.get(name, "#5A574B"),
            position=idx,
        )
        db.add(pillar)
        db.flush()
        pillars[name] = pillar
    for idx, act in enumerate(TEMPLATE_ACTIVITIES):
        db.add(
            Activity(
                user_id=user_id,
                pillar_id=pillars[act["pillar"]].id,
                name=act["name"],
                min_min_week=act["min_min_week"],
                target_min_week=act["target_min_week"],
                max_min_week=act["max_min_week"],
                priority=act["priority"],
                kind=act["kind"],
                energy=act["energy"],
                chunk_min=act["chunk_min"],
                chunk_max=act["chunk_max"],
                fixed_slots=None,
                position=idx,
                active=True,
            )
        )
    if db.get(OverheadBuffer, user_id) is None:
        db.add(OverheadBuffer(user_id=user_id, buffer_pct=10, fixed_overhead_min_week=0))
    db.commit()
    return len(TEMPLATE_PILLARS), len(TEMPLATE_ACTIVITIES)
