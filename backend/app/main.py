from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import activities as activities_api
from app.api import ai as ai_api
from app.api import auth as auth_api
from app.api import export as export_api
from app.api import habits as habits_api
from app.api import optimize as optimize_api
from app.api import overhead as overhead_api
from app.api import pillars as pillars_api
from app.api import seed as seed_api
from app.api import sprints as sprints_api
from sqlalchemy import inspect
from app.config import get_settings
from app.db import Base, engine
from app.models.habit_log import HabitLog


def create_app() -> FastAPI:
    settings = get_settings()
    settings.validate_runtime()
    app = FastAPI(title="pareto-life", version="0.1.0")

    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type"],
            expose_headers=["Content-Disposition"],
        )

    @app.get("/health")
    def health() -> dict:
        return {"status": "ok"}

    app.include_router(auth_api.router)
    app.include_router(pillars_api.router)
    app.include_router(activities_api.router)
    app.include_router(overhead_api.router)
    app.include_router(seed_api.router)
    app.include_router(optimize_api.router)
    app.include_router(sprints_api.router)
    app.include_router(export_api.router)
    app.include_router(ai_api.router)
    app.include_router(habits_api.router)

    try:
        if inspect(engine).has_table('users'):
            Base.metadata.create_all(bind=engine, tables=[HabitLog.__table__], checkfirst=True)
    except Exception:
        pass

    return app


app = create_app()
