#!/usr/bin/env python3
"""Benchmark AI providers on 5 real Spanish prompts -> docs/ai-benchmark.md.

Only providers with an API key in the environment are called (offline always).
All configured providers here belong to free tiers; no paid API is used.
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(ROOT))

from app.ai.parse import PatchParseError, parse_patch_text  # noqa: E402
from app.ai.providers import build_provider  # noqa: E402
from app.ai.providers.base import ProviderError  # noqa: E402
from app.ai.providers.offline import build_offline_reply  # noqa: E402
from app.ai.router import KEY_BY_PROVIDER, build_system_prompt, format_user_prompt  # noqa: E402
from app.config import get_settings  # noqa: E402


def _load_activities() -> list[dict]:
    data = json.loads((ROOT / "data" / "primo_seed.json").read_text(encoding="utf-8"))
    out = []
    for a in data["activities"]:
        out.append(
            {
                "name": a["name"],
                "pillar": a["pillar"],
                "min_min_week": a["min_min_week"],
                "target_min_week": a["target_min_week"],
                "max_min_week": a["max_min_week"],
                "priority": a["priority"],
                "kind": a["kind"],
                "energy": a["energy"],
            }
        )
    return out


PROMPTS = [
    "Necesito más descanso esta semana",
    "No puedo con Hobby Guitarra, quiero reducirla",
    "Quita Ocio por ahora",
    "Olvidé un trámite urgente mañana de 10 a 12",
    "Prioriza Voluntariado",
]


def _configured(name: str) -> bool:
    if name == "offline":
        return True
    key_name = KEY_BY_PROVIDER.get(name)
    if not key_name:
        return False
    return bool(os.getenv(key_name) or getattr(get_settings(), key_name, ""))


def _evaluate_provider(name: str, activities: list[dict]) -> list[dict]:
    rows: list[dict] = []
    provider = build_provider(name)
    for prompt in PROMPTS:
        started = time.perf_counter()
        raw = ""
        error = ""
        if name == "offline":
            _, patch = build_offline_reply(prompt, activities)
            if patch is not None:
                raw = json.dumps(patch.model_dump(mode="json"), ensure_ascii=False)
            else:
                raw = ""
        else:
            system = build_system_prompt()
            user = format_user_prompt(prompt, activities)
            try:
                raw = provider.complete(system, user)
            except ProviderError as exc:
                error = str(exc)
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
        json_valid = False
        fields_ok = False
        n_ops = 0
        if raw:
            try:
                patch = parse_patch_text(raw)
                json_valid = True
                fields_ok = True
                n_ops = len(patch.ops)
            except PatchParseError:
                json_valid = False
        rows.append(
            {
                "prompt": prompt,
                "latency_ms": elapsed_ms,
                "tokens_est": max(1, len(raw) // 4) if raw else 0,
                "json_valid": json_valid,
                "fields_ok": fields_ok,
                "n_ops": n_ops,
                "error": error,
            }
        )
    return rows


def _render(results: dict[str, list[dict]], unavailable: list[str]) -> str:
    lines = [
        "# AI Benchmark — pareto-life",
        "",
        "5 prompts reales en español contra el perfil Primo (11 actividades, 10,025 min/sem).",
        "",
        "- Proveedores evaluados: solo tiers gratuitos; sin API key ⇒ no se llama.",
        "- `tokens_est` = caracteres de respuesta / 4 (estimación sin tokenizer adicional).",
        "- `json_valid` / `fields_ok` = la respuesta pasa `parse_patch_text` + Pydantic "
        "`ConstraintPatch` (sin reintento en este benchmark).",
        "- El proveedor `offline` es determinista, latencia ~0 ms y costo $0.",
        "",
    ]
    for provider, rows in results.items():
        lines.extend(
            [
                f"## {provider}",
                "",
                "| prompt | latencia ms | tokens_est | JSON válido | campos OK | ops | error |",
                "|---|---:|---:|---|---|---:|---|",
            ]
        )
        for row in rows:
            prompt = row["prompt"].replace("|", "\\|")
            err = row["error"].replace("|", "\\|") if row["error"] else "—"
            lines.append(
                f"| {prompt} | {row['latency_ms']} | {row['tokens_est']} | "
                f"{'sí' if row['json_valid'] else 'no'} | "
                f"{'sí' if row['fields_ok'] else 'no'} | {row['n_ops']} | {err} |"
            )
        lines.append("")
    if unavailable:
        lines.extend(
            [
                "## Proveedores no configurados",
                "",
                "Sin API key en el entorno, no se ejecutaron: " + ", ".join(unavailable) + ".",
                "",
            ]
        )
    lines.extend(
        [
            "## Reproducir",
            "",
            "```bash",
            "backend/.venv/bin/python scripts/bench_ai.py",
            "```",
            "",
            "Configura `AI_PROVIDER` y la key correspondiente (`GEMINI_API_KEY`, "
            "`NVIDIA_API_KEY`, `INFERWAY_API_KEY`, `GROQ_API_KEY`) para incluir un proveedor.",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    activities = _load_activities()
    providers = ["gemini", "nvidia", "inferway", "groq", "offline"]
    results: dict[str, list[dict]] = {}
    unavailable: list[str] = []
    for name in providers:
        if not _configured(name):
            unavailable.append(name)
            continue
        results[name] = _evaluate_provider(name, activities)
    output = _render(results, unavailable)
    out_path = ROOT / "docs" / "ai-benchmark.md"
    out_path.write_text(output, encoding="utf-8")
    print(f"wrote {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
