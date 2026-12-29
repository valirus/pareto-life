import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type { Activity, ParetoOut, ParetoSolution, Sprint } from "../api/types";
import BenchmarkPanel from "../components/BenchmarkPanel";
import CrisisPanel from "../components/CrisisPanel";
import ParetoChart, { AXIS_LABELS } from "../components/ParetoChart";
import { formatNumber } from "../lib/format";

type Solver = "milp" | "cpsat";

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

export default function ParetoScreen() {
  const navigate = useNavigate();
  const [activities, setActivities] = useState<Activity[]>([]);
  const [sprints, setSprints] = useState<Sprint[]>([]);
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
  const [crisisSprintId, setCrisisSprintId] = useState<number | "">("");

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      try {
        const [acts, sprintList, pareto] = await Promise.all([
          apiRequest<Activity[]>("/api/activities"),
          apiRequest<Sprint[]>("/api/sprints"),
          apiRequest<ParetoOut>("/api/optimize/pareto", {
            method: "POST",
            body: { solver: "milp" },
          }),
        ]);
        if (cancelled) return;
        setActivities(acts);
        setSprints(sprintList);
        setResult(pareto);
        setSelectedIdx(0);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  const recompute = async () => {
    setLoading(true);
    setError(null);
    try {
      const pareto = await apiRequest<ParetoOut>("/api/optimize/pareto", {
        method: "POST",
        body: { solver },
      });
      setResult(pareto);
      setSelectedIdx(0);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const actById = useMemo(() => new Map(activities.map((a) => [a.id, a])), [activities]);

  const solutions: ParetoSolution[] = result?.solutions ?? [];
  const safeIdx = solutions.length > 0 ? Math.min(selectedIdx, solutions.length - 1) : 0;
  const selected: ParetoSolution | null = solutions[safeIdx] ?? null;

  const allocRows = useMemo(() => {
    if (!selected) return [];
    return Object.entries(selected.allocations)
      .map(([id, mins]) => {
        const act = actById.get(Number(id));
        return {
          id: Number(id),
          name: act?.name ?? `Actividad ${id}`,
          pillar: act?.pillar_name ?? "—",
          color: act?.pillar_color ?? "#5a574b",
          mins,
        };
      })
      .sort((a, b) => b.mins - a.mins || a.name.localeCompare(b.name));
  }, [selected, actById]);

  const totalAlloc = allocRows.reduce((sum, row) => sum + row.mins, 0);

  const eligibleCrisis = sprints.filter(
    (s) => s.blocks_json !== null && s.pareto_choice_json !== null,
  );
  const crisisSprint =
    eligibleCrisis.find((s) => s.id === crisisSprintId) ?? eligibleCrisis[0] ?? null;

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
      setSprints((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      setCrisisSprintId(created.id);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const handlePlanBCreated = (planB: Sprint) => {
    setSprints((prev) => [planB, ...prev.filter((s) => s.id !== planB.id)]);
  };

  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <div className="page-head__eyebrow">02 — Frontera de Pareto</div>
          <h1>El trade-off, a la vista</h1>
          <p className="lede">
            Cada punto maximiza una combinación distinta de tus tres ejes sin desperdiciar
            capacidad útil. Elige un punto, crea tu sprint de 14 días y compara sacrificios cuando
            aparezca un imprevisto.
          </p>
        </div>
        <div className="head-actions">
          <div className="field field--inline">
            <label htmlFor="pareto-solver">Solver</label>
            <select
              id="pareto-solver"
              value={solver}
              onChange={(e) => setSolver(e.target.value as Solver)}
            >
              <option value="milp">MILP (ε-restricción)</option>
              <option value="cpsat">CP-SAT</option>
            </select>
          </div>
          <button type="button" className="btn" disabled={loading} onClick={() => void recompute()}>
            {loading ? "Calculando…" : "Recalcular frontera"}
          </button>
        </div>
      </div>

      <section className="section" aria-labelledby="frontera-title">
        <div className="section__head">
          <h2 id="frontera-title">Frontera de 14 días</h2>
          <span className="index">01 / 03</span>
        </div>

        {loading && (
          <div aria-busy="true">
            <div className="skeleton" style={{ height: 340, marginBottom: 16 }} />
            <p className="muted">Resolviendo la frontera de Pareto… puede tardar unos segundos.</p>
          </div>
        )}

        {!loading && error && (
          <div className="notice notice--error" role="alert">
            {error}
            <button
              type="button"
              className="btn btn--sm"
              style={{ marginLeft: 12 }}
              onClick={() => void recompute()}
            >
              Reintentar
            </button>
          </div>
        )}

        {!loading && !error && result && (
          <>
            <dl className="stat-strip">
              <div>
                <dt>Puntos no dominados</dt>
                <dd className="num">{solutions.length}</dd>
              </div>
              <div>
                <dt>Runtime</dt>
                <dd className="num">{formatNumber(result.runtime_ms)} ms</dd>
              </div>
              <div>
                <dt>Solver</dt>
                <dd className="mono">{selected?.solver ?? solver}</dd>
              </div>
              <div>
                <dt>Actividades activas</dt>
                <dd className="num">{activities.filter((a) => a.active).length}</dd>
              </div>
            </dl>

            {result.infeasible_eps.length > 0 && (
              <div className="notice notice--warn" role="status" style={{ marginBottom: "var(--space-4)" }}>
                <strong>Algunas cotas no fueron factibles:</strong>
                <ul className="warning-list">
                  {result.infeasible_eps.map((item, idx) => (
                    <li key={idx}>
                      {item.details?.map((d) => d.message)
                        .filter((m): m is string => Boolean(m))
                        .join(" · ") || JSON.stringify(item)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {solutions.length === 0 ? (
              <div className="empty">
                <h3>Sin soluciones factibles</h3>
                <p className="muted">
                  Revisa tus bandas mínimas y tu capacidad útil en Objetivos. La frontera necesita al
                  menos una asignación factible.
                </p>
              </div>
            ) : (
              <div className="pareto-grid">
                <div className="pareto-main">
                  <div className="axis-selects">
                    <div className="field">
                      <label htmlFor="axis-x">Eje X</label>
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
                      <label htmlFor="axis-y">Eje Y</label>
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
                    onSelect={setSelectedIdx}
                    xAxis={xAxis}
                    yAxis={yAxis}
                  />

                  <div className="solution-list" role="group" aria-label="Soluciones de la frontera">
                    <span className="label">Selección accesible</span>
                    <div className="solution-list__items">
                      {solutions.map((sol, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className={`solution-chip${idx === safeIdx ? " active" : ""}`}
                          aria-pressed={idx === safeIdx}
                          onClick={() => setSelectedIdx(idx)}
                        >
                          <span className="solution-chip__title">Punto {idx + 1}</span>
                          <span className="solution-chip__scores mono">
                            {sol.axis_scores.map((s) => formatNumber(s, 0)).join(" · ")}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <aside className="pareto-side selected-panel" aria-label="Punto seleccionado">
                  <div className="selected-panel__head">
                    <div>
                      <span className="label">Punto seleccionado</span>
                      <h3>Punto {safeIdx + 1}</h3>
                    </div>
                    {selected?.solver && <span className="badge badge--neutral mono">{selected.solver}</span>}
                  </div>

                  {selected && (
                    <>
                      <ul className="axis-scores">
                        {selected.axis_scores.map((score, idx) => (
                          <li key={AXIS_LABELS[idx]}>
                            <span>{AXIS_LABELS[idx]}</span>
                            <strong className="num">{formatNumber(score, 1)}</strong>
                          </li>
                        ))}
                      </ul>

                      <div className="panel-rule" />

                      <div className="alloc-head">
                        <span className="label">Asignación semanal</span>
                        <span className="num muted">{formatNumber(totalAlloc)} min</span>
                      </div>
                      <ul className="alloc-list">
                        {allocRows.map((row) => (
                          <li key={row.id} className={row.mins === 0 ? "alloc-row alloc-row--zero" : "alloc-row"}>
                            <span className="pillar-dot" style={{ background: row.color }} aria-hidden="true" />
                            <span className="alloc-row__name">{row.name}</span>
                            <span className="num">{formatNumber(row.mins)}</span>
                          </li>
                        ))}
                      </ul>

                      <div className="panel-rule" />

                      <div className="create-sprint">
                        <span className="label">Crear sprint de 14 días</span>
                        <div className="create-sprint__fields">
                          <div className="field">
                            <label htmlFor="sprint-start">Fecha de inicio</label>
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
                          className="btn btn--primary"
                          disabled={creating}
                          onClick={() => void createSprint()}
                        >
                          {creating ? "Generando calendario…" : "Crear sprint con este punto"}
                        </button>
                        <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                          El servidor calcula bloques y entregables con CP-SAT; puede tardar unos
                          segundos.
                        </p>
                        {actionError && (
                          <div className="notice notice--error" role="alert">
                            {actionError}
                          </div>
                        )}
                        {createdSprint && (
                          <div className="notice notice--ok" role="status">
                            Sprint #{createdSprint.id} creado.{" "}
                            <Link to={`/sprint?sprint=${createdSprint.id}`}>Ver calendario →</Link>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </aside>
              </div>
            )}
          </>
        )}
      </section>

      <section className="section" aria-labelledby="crisis-title">
        <div className="section__head">
          <h2 id="crisis-title">Crisis → Plan B</h2>
          <span className="index">02 / 03</span>
        </div>
        <p className="lede section-lede">
          Introduce minutos perdidos o un evento urgente. Se conserva el Plan A y se genera un Plan
          B con el diff exacto de sacrificios por actividad.
        </p>
        {eligibleCrisis.length === 0 ? (
          <div className="empty">
            <h3>Aún no hay un plan elegido</h3>
            <p className="muted">
              Crea un sprint desde un punto de la frontera para poder simular una crisis aquí.
            </p>
          </div>
        ) : (
          <>
            <div className="field field--inline" style={{ marginBottom: "var(--space-4)" }}>
              <label htmlFor="crisis-sprint">Sprint base (Plan A)</label>
              <select
                id="crisis-sprint"
                value={crisisSprint?.id ?? ""}
                onChange={(e) => setCrisisSprintId(e.target.value ? Number(e.target.value) : "")}
              >
                {eligibleCrisis.map((s) => (
                  <option key={s.id} value={s.id}>
                    #{s.id} · {s.label === "B" ? "Plan B" : s.label === "IA" ? "Plan IA" : "Plan A"} ·{" "}
                    {s.start_date}
                  </option>
                ))}
              </select>
            </div>
            {crisisSprint && (
              <CrisisPanel
                key={crisisSprint.id}
                sprint={crisisSprint}
                onCreated={handlePlanBCreated}
                onOpenSprint={(id) => navigate(`/sprint?sprint=${id}`)}
              />
            )}
          </>
        )}
      </section>

      <section className="section" aria-labelledby="benchmark-title">
        <div className="section__head">
          <h2 id="benchmark-title">Rigor del método</h2>
          <span className="index">03 / 03</span>
        </div>
        <BenchmarkPanel />
      </section>
    </main>
  );
}
