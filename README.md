# pareto-life

Aplicación web multiusuario para optimización matemática del tiempo en horizontes de **2 semanas (14 días = 20,160 min)** con frontera de Pareto, re-optimización ante imprevistos (diff Plan A vs Plan B), entregables flexibles, exportación `.ics` y asistente IA `ConstraintPatch`.

El LLM **nunca calcula horas**: los solvers deterministas en Python (OR-Tools CP-SAT, SciPy HiGHS y NSGA-II) generan la frontera de Pareto, el calendario de 14 días y los sacrificios.

## Stack

- **Backend (`backend/`):** Python 3.12+, FastAPI, SQLAlchemy 2, Alembic, Pydantic v2, PyJWT, argon2-cffi, OR-Tools, SciPy, NumPy, `icalendar`, `psycopg[binary]`.
- **Frontend (`frontend/`):** React 19, TypeScript, Vite 6, React Router 7, Recharts 2.
- **BD dual:** SQLite local (`data/app.db`) y PostgreSQL en producción (`postgres://` y `postgresql://` se normalizan a `postgresql+psycopg://`).

## Desarrollo local

Desde la raíz del repo:

- Copia `.env.example` a `.env`. Si no vas a configurar API key, cambia `AI_PROVIDER=gemini` a `AI_PROVIDER=offline`.
- **Backend** (entra primero a `backend/`):
  - `cd backend && python3.12 -m venv .venv && source .venv/bin/activate`
  - `pip install -e ".[dev]"`
  - `alembic upgrade head`
  - `uvicorn app.main:app --reload --port 8000`
- **Frontend** (entra a `frontend/`):
  - `cd frontend && npm ci && npm run dev`

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `APP_ENV` | `development`, `test` o `production` |
| `DATABASE_URL` | `sqlite:///./data/app.db` en local o URL PostgreSQL en producción |
| `SECRET_KEY` | Obligatoria (mínimo 32 caracteres) cuando `APP_ENV=production` |
| `CORS_ORIGINS` | Orígenes permitidos separados por comas (sin `/` final) |
| `AI_PROVIDER` | `offline` (default runtime), `gemini`, `nvidia`, `inferway` o `groq` |
| `GEMINI_API_KEY` / `NVIDIA_API_KEY` / `INFERWAY_API_KEY` / `GROQ_API_KEY` | Opcionales según el proveedor |
| `VITE_API_URL` | URL base del backend al compilar el frontend (vacío en dev con proxy Vite) |

## Verificación

- `cd backend && .venv/bin/python -m pytest -q` (44/44 OK)
- `cd frontend && npx tsc --noEmit && npm run build`
- `node scripts/verify_e2e.mjs` (46/46 OK, 0 errores de consola y 0 overflow en 1440x900 y 390x844)

## Deploy gratis ($0)

1. Crea un repo vacío en GitHub y sube `main` (`git remote add origin ... && git push -u origin main`).
2. En Render crea un **Blueprint** apuntando al repo (`render.yaml`):
   - `pareto-life-api` (Docker, `./Dockerfile`, `/health`, `APP_ENV=production`, `AI_PROVIDER=offline`, `SECRET_KEY` autogenerada).
   - `pareto-life-db` (PostgreSQL gratuito).
   - `pareto-life-web` (Static Site, `frontend/dist`, rewrite SPA).
3. Completa sin `/` final:
   - `CORS_ORIGINS` en `pareto-life-api` con la URL del frontend.
   - `VITE_API_URL` en `pareto-life-web` con la URL del backend y relanza el build.

## Seguridad

- No subas `.env`, `*.db` ni API keys (protegidos por `.gitignore` y `.dockerignore`).
- Todas las consultas de datos filtran por `current_user.id`.
