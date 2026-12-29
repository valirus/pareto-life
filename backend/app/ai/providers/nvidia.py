from __future__ import annotations

import os

from app.ai.providers.base import Provider, openai_compatible_complete


class NvidiaProvider(Provider):
    name = "nvidia"

    def complete(self, system: str, user: str) -> str:
        key = self.env_value("NVIDIA_API_KEY")
        base = (
            os.getenv("NVIDIA_BASE_URL")
            or self.env_value("NVIDIA_BASE_URL")
            or "https://integrate.api.nvidia.com/v1"
        )
        model = (
            os.getenv("NVIDIA_MODEL")
            or self.env_value("NVIDIA_MODEL")
            or "nvidia/nemotron-3.5-lightning-30b-a3b"
        )
        return openai_compatible_complete(
            url=f"{base.rstrip('/')}/chat/completions",
            api_key=key,
            model=model,
            system=system,
            user=user,
        )
