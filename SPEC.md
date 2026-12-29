# pareto-life — Especificación E2E v1

## Objetivo
Aplicación web multiusuario (Valentino y su primo, cuentas y persistencia aisladas) para optimización matemática de tiempo en horizontes de **2 semanas (14 días = 20,160 min)** con frontera de Pareto, re-optimización ante imprevistos («qué sacrificar»), entregables flexibles, exportación `.ics` a calendario, capa de IA conversacional y benchmarks reproducibles (solvers + modelos IA).

## 1. Backend (`backend/`, FastAPI + SQLAlchemy + Alembic)
- **BD dual:** `DATABASE_URL` (SQLite por defecto en local `data/app.db`, PostgreSQL en producción). Migraciones Alembic desde el inicio.
- **Auth:** Registro, login, logout, `/api/auth/me`. Hashing `bcrypt`/`argon2`, JWT HS256 con expiración. `SECRET_KEY` obligatoria en `APP_ENV=production`; en dev genera secreto o lee `.env`. Zero hardcoded prod secret.
- **Modelos por usuario (`user_id` obligatorio en cada tabla):**
  - `users`, `pillars` (personalizables por usuario), `activities` (`name, pillar, min_min_week, target_min_week, max_min_week, priority 1..5, kind, energy, chunk_min, chunk_max, fixed_slots JSON`), `overhead_buffer` (`buffer_pct`, ej. 10%, + `fixed_overhead_min_week` para higiene/traslados/cocina).
  - `sprints` (horizonte 14 días, `start_date`, `timezone` default `America/Lima`, estado `active|archived`, `pareto_choice_json`, `blocks_json`, `deliverables_json`, `parent_sprint_id` para Plan A vs Plan B).
  - `chat_messages` (historial conversacional por usuario/sprint).
- **Seed de 1 clic:** botón/endpoint `POST /api/seed/primo` que carga `data/primo_seed.json` (10,025 min/sem, alerta visual inmediata de solo 55 min/sem libres) y opción de plantilla vacía/personalizable para Valentino (`Investigación / Código / Salud / Estudio / Ocio`).
- **Motor Matemático (`backend/app/optimizer/`):**
  1. **Utilidad cóncava por tramos** (piecewise-linear: alta utilidad marginal debajo de `min`, decreciente hasta `target`, mínima de `target` a `max`) para evitar soluciones de esquina.
  2. **Generador de Frontera de Pareto (14 días):** $\epsilon$-constraint exacto con `scipy.optimize.milp` (HiGHS) y/o `ortools` CP-SAT produciendo 12–25 soluciones no dominadas entre pilares clave (agrupados en 3 ejes configurables, ej. Propósito/Formación vs Salud/Recuperación vs Hobbies/Ocio/Social) + métricas de viabilidad e infactibilidad explicada.
  3. **Benchmark de algoritmos (`GET /api/optimize/benchmark`):** compara `epsilon-constraint` (exacto) vs `weighted-sum` vs `nsga2` (implementación evolutiva pura Python, semilla fija) reportando: soluciones no dominadas, spread/hipervolumen aproximado 2D/3D, factibilidad y runtime en ms.
  4. **Generador de bloques de 2 semanas (OR-Tools CP-SAT):** ubica bloques flexibles y anclas en los 14 días respetando `chunk_min/chunk_max`, ventanas de sueño/comidas, energía (mañana/tarde/noche), no saturación diaria y reserva explícita del `buffer_pct`. Emite **entregables flexibles** (cuotas semanales/quincenales que puedes mover sin culpa).
  5. **Re-optimización de crisis / Diff («Qué debo sacrificar»):** `POST /api/sprints/{id}/reoptimize` recibe restricciones temporales (ej. horas perdidas o evento urgente), genera un Plan B y devuelve tabla exacta de deltas (`activity, plan_a_min, plan_b_min, delta_min, pct_target, utility_loss`).
- **Exportación:**
  - `GET /api/sprints/{id}/export.ics`: RFC 5545 válido (`VTIMEZONE America/Lima`, `VEVENT` con categorías, resumen, descripción y `VALARM`).
  - `GET /api/sprints/{id}/export.csv` y `.json`.
- **Capa IA conversacional (`backend/app/ai/`):**
  - Adaptador configurable por env (`AI_PROVIDER=gemini|nvidia|inferway|groq|offline`). Usa `httpx`, timeout estricto y **siempre valida la salida contra un esquema Pydantic `ConstraintPatch`**.
  - **El LLM jamás asigna los minutos finales:** solo propone cambios estructurados de restricciones/prioridades/eventos urgentes, explica la vista previa y espera confirmación explícita del usuario para re-optimizar.
  - Fallback `offline` determinista por regex/reglas en español si falta API key o falla la red (la app sigue siendo 100% funcional sin key).
- **Script de benchmark IA (`scripts/bench_ai.py`):** evalúa los proveedores disponibles con 5 prompts reales en español (JSON válido, campos correctos, latencia ms, tokens) y guarda reporte en `docs/ai-benchmark.md`.

## 2. Frontend (`frontend/`, React 19 + TS + Vite + Recharts)
- Estética editorial limpia (tipografía con jerarquía clara, paleta sobria tipo papel/tinta o pizarra cálida, sin "AI smell" ni tarjetas genéricas repetidas), responsive real en `1440×900` y `390×844` sin scroll horizontal.
- Pantallas/tabs principales:
  1. **Auth** (Login / Registro limpio).
  2. **Objetivos & Capacidad** (editor de actividades con bandas `min / meta / max`, prioridad 1–5, pilar, energía, colchón de vida % y **medidor de saturación en tiempo real**: alerta roja cuando `total > capacidad_util`). Botón *Cargar ejemplo Primo* y *Plantilla Valentino*.
  3. **Frontera de Pareto** (gráfico interactivo scatter/trade-off en Recharts + selector de punto óptimo + vista de **Sacrificios Plan A vs Plan B** + panel colapsable de **Benchmark de Solvers**).
  4. **Sprint de 2 Semanas** (calendario flexible de 14 días agrupado Semana 1 / Semana 2 + checklist de entregables/cuotas + progreso real + botón descargar `.ics` / CSV).
  5. **Asistente IA de Re-planificación** (chat contextual que muestra el *patch* JSON legible propuesto, botón *Simular Plan B / Ver sacrificios* y *Aplicar*). Indicador visible del proveedor activo (Gemini / NVIDIA / Inferway / Groq / Offline).

## 3. Verificación Obligatoria
- `backend`: `pytest` cubriendo (a) suma exacta de `primo_seed.json` = 10,025 min/sem y detección de saturación (55 min libres), (b) no dominancia matemática de la frontera de Pareto, (c) invariantes de capacidad y `buffer_pct`, (d) cálculo exacto de diff/sacrificios, (e) validez RFC 5545 del `.ics`, (f) **aislamiento negativo multiusuario** (User B no accede a sprints/actividades/export de User A), (g) parseo/fallback del adaptador IA (mocked) y migración Alembic limpia.
- `frontend`: `npx tsc --noEmit` + `npm run build` limpios.
- E2E (`scripts/verify_e2e.mjs` con Playwright): registro de 2 usuarios, seed Primo, cálculo de Pareto, generación de sprint 14 días, re-optimización urgente (diff), descarga `.ics`, capturas `1440×900` y `390×844`, 0 errores de consola y 0 overflow horizontal.
- `README.md` + `render.yaml` / `Dockerfile` backend + instrucciones de deploy gratis ($0).
