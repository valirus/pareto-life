import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type { Activity, ParetoOut, ParetoSolution, Sprint } from "../api/types";
import BenchmarkPanel from "../components/BenchmarkPanel";
import ParetoChart, { AXIS_LABELS } from "../components/ParetoChart";
import {
  formatHours,
  formatHoursPerDay,
  formatHoursPerWeek,
  formatNumber,
} from "../lib/format";

type Solver = "milp" | "cpsat";

const AXIS_COLORS = ["#9A3412", "#2F6F4E", "#2B547E"] as const;

interface RecommendedCard {
  key: "balanced" | "purpose" | "rest";
  index: number;
  title: string;
  badge: string;
  description: string;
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

function axisForPillar(pillarName?: string | null): 0 | 1 | 2 {
  const normalized = (pillarName ?? "").trim().toLowerCase();
  if (
    normalized === "propósito" ||
    normalized === "proposito" ||
    normalized === "formación" ||
    normalized === "formacion" ||
    normalized === "investigación" ||
    normalized === "investigacion" ||
    normalized === "estudio"
  ) {
    return 0;
  }
  if (normalized === "salud") {
    return 1;
  }
  return 2;
}

function pickRecommendedPlans(solutions: ParetoSolution[]): RecommendedCard[] {
  if (solutions.length === 0) return [];

  const dims = 3;
  const mins = [Infinity, Infinity, Infinity];
  const maxs = [-Infinity, -Infinity, -Infinity];
  for (const sol of solutions) {
    for (let d = 0; d < dims; d++) {
      const v = sol.axis_scores[d] ?? 0;
      if (v < mins[d]) mins[d] = v;
      if (v > maxs[d]) maxs[d] = v;
    }
  }

  const norm = (sol: ParetoSolution, d: number): number => {
    const span = maxs[d] - mins[d];
    if (span <= 1e-6) return 1;
    return ((sol.axis_scores[d] ?? 0) - mins[d]) / span;
  };

  // 1) Equilibrado: punto más cercano al ideal (1, 1, 1)
  let balancedIdx = 0;
  let bestDist = Infinity;
  solutions.forEach((sol, idx) => {
    const d0 = 1 - norm(sol, 0);
    const d1 = 1 - norm(sol, 1);
    const d2 = 1 - norm(sol, 2);
    const dist = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
    if (dist < bestDist) {
      bestDist = dist;
      balancedIdx = idx;
    }
  });

  const used = new Set<number>([balancedIdx]);
  const cards: RecommendedCard[] = [
    {
      key: "balanced",
      index: balancedIdx,
      title: "Equilibrado",
      badge: "Recomendado",
      description: "Buen balance entre tus metas, tu descanso y tu tiempo personal.",
    },
  ];

  // 2) Más propósito y estudio
  let purposeIdx = -1;
  let bestPurpose = -Infinity;
  solutions.forEach((sol, idx) => {
    if (used.has(idx) && solutions.length > 1) return;
    const score = norm(sol, 0) * 1.0 + norm(sol, 1) * 0.15;
    if (score > bestPurpose) {
      bestPurpose = score;
      purposeIdx = idx;
    }
  });
  if (purposeIdx !== -1) {
    used.add(purposeIdx);
    cards.push({
      key: "purpose",
      index: purposeIdx,
      title: "Más propósito y estudio",
      badge: "Enfoque",
      description: "Prioriza tus actividades clave de propósito y formación esta semana.",
    });
  }

  // 3) Más descanso y salud
  let restIdx = -1;
  let bestRest = -Infinity;
  solutions.forEach((sol, idx) => {
    if (used.has(idx) && solutions.length > 2) return;
    const score = norm(sol, 1) * 0.7 + norm(sol, 2) * 0.3;
    if (score > bestRest) {
      bestRest = score;
      restIdx = idx;
    }
  });
  if (restIdx !== -1) {
    used.add(restIdx);
    cards.push({
      key: "rest",
      index: restIdx,
      title: "Más descanso y salud",
      badge: "Recuperación",
      description: "Protege mejor tus horas de sueño, salud y espacio para desconectar.",
    });
  }

  return cards;
}

export default function ParetoScreen() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [solver, setSolver] = useState<Solver>("milp");
  const [result, setResult] = useState<ParetoOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [xAxis, setXAxis] = useState(0);
  const [yAxis, setYAxis] = useState(1);
  const [startDate, setStartDate] = useState(todayIso);
  const [timezone, setTimezone] = useState(defaultTimezone);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [createdSprint, setCreatedSprint] = useState<Sprint | null>(null);
  const [showAllOptions, setShowAllOptions] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const loadPareto = async (selectedSolver: Solver) => {
    setLoading(true);
    setError(null);
    try {
      const [acts, pareto] = await Promise.all([
        apiRequest<Activity[]>("/api/activities"),
        apiRequest<ParetoOut>("/api/optimize/pareto", {
          method: "POST",
          body: { solver: selectedSolver },
        }),
      ]);
      setActivities(acts);
      setResult(pareto);
      const recs = pickRecommendedPlans(pareto.solutions);
      setSelectedIdx(recs[0]?.index ?? 0);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPareto("milp");
  }, []);

  const actById = useMemo(() => new Map(activities.map((a) => [a.id, a])), [activities]);

  const solutions: ParetoSolution[] = result?.solutions ?? [];

  const recommendedCards = useMemo(() => pickRecommendedPlans(solutions), [solutions]);

  const axisMinutesBySolution = useMemo(() => {
    return solutions.map((sol) => {
      const totals = [0, 0, 0];
      for (const [idStr, mins] of Object.entries(sol.allocations)) {
        const act = actById.get(Number(idStr));
        const axis = axisForPillar(act?.pillar_name);
        totals[axis] += mins;
      }
      return totals;
    });
  }, [solutions, actById]);

  const maxMinutesByAxis = useMemo(() => {
    const maxes = [60, 60, 60];
    for (const row of axisMinutesBySolution) {
      for (let i = 0; i < 3; i++) {
        if (row[i] > maxes[i]) maxes[i] = row[i];
      }
    }
    return maxes;
  }, [axisMinutesBySolution]);

  const safeIdx = solutions.length > 0 ? Math.min(selectedIdx, solutions.length - 1) : 0;
  const selected: ParetoSolution | null = solutions[safeIdx] ?? null;

  const selectedPreset = recommendedCards.find((card) => card.index === safeIdx);

  const allocRows = useMemo(() => {
    if (!selected) return [];
    return Object.entries(selected.allocations)
      .map(([id, mins]) => {
        const act = actById.get(Number(id));
        return {
          id: Number(id),
          name: act?.name ?? `Actividad ${id}`,
          pillar: act?.pillar_name ?? "General",
          color: act?.pillar_color ?? "#52525b",
          mins,
        };
      })
      .sort((a, b) => b.mins - a.mins || a.name.localeCompare(b.name));
  }, [selected, actById]);

  const totalAlloc = allocRows.reduce((sum, row) => sum + row.mins, 0);

  const handleAxisX = (value: number) => {
    if (value === yAxis) setYAxis(xAxis);
    setXAxis(value);
  };

  const handleAxisY = (value: number) => {
    if (value === xAxis) setXAxis(yAxis);
    setYAxis(value);
  };

  const createSprint = async () => {
    if (!selected) return;
    setActionError(null);
    setCreatedSprint(null);
    setCreating(true);
    try {
      const created = await apiRequest<Sprint>("/api/sprints", {
        method: "POST",
        body: {
          start_date: startDate,
          timezone: timezone.trim() || "America/Lima",
          pareto_solution: selected,
        },
      });
      setCreatedSprint(created);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <div className="page-head__eyebrow">Paso 2 de 3 · Opciones de plan</div>
          <h1>Elige cómo quieres repartir tu semana</h1>
          <p className="lede">
            Preparamos {recommendedCards.length || 3} propuestas realistas a partir de tus
            actividades. Compara las horas por área y crea tu horario de 2 semanas en un clic.
          </p>
        </div>
        <div className="page-head__actions">
          <Link to="/objetivos" className="btn btn--ghost">
            ← Ajustar actividades
          </Link>
        </div>
      </div>

      {loading && (
        <div aria-busy="true">
          <div className="plan-cards">
            <div className="skeleton" style={{ height: 240 }} />
            <div className="skeleton" style={{ height: 240 }} />
            <div className="skeleton" style={{ height: 240 }} />
          </div>
          <p className="muted" style={{ marginTop: 16 }}>
            Calculando las mejores opciones para tu semana…
          </p>
        </div>
      )}

      {!loading && error && (
        <div className="notice notice--error" role="alert">
          <span>No pudimos calcular tus opciones: {error}</span>
          <button type="button" className="btn btn--sm" onClick={() => void loadPareto(solver)}>
            Reintentar
          </button>
        </div>
      )}

      {!loading && !error && result && solutions.length === 0 && (
        <div className="empty">
          <h3>No cabe todo en tu tiempo disponible</h3>
          <p className="muted">
            La suma de tus mínimos supera tus horas disponibles. Reduce un poco los mínimos o el
            margen en Actividades y vuelve a intentarlo.
          </p>
          <Link to="/objetivos" className="btn btn--primary">
            Ajustar mis actividades
          </Link>
        </div>
      )}

      {!loading && !error && result && solutions.length > 0 && selected && (
        <>
          {/* 3 tarjetas recomendadas */}
          <section aria-labelledby="recommended-title">
            <h2 id="recommended-title" className="sr-only">
              Planes recomendados
            </h2>
            <div className="plan-cards">
              {recommendedCards.map((card) => {
                const isSelected = safeIdx === card.index;
                const mins = axisMinutesBySolution[card.index] ?? [0, 0, 0];
                return (
                  <button
                    key={card.key}
                    type="button"
                    className={`plan-card${isSelected ? " plan-card--selected" : ""}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedIdx(card.index);
                      setCreatedSprint(null);
                    }}
                  >
                    <div>
                      <div className="plan-card__head">
                        <span className="plan-card__title">{card.title}</span>
                        <span className={`badge ${isSelected ? "badge--accent" : "badge--neutral"}`}>
                          {isSelected ? "Seleccionado" : card.badge}
                        </span>
                      </div>
                      <p className="plan-card__desc">{card.description}</p>
                    </div>

                    <div className="plan-card__bars">
                      {AXIS_LABELS.map((label, axisIdx) => {
                        const val = mins[axisIdx] ?? 0;
                        const pct = Math.min(
                          100,
                          Math.round((val / Math.max(maxMinutesByAxis[axisIdx], 1)) * 100),
                        );
                        return (
                          <div key={label} className="plan-bar-row">
                            <div className="plan-bar-row__top">
                              <span className="plan-bar-row__label">{label}</span>
                              <span className="plan-bar-row__value">
                                {formatHoursPerWeek(val)}
                              </span>
                            </div>
                            <div className="plan-bar-track">
                              <div
                                className="plan-bar-fill"
                                style={{
                                  width: `${pct}%`,
                                  background: AXIS_COLORS[axisIdx],
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Desglose del plan elegido + CTA único */}
          <section className="plan-detail-grid" aria-label="Detalle del plan seleccionado">
            <div className="card">
              <div className="alloc-head">
                <div>
                  <span className="label">
                    {selectedPreset ? `Plan ${selectedPreset.title}` : `Opción ${safeIdx + 1}`}
                  </span>
                  <h2 style={{ marginTop: 2 }}>Reparto semanal por actividad</h2>
                </div>
                <span className="badge badge--neutral num">
                  Total: {formatHoursPerWeek(totalAlloc)}
                </span>
              </div>

              <ul className="alloc-list">
                {allocRows.map((row) => (
                  <li
                    key={row.id}
                    className={row.mins === 0 ? "alloc-row alloc-row--zero" : "alloc-row"}
                  >
                    <div className="alloc-row__left">
                      <span
                        className="pillar-dot"
                        style={{ background: row.color }}
                        aria-hidden="true"
                      />
                      <div>
                        <div className="alloc-row__name">{row.name}</div>
                        <div className="alloc-row__pillar">{row.pillar}</div>
                      </div>
                    </div>
                    <div className="alloc-row__time">
                      <span className="alloc-row__hours">{formatHoursPerWeek(row.mins)}</span>
                      <span className="alloc-row__daily">({formatHoursPerDay(row.mins)})</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <aside className="card cta-panel">
              <div>
                <span className="label">Siguiente paso</span>
                <h2 style={{ marginTop: 4 }}>Genera tu calendario</h2>
                <p className="muted" style={{ fontSize: "var(--text-sm)", marginTop: 6 }}>
                  Distribuiremos estas{" "}
                  <strong>{formatHours(totalAlloc)}</strong> semanales en bloques reales de lunes a
                  domingo durante las próximas dos semanas.
                </p>
              </div>

              <div className="cta-panel__fields">
                <div className="field">
                  <label htmlFor="sprint-start">Empieza el</label>
                  <input
                    id="sprint-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sprint-tz">Zona horaria</label>
                  <input
                    id="sprint-tz"
                    type="text"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                  />
                </div>
              </div>

              <button
                type="button"
                className="btn btn--primary btn--lg btn--full"
                disabled={creating}
                onClick={() => void createSprint()}
              >
                {creating ? "Creando tu horario…" : "Crear mi plan de 2 semanas"}
              </button>

              {actionError && (
                <div className="notice notice--error" role="alert">
                  {actionError}
                </div>
              )}

              {createdSprint && (
                <div className="notice notice--ok" role="status">
                  <span>¡Tu horario de 2 semanas está listo!</span>
                  <Link
                    to={`/sprint?sprint=${createdSprint.id}`}
                    className="btn btn--primary btn--sm"
                  >
                    Ver mi horario →
                  </Link>
                </div>
              )}
            </aside>
          </section>

          {/* Acordeón opcional: Ver todas las opciones */}
          <section className="section">
            <div className="accordion">
              <button
                type="button"
                className="accordion__trigger"
                aria-expanded={showAllOptions}
                aria-controls="all-options-panel"
                onClick={() => setShowAllOptions((v) => !v)}
              >
                <span className="accordion__trigger-text">
                  <span className="accordion__eyebrow">Explorar a detalle</span>
                  <span className="accordion__title">
                    Ver todas las opciones ({solutions.length} combinaciones)
                  </span>
                </span>
                <span className="accordion__chevron" aria-hidden="true">
                  {showAllOptions ? "−" : "+"}
                </span>
              </button>

              {showAllOptions && (
                <div id="all-options-panel" className="accordion__body">
                  <div className="axis-selects">
                    <div className="field">
                      <label htmlFor="axis-x">Eje horizontal</label>
                      <select
                        id="axis-x"
                        value={xAxis}
                        onChange={(e) => handleAxisX(Number(e.target.value))}
                      >
                        {AXIS_LABELS.map((label, idx) => (
                          <option key={label} value={idx}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="axis-y">Eje vertical</label>
                      <select
                        id="axis-y"
                        value={yAxis}
                        onChange={(e) => handleAxisY(Number(e.target.value))}
                      >
                        {AXIS_LABELS.map((label, idx) => (
                          <option key={label} value={idx}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <ParetoChart
                    solutions={solutions}
                    selected={safeIdx}
                    onSelect={(idx) => {
                      setSelectedIdx(idx);
                      setCreatedSprint(null);
                    }}
                    xAxis={xAxis}
                    yAxis={yAxis}
                    axisMinutes={axisMinutesBySolution}
                  />

                  <div className="solution-strip" role="group" aria-label="Todas las opciones">
                    {solutions.map((_, idx) => {
                      const mins = axisMinutesBySolution[idx] ?? [0, 0, 0];
                      return (
                        <button
                          key={idx}
                          type="button"
                          className={`solution-chip${idx === safeIdx ? " active" : ""}`}
                          aria-pressed={idx === safeIdx}
                          onClick={() => {
                            setSelectedIdx(idx);
                            setCreatedSprint(null);
                          }}
                        >
                          <span className="solution-chip__title">Opción {idx + 1}</span>
                          <span className="solution-chip__scores num">
                            {formatHours(mins[0])} · {formatHours(mins[1])}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Acordeón cerrado: Opciones avanzadas */}
          <section className="section">
            <div className="accordion">
              <button
                type="button"
                className="accordion__trigger"
                aria-expanded={showAdvanced}
                aria-controls="advanced-options-panel"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                <span className="accordion__trigger-text">
                  <span className="accordion__eyebrow">Diagnóstico y motor</span>
                  <span className="accordion__title">Opciones avanzadas</span>
                </span>
                <span className="accordion__chevron" aria-hidden="true">
                  {showAdvanced ? "−" : "+"}
                </span>
              </button>

              {showAdvanced && (
                <div id="advanced-options-panel" className="accordion__body">
                  <div className="form-row">
                    <div className="field" style={{ maxWidth: 240 }}>
                      <label htmlFor="pareto-solver">Motor de cálculo</label>
                      <select
                        id="pareto-solver"
                        value={solver}
                        onChange={(e) => setSolver(e.target.value as Solver)}
                      >
                        <option value="milp">MILP (ε-restricción)</option>
                        <option value="cpsat">CP-SAT</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      disabled={loading}
                      onClick={() => void loadPareto(solver)}
                    >
                      Recalcular con este motor
                    </button>
                  </div>

                  <dl className="stat-strip">
                    <div>
                      <dt>Opciones óptimas</dt>
                      <dd className="num">{solutions.length}</dd>
                    </div>
                    <div>
                      <dt>Tiempo de cálculo</dt>
                      <dd className="num">{formatNumber(result.runtime_ms)} ms</dd>
                    </div>
                    <div>
                      <dt>Motor usado</dt>
                      <dd className="mono">{selected.solver || solver}</dd>
                    </div>
                    <div>
                      <dt>Actividades activas</dt>
                      <dd className="num">{activities.filter((a) => a.active).length}</dd>
                    </div>
                  </dl>

                  {result.infeasible_eps.length > 0 && (
                    <p className="muted" style={{ fontSize: "var(--text-xs)" }}>
                      Se descartaron automáticamente {result.infeasible_eps.length} combinaciones
                      extremas que no cabían dentro de tus límites actuales.
                    </p>
                  )}

                  <BenchmarkPanel />
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </main>
  );
}
