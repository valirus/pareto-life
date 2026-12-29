from __future__ import annotations

import os

from app.ai.providers.base import Provider, openai_compatible_complete


class InferwayProvider(Provider):
    name = "inferway"

    def complete(self, system: str, user: str) -> str:
        key = self.env_value("INFERWAY_API_KEY")
        base = (
            os.getenv("INFERWAY_BASE_URL")
            or self.env_value("INFERWAY_BASE_URL")
            or "https://api.inferway.ai/v1"
        )
        model = (
            os.getenv("INFERWAY_MODEL")
            or self.env_value("INFERWAY_MODEL")
            or "qwen/qwen4-35b-a3b-uncensored"
        )
        return openai_compatible_complete(
            url=f"{base.rstrip('/')}/chat/completions",
            api_key=key,
            model=model,
            system=system,
            user=user,
        )
