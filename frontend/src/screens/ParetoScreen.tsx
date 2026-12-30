import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type { Activity, ParetoOut, ParetoSolution, Sprint } from "../api/types";
import HoursRadarChart from "../components/HoursRadarChart";

interface CuratedPlan {
  key: string;
  tag: string;
  title: string;
  description: string;
  highlight: string;
  solution: ParetoSolution;
  isReference: boolean;
}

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
  const h = Math.round((min / 60) * 10) / 10;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

function formatSignedDelta(deltaMin: number): string | null {
  const rounded = Math.round(deltaMin);
  if (Math.abs(rounded) < 15) return null;
  const sign = rounded > 0 ? "+" : "−";
  return `${sign}${formatHours(Math.abs(rounded))}`;
}

function buildPlans(base: ParetoSolution | undefined, activities: Activity[]): CuratedPlan[] {
  if (!base) return [];
  const fixed = (a: Activity) => /dorm|comer/i.test(a.name);
  const make = (pick: (a: Activity) => number) => {
    const list = activities.filter((a) => String(a.id) in base.allocations);
    const alloc: Record<string, number> = {};
    for (const a of list)
      alloc[String(a.id)] = Math.round(Math.min(pick(a), a.max_min_week) / 15) * 15;
    let excess = Object.values(alloc).reduce((x, y) => x + y, 0) - 8400;
    for (const a of [...list].sort((x, y) => x.priority - y.priority)) {
      if (excess <= 0) break;
      const cut = Math.max(0, Math.min(excess, alloc[String(a.id)] - a.min_min_week));
      alloc[String(a.id)] -= cut;
      excess -= cut;
    }
    return { ...base, allocations: alloc };
  };
  const plans: CuratedPlan[] = [
    { key: "balanced", tag: "Recomendado", title: "Tus metas", isReference: true,
      description: "Las horas que tú pediste para cada actividad.",
      highlight: "Sin inflar ninguna actividad",
      solution: make((a) => a.target_min_week) },
    { key: "focus", tag: "Enfoque", title: "Más avance", isReference: false,
      description: "Un poco más en lo que marcaste como importante.",
      highlight: "Más horas en prioridad alta",
      solution: make((a) => !fixed(a) && a.priority >= 4
        ? (a.target_min_week + a.max_min_week) / 2 : a.target_min_week) },
    { key: "light", tag: "Ligero", title: "Semana tranquila", isReference: false,
      description: "Menos carga sin bajar de tus mínimos.",
      highlight: "Más tiempo libre",
      solution: make((a) => fixed(a) ? a.target_min_week : (a.min_min_week + a.target_min_week) / 2) },
  ];
  const seen = new Set<string>();
  return plans.filter((p) => {
    const k = JSON.stringify(p.solution.allocations);
    return !seen.has(k) && seen.add(k);
  });
}

export default function ParetoScreen() {
  const navigate = useNavigate();
  const [activities, setActivities] = useState<Activity[]>([]);
  const [result, setResult] = useState<ParetoOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>("balanced");
  const solver = "milp" as const;
  const [startDate, setStartDate] = useState(todayIso);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = async (solverChoice: "milp" | "cpsat" = solver) => {
    setLoading(true);
    setError(null);
    try {
      const [acts, pareto] = await Promise.all([
        apiRequest<Activity[]>("/api/activities"),
        apiRequest<ParetoOut>("/api/optimize/pareto", {
          method: "POST",
          body: { solver: solverChoice },
        }),
      ]);
      setActivities(acts);
      setResult(pareto);
      setSelectedKey("balanced");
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
  const curatedPlans = useMemo(
    () => buildPlans(result?.solutions?.[0], activities),
    [result, activities],
  );

  const referencePlan = curatedPlans[0] ?? null;
  const selectedPlan =
    curatedPlans.find((p) => p.key === selectedKey) ?? curatedPlans[0] ?? null;

  const allocRows = useMemo(() => {
    if (!selectedPlan || !referencePlan) return [];
    const comparingToTarget = selectedPlan.key === referencePlan.key;
    return Object.entries(selectedPlan.solution.allocations)
      .map(([id, mins]) => {
        const act = actById.get(Number(id));
        const refMin = comparingToTarget
          ? act?.target_min_week ?? mins
          : referencePlan.solution.allocations[id] ?? mins;
        return {
          id: Number(id),
          name: act?.name ?? `Actividad ${id}`,
          color: act?.pillar_color ?? "#5a574b",
          mins,
          deltaMin: mins - refMin,
        };
      })
      .sort((a, b) => b.mins - a.mins || a.name.localeCompare(b.name));
  }, [selectedPlan, referencePlan, actById]);

  const totalAlloc = allocRows.reduce((sum, row) => sum + row.mins, 0);

  const createSprint = async () => {
    if (!selectedPlan) return;
    setActionError(null);
    setCreating(true);
    try {
      const created = await apiRequest<Sprint>("/api/sprints", {
        method: "POST",
        body: {
          start_date: startDate,
          timezone: defaultTimezone(),
          pareto_solution: selectedPlan.solution,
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
          <h1>Elige tu plan</h1>
          <p className="lede">
            Compara estas {curatedPlans.length > 0 ? curatedPlans.length : ""} opciones bien
            diferenciadas, revisa qué área desarrolla más cada una y genera tu calendario.
          </p>
        </div>
      </div>

      {loading && (
        <div style={{ marginTop: 24 }}>
          <div className="skeleton" style={{ height: 150, marginBottom: 16 }} />
          <div className="skeleton" style={{ height: 280 }} />
        </div>
      )}

      {!loading && error && (
        <div className="notice notice--error" style={{ marginTop: 24 }}>
          {error}
        </div>
      )}

      {!loading && !error && curatedPlans.length === 0 && (
        <div className="empty" style={{ marginTop: 24 }}>
          <h3>Aún no hay suficientes actividades</h3>
          <p className="muted">
            Agrega al menos una actividad activa con sus horas semanales para armar opciones de
            horario.
          </p>
          <Link to="/actividades" className="btn btn--primary">
            Ir a Actividades →
          </Link>
        </div>
      )}

      {!loading && !error && selectedPlan && (
        <div className="simple-plan-layout">
          <div className="plan-main">
            <div className="plan-choices" role="radiogroup" aria-label="Opciones de plan">
              {curatedPlans.map((plan) => {
                const active = plan.key === selectedPlan.key;
                return (
                  <button
                    key={plan.key}
                    type="button"
                    className={`plan-choice${active ? " active" : ""}`}
                    aria-pressed={active}
                    onClick={() => setSelectedKey(plan.key)}
                  >
                    <div className="plan-choice__top">
                      <span className={`badge ${active ? "badge--accent" : "badge--neutral"}`}>
                        {plan.tag}
                      </span>
                    </div>
                    <div className="plan-choice__title">{plan.title}</div>
                    <p className="plan-choice__desc">{plan.description}</p>
                    <div className="plan-choice__diff">{plan.highlight}</div>
                  </button>
                );
              })}
            </div>

            <HoursRadarChart solution={selectedPlan.solution} activities={activities} />

          </div>

          <aside className="selected-panel">
            <div className="alloc-head">
              <div>
                <strong>{selectedPlan.title}</strong>
                <div className="muted" style={{ fontSize: "var(--text-xs)", marginTop: 2 }}>
                  Horas por semana ·{" "}
                  {selectedPlan.isReference
                    ? "comparado con tu meta"
                    : "cambios frente a Equilibrio total"}
                </div>
              </div>
              <span className="muted mono">{formatHours(totalAlloc)}</span>
            </div>

            <ul className="alloc-list" style={{ marginTop: 14 }}>
              {allocRows.map((row) => {
                const deltaText = formatSignedDelta(row.deltaMin);
                return (
                  <li
                    key={row.id}
                    className={row.mins === 0 ? "alloc-row alloc-row--zero" : "alloc-row"}
                  >
                    <span
                      className="pillar-dot"
                      style={{ background: row.color }}
                      aria-hidden="true"
                    />
                    <span className="alloc-row__name">{row.name}</span>
                    <span className="alloc-row__right">
                      {deltaText && (
                        <span
                          className={`alloc-delta ${
                            row.deltaMin > 0 ? "alloc-delta--up" : "alloc-delta--down"
                          }`}
                        >
                          {deltaText}
                        </span>
                      )}
                      <span className="num">{formatHours(row.mins)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>

            <div className="panel-rule" />

            <div className="create-sprint">
              <div className="field">
                <label htmlFor="sprint-start">Fecha de inicio</label>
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
                {creating ? "Generando calendario…" : "Generar calendario"}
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
