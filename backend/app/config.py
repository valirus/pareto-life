from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(REPO_ROOT / ".env", REPO_ROOT / "backend" / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "development"
    DATABASE_URL: str = f"sqlite:///{REPO_ROOT / 'data' / 'app.db'}"
    SECRET_KEY: str = ""
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    AI_PROVIDER: str = "offline"
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = ""
    NVIDIA_API_KEY: str = ""
    NVIDIA_BASE_URL: str = "https://integrate.api.nvidia.com/v1"
    NVIDIA_MODEL: str = ""
    INFERWAY_API_KEY: str = ""
    INFERWAY_MODEL: str = "qwen/qwen4-35b-a3b-uncensored"
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "openai/gpt-oss-120b"
    JWT_EXPIRE_HOURS: int = 24

    @field_validator("APP_ENV")
    @classmethod
    def _validate_env(cls, v: str) -> str:
        if v not in {"development", "test", "production"}:
            raise ValueError("APP_ENV must be development|test|production")
        return v

    def validate_runtime(self) -> None:
        if self.APP_ENV == "production":
            if not self.SECRET_KEY or len(self.SECRET_KEY) < 32:
                raise RuntimeError(
                    "SECRET_KEY must be set to at least 32 characters when APP_ENV=production"
                )

    @property
    def secret_key(self) -> str:
        if self.SECRET_KEY:
            return self.SECRET_KEY
        if self.APP_ENV == "production":
            raise RuntimeError("SECRET_KEY is required in production")
        return "dev-only-insecure-secret-key-change-me-32chars"

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def sqlalchemy_url(self) -> str:
        url = self.DATABASE_URL
        if url.startswith("postgres://"):
            url = "postgresql+psycopg://" + url.removeprefix("postgres://")
        elif url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url.removeprefix("postgresql://")
        elif url.startswith("sqlite:///./"):
            url = "sqlite:///" + str(REPO_ROOT / url.removeprefix("sqlite:///./"))
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
