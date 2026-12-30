from __future__ import annotations

import os

import httpx

from app.ai.providers.base import HTTP_TIMEOUT, Provider, ProviderError


class GeminiProvider(Provider):
    name = "gemini"

    def complete(self, system: str, user: str) -> str:
        key = self.env_value("GEMINI_API_KEY")
        if not key:
            raise ProviderError("GEMINI_API_KEY no configurada")
        model = (
            os.getenv("GEMINI_MODEL")
            or self.env_value("GEMINI_MODEL")
            or "gemini-3.5-flash-lite"
        )
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        payload = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {"temperature": 0, "maxOutputTokens": 4096,
                                 "responseMimeType": "application/json"},
        }
        try:
            resp = httpx.post(
                url,
                headers={"x-goog-api-key": key, "Content-Type": "application/json"},
                json=payload,
                timeout=HTTP_TIMEOUT,
            )
            if resp.status_code >= 400:
                raise ProviderError(f"Gemini HTTP {resp.status_code}: {resp.text[:300]}")
            data = resp.json()
            parts = data["candidates"][0]["content"]["parts"]
            return "".join(str(p.get("text", "")) for p in parts if not p.get("thought"))
        except ProviderError:
            raise
        except Exception as exc:
            raise ProviderError(str(exc)) from exc
