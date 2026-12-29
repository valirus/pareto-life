from __future__ import annotations

import os
from abc import ABC, abstractmethod

import httpx

from app.config import get_settings

HTTP_TIMEOUT = httpx.Timeout(25.0, connect=5.0)


class ProviderError(RuntimeError):
    pass


class Provider(ABC):
    name: str = "base"

    @abstractmethod
    def complete(self, system: str, user: str) -> str:
        raise NotImplementedError

    @staticmethod
    def env_value(key: str) -> str:
        settings = get_settings()
        return os.getenv(key, getattr(settings, key, "")) or ""


def openai_compatible_complete(
    *,
    url: str,
    api_key: str,
    model: str,
    system: str,
    user: str,
    max_tokens: int = 2048,
) -> str:
    if not api_key:
        raise ProviderError("API key no configurada")
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    payload = {
        "model": model,
        "temperature": 0,
        "max_tokens": max_tokens,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    }
    try:
        resp = httpx.post(url, headers=headers, json=payload, timeout=HTTP_TIMEOUT)
        if resp.status_code >= 400:
            raise ProviderError(f"HTTP {resp.status_code}: {resp.text[:300]}")
        data = resp.json()
    except ProviderError:
        raise
    except Exception as exc:
        raise ProviderError(str(exc)) from exc
    try:
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as exc:
        raise ProviderError("respuesta del proveedor sin contenido") from exc
    return str(content)
