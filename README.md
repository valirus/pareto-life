# pareto·life

**Planificador de tiempo que arma un horario realista de dos semanas y lo reajusta cuando surge un imprevisto.**

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon-4169E1?logo=postgresql&logoColor=white)

## El problema

Repartir la semana entre estudio, descanso, proyectos y tiempo personal implica renunciar a algo. pareto·life muestra esas renuncias: propone planes distintos, genera el calendario y compara qué cambia cuando ocurre un imprevisto.

## Funciones

- **Planes para elegir:** opciones calculadas sobre una frontera de Pareto según tus prioridades.
- **Calendario de 14 días:** mueve, alarga o quita actividades; lo que choca se desplaza.
- **Siempre un horario:** si no hay solución exacta, acomoda en los huecos libres y avisa lo que no entró.
- **Plan B:** reporta un imprevisto y revisa qué se sacrifica.
- **Asistente:** pide cambios en lenguaje natural, como mover todo el horario, y confírmalos antes de aplicarlos.
- **Aprendizaje de energía:** registros rápidos que ajustan cuándo conviene cada tarea.
- **Exportación:** calendario `.ics` para Google Calendar, Outlook o Apple Calendar.

## Decisión de diseño principal

El modelo de lenguaje **no calcula horarios**. Traduce el pedido a cambios estructurados y validados; los cálculos los hacen algoritmos en Python.

```mermaid
flowchart LR
    U[Persona] --> W[React + TypeScript]
    W --> A[API FastAPI]
    A --> L[Gemini u otro modo de IA]
    L -->|cambios validados| A
    A --> O[Optimizadores: OR-Tools, SciPy, NSGA-II]
    A --> D[(PostgreSQL / SQLite)]
```

## Tecnologías

| Capa | Herramientas |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, React Router |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, Pydantic 2 |
| Optimización | OR-Tools CP-SAT, SciPy HiGHS, NSGA-II |
| IA | Gemini, con modo sin conexión como respaldo |
| Seguridad | JWT, Argon2, datos aislados por usuario |
| Despliegue | Docker, Render, Neon |

## Ejecutar en local

Requisitos: Python 3.12 o superior y Node.js.

```bash
git clone https://github.com/valirus/pareto-life.git
cd pareto-life
cp .env.example .env   # usa AI_PROVIDER=offline si no tienes clave
```

Backend:

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Frontend, en otra terminal:

```bash
cd frontend
npm ci
npm run dev
```

Abre <http://localhost:5173>.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `APP_ENV` | `development`, `test` o `production` |
| `DATABASE_URL` | SQLite en local o PostgreSQL en producción |
| `SECRET_KEY` | Obligatoria en producción, mínimo 32 caracteres |
| `CORS_ORIGINS` | URL del frontend, sin `/` final |
| `AI_PROVIDER` | `gemini`, `offline`, `nvidia`, `inferway` o `groq` |
| `GEMINI_API_KEY` | Clave de Gemini |
| `VITE_API_URL` | URL de la API al compilar el frontend |

## Pruebas

```bash
(cd backend && APP_ENV=test python -m pytest -q)
(cd frontend && npm run build)
```

## Despliegue

El archivo `render.yaml` define la API (Docker) y el sitio estático. La base de datos se crea en Neon y se conecta mediante `DATABASE_URL`. Las claves se configuran en el panel de Render, nunca en el repositorio.

## Limitaciones y próximos pasos

- Recuperación de contraseña y límite de registros.
- Recalcular (Plan B o asistente) puede deshacer cambios manuales en bloques sin completar.
- Aviso de privacidad. Con un proveedor de IA externo, los mensajes del asistente se envían a ese servicio.
- Pruebas de usabilidad con personas nuevas.

## Autor

**Valentino Gamboa** · Sistemas de Información, UTEC (Perú) · [@valirus](https://github.com/valirus)
