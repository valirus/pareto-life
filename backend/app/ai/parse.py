from __future__ import annotations

import json
import re
from typing import Callable

from pydantic import ValidationError

from app.ai.schema import ConstraintPatch

MAX_PATCH_BYTES = 8 * 1024


class PatchParseError(ValueError):
    pass


def strip_code_fences(text: str) -> str:
    t = text.strip()
    fence = re.search(r"```(?:json|JSON)?\s*(.*?)```", t, re.S)
    if fence:
        return fence.group(1).strip()
    return t


def extract_first_json(text: str) -> str | None:
    """Find first balanced JSON object using brace scanning (ignores braces in strings)."""
    s = strip_code_fences(text)
    start = s.find("{")
    while start != -1:
        depth = 0
        in_string = False
        escape = False
        for idx in range(start, len(s)):
            ch = s[idx]
            if in_string:
                if escape:
                    escape = False
                elif ch == "\\":
                    escape = True
                elif ch == '"':
                    in_string = False
                continue
            if ch == '"':
                in_string = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    return s[start : idx + 1]
        start = s.find("{", start + 1)
    return None


def parse_patch_text(text: str) -> ConstraintPatch:
    candidate = extract_first_json(text or "")
    if candidate is None:
        raise PatchParseError("no se encontró un objeto JSON en la respuesta")
    if len(candidate.encode("utf-8")) > MAX_PATCH_BYTES:
        raise PatchParseError("el payload del patch excede 8 KB")
    try:
        data = json.loads(candidate)
    except json.JSONDecodeError as exc:
        raise PatchParseError(f"JSON inválido: {exc.msg}") from exc
    try:
        return ConstraintPatch.model_validate(data)
    except ValidationError as exc:
        messages = []
        for err in exc.errors():
            loc = ".".join(str(p) for p in err.get("loc", ()))
            messages.append(f"{loc}: {err.get('msg')}")
        raise PatchParseError("validación Pydantic falló: " + "; ".join(messages)) from exc


def parse_with_retry(
    raw_text: str, retry_call: Callable[[str], str]
) -> ConstraintPatch:
    """Parse once; on failure ask provider once more with the Pydantic errors."""
    try:
        return parse_patch_text(raw_text)
    except PatchParseError as first_err:
        second_raw = retry_call(str(first_err))
        if not second_raw:
            raise first_err
        return parse_patch_text(second_raw)
