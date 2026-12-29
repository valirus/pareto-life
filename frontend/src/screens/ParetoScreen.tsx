import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type { Activity, ParetoOut, ParetoSolution, Sprint } from "../api/types";
import ParetoChart, { AXIS_LABELS } from "../components/ParetoChart";

function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function defaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Lima";
  } catch {
    return "America/Lima";
  }
}

function formatHours(min: number): string {
  const h = min / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

function labelOption(sol: ParetoSolution, idx: number, all: ParetoSolution[]): string {
  if (all.length === 1) return "Plan recomendado";
  const max0 = Math.max(...all.map((s) => s.axis_scores[0] ?? 0));
  const max1 = Math.max(...all.map((s) => s.axis_scores[1] ?? 0));
  const max2 = Math.max(...all.map((s) => s.axis_scores[2] ?? 0));
  if ((sol.axis_scores[0] ?? 0) >= max0 - 1e-6) return "Más enfoque";
  if ((sol.axis_scores[1] ?? 0) >= max1 - 1e-6) return "Más salud";
  if ((sol.axis_scores[2] ?? 0) >= max2 - 1e-6) return "Más tiempo libre";
  return `Equilibrado ${idx + 1}`;
}

export default function ParetoScreen() {
  const navigate = useNavigate();
  const [activities, setActivities] = useState<Activity[]>([]);
  const [result, setResult] = useState<ParetoOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [startDate, setStartDate] = useState(todayIso);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [acts, pareto] = await Promise.all([
        apiRequest<Activity[]>("/api/activities"),
        apiRequest<ParetoOut>("/api/optimize/pareto", {
          method: "POST",
          body: { solver: "milp" },
        }),
      ]);
      setActivities(acts);
      setResult(pareto);
      // Preselecciona un punto intermedio (equilibrado) si hay varios
      setSelectedIdx(Math.floor((pareto.solutions.length - 1) / 2));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const actById = useMemo(() => new Map(activities.map((a) => [a.id, a])), [activities]);
  const solutions: ParetoSolution[] = result?.solutions ?? [];
  const safeIdx = solutions.length > 0 ? Math.min(selectedIdx, solutions.length - 1) : 0;
  const selected = solutions[safeIdx] ?? null;

  const allocRows = useMemo(() => {
    if (!selected) return [];
    return Object.entries(selected.allocations)
      .map(([id, mins]) => {
        const act = actById.get(Number(id));
        return {
          id: Number(id),
          name: act?.name ?? `Actividad ${id}`,
          color: act?.pillar_color ?? "#5a574b",
          mins,
        };
      })
      .sort((a, b) => b.mins - a.mins || a.name.localeCompare(b.name));
  }, [selected, actById]);

  const totalAlloc = allocRows.reduce((sum, row) => sum + row.mins, 0);

  const createSprint = async () => {
    if (!selected) return;
    setActionError(null);
    setCreating(true);
    try {
      const created = await apiRequest<Sprint>("/api/sprints", {
        method: "POST",
        body: {
          start_date: startDate,
          timezone: defaultTimezone(),
          pareto_solution: selected,
        },
      });
      navigate(`/sprint?sprint=${created.id}`);
    } catch (err) {
      setActionError(errorMessage(err));
      setCreating(false);
    }
  };

  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <h1>Elige cómo repartir tus 2 semanas</h1>
          <p className="lede">
            Escoge el balance que mejor se adapte a tu semana actual y genera tu calendario.
          </p>
        </div>
        <button type="button" className="btn btn--ghost" disabled={loading} onClick={() => void load()}>
          {loading ? "Calculando…" : "Recalcular"}
        </button>
      </div>

      {loading && (
        <div style={{ marginTop: 24 }}>
          <div className="skeleton" style={{ height: 140, marginBottom: 16 }} />
          <div className="skeleton" style={{ height: 220 }} />
        </div>
      )}

      {!loading && error && (
        <div className="notice notice--error" style={{ marginTop: 24 }}>
          {error}
        </div>
      )}

      {!loading && !error && solutions.length === 0 && (
        <div className="empty" style={{ marginTop: 24 }}>
          <h3>No se pudo armar un plan</h3>
          <p className="muted">
            Revisa tus actividades: asegúrate de tener al menos una activa y horas razonables.
          </p>
        </div>
      )}

      {!loading && !error && selected && (
        <div className="simple-plan-layout">
          <div>
            <div className="plan-cards" role="radiogroup" aria-label="Opciones de plan">
              {solutions.map((sol, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`plan-card${idx === safeIdx ? " active" : ""}`}
                  aria-pressed={idx === safeIdx}
                  onClick={() => setSelectedIdx(idx)}
                >
                  <div className="plan-card__title">{labelOption(sol, idx, solutions)}</div>
                  <div className="plan-card__bars">
                    {AXIS_LABELS.map((lbl, axisIdx) => {
                      const maxAxis = Math.max(
                        1,
                        ...solutions.map((s) => s.axis_scores[axisIdx] ?? 0),
                      );
                      const pct = Math.round(((sol.axis_scores[axisIdx] ?? 0) / maxAxis) * 100);
                      return (
                        <div key={lbl} className="mini-axis">
                          <span>{lbl.split("/")[0]}</span>
                          <div className="mini-axis__track">
                            <div style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </button>
              ))}
            </div>

            <details className="simple-advanced" style={{ marginTop: 20 }}>
              <summary>Ver gráfico de frontera de Pareto</summary>
              <div style={{ paddingTop: 12 }}>
                <ParetoChart
                  solutions={solutions}
                  selected={safeIdx}
                  onSelect={setSelectedIdx}
                  xAxis={0}
                  yAxis={1}
                />
              </div>
            </details>
          </div>

          <aside className="selected-panel">
            <div className="alloc-head">
              <strong>Horas por semana</strong>
              <span className="muted">{formatHours(totalAlloc)} total</span>
            </div>
            <ul className="alloc-list" style={{ marginTop: 12 }}>
              {allocRows.map((row) => (
                <li
                  key={row.id}
                  className={row.mins === 0 ? "alloc-row alloc-row--zero" : "alloc-row"}
                >
                  <span className="pillar-dot" style={{ background: row.color }} aria-hidden="true" />
                  <span className="alloc-row__name">{row.name}</span>
                  <span className="num">{formatHours(row.mins)}</span>
                </li>
              ))}
            </ul>

            <div className="panel-rule" />

            <div className="create-sprint">
              <div className="field">
                <label htmlFor="sprint-start">Empieza el</label>
                <input
                  id="sprint-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn btn--primary"
                disabled={creating}
                onClick={() => void createSprint()}
              >
                {creating ? "Generando calendario…" : "Crear calendario"}
              </button>
              {actionError && (
                <div className="notice notice--error" role="alert">
                  {actionError}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
