# AI Benchmark — pareto-life

5 prompts reales en español contra el perfil Primo (11 actividades, 10,025 min/sem).

- Proveedores evaluados: solo tiers gratuitos; sin API key ⇒ no se llama.
- `tokens_est` = caracteres de respuesta / 4 (estimación sin tokenizer adicional).
- `json_valid` / `fields_ok` = la respuesta pasa `parse_patch_text` + Pydantic `ConstraintPatch` (sin reintento en este benchmark).
- El proveedor `offline` es determinista, latencia ~0 ms y costo $0.

## inferway

| prompt | latencia ms | tokens_est | JSON válido | campos OK | ops | error |
|---|---:|---:|---|---|---:|---|
| Necesito más descanso esta semana | 8965.3 | 0 | no | no | 0 | The read operation timed out |
| No puedo con Hobby Guitarra, quiero reducirla | 8180.5 | 221 | no | no | 0 | — |
| Quita Ocio por ahora | 8909.0 | 0 | no | no | 0 | The read operation timed out |
| Olvidé un trámite urgente mañana de 10 a 12 | 9007.0 | 0 | no | no | 0 | The read operation timed out |
| Prioriza Voluntariado | 8739.6 | 0 | no | no | 0 | The read operation timed out |

## groq

| prompt | latencia ms | tokens_est | JSON válido | campos OK | ops | error |
|---|---:|---:|---|---|---:|---|
| Necesito más descanso esta semana | 1085.9 | 95 | no | no | 0 | — |
| No puedo con Hobby Guitarra, quiero reducirla | 1474.8 | 109 | no | no | 0 | — |
| Quita Ocio por ahora | 1662.6 | 63 | sí | sí | 1 | — |
| Olvidé un trámite urgente mañana de 10 a 12 | 1604.5 | 95 | sí | sí | 1 | — |
| Prioriza Voluntariado | 1191.6 | 86 | no | no | 0 | — |

## offline

| prompt | latencia ms | tokens_est | JSON válido | campos OK | ops | error |
|---|---:|---:|---|---|---:|---|
| Necesito más descanso esta semana | 0.3 | 73 | sí | sí | 1 | — |
| No puedo con Hobby Guitarra, quiero reducirla | 0.2 | 80 | sí | sí | 1 | — |
| Quita Ocio por ahora | 0.1 | 57 | sí | sí | 1 | — |
| Olvidé un trámite urgente mañana de 10 a 12 | 0.6 | 98 | sí | sí | 1 | — |
| Prioriza Voluntariado | 0.2 | 76 | sí | sí | 1 | — |

## Proveedores no configurados

Sin API key en el entorno, no se ejecutaron: gemini, nvidia.

## Reproducir

```bash
backend/.venv/bin/python scripts/bench_ai.py
```

Configura `AI_PROVIDER` y la key correspondiente (`GEMINI_API_KEY`, `NVIDIA_API_KEY`, `INFERWAY_API_KEY`, `GROQ_API_KEY`) para incluir un proveedor.
