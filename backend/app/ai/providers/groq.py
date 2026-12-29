from __future__ import annotations

import os

from app.ai.providers.base import Provider, openai_compatible_complete


class GroqProvider(Provider):
    name = "groq"

    def complete(self, system: str, user: str) -> str:
        key = self.env_value("GROQ_API_KEY")
        base = (
            os.getenv("GROQ_BASE_URL")
            or self.env_value("GROQ_BASE_URL")
            or "https://api.groq.com/openai/v1"
        )
        model = os.getenv("GROQ_MODEL") or self.env_value("GROQ_MODEL") or "openai/gpt-oss-120b"
        return openai_compatible_complete(
            url=f"{base.rstrip('/')}/chat/completions",
            api_key=key,
            model=model,
            system=system,
            user=user,
        )
