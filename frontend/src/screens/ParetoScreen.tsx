import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type { Activity, ParetoOut, ParetoSolution, Sprint } from "../api/types";
import InfoBubble from "../components/InfoBubble";
import PlanRadarChart, { type RadarDatum } from "../components/PlanRadarChart";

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

function allocShiftMin(a: ParetoSolution, b: ParetoSolution): number {
  const keys = new Set([...Object.keys(a.allocations), ...Object.keys(b.allocations)]);
  let diff = 0;
  for (const k of keys) {
    diff += Math.abs((a.allocations[k] ?? 0) - (b.allocations[k] ?? 0));
  }
  return diff / 2;
}

function coveragePct(sol: ParetoSolution, activities: Activity[]): number {
  const active = activities.filter((a) => a.active && a.target_min_week > 0);
  if (active.length === 0) return 100;
  let sumRatio = 0;
  for (const a of active) {
    const mins = sol.allocations[String(a.id)] ?? 0;
    sumRatio += Math.min(1.2, mins / a.target_min_week);
  }
  return Math.round((sumRatio / active.length) * 100);
}

function buildDiffHighlight(
  sol: ParetoSolution,
  ref: ParetoSolution,
  activities: Activity[],
): string {
  const byPillar = new Map<string, number>();
  for (const a of activities) {
    if (!a.active) continue;
    const delta = (sol.allocations[String(a.id)] ?? 0) - (ref.allocations[String(a.id)] ?? 0);
    const label = a.pillar_name?.trim() || a.name;
    byPillar.set(label, (byPillar.get(label) ?? 0) + delta);
  }
  const entries = [...byPillar.entries()];
  const bestGain = entries.filter(([, d]) => d >= 20).sort((a, b) => b[1] - a[1])[0];
  const bestCut = entries.filter(([, d]) => d <= -20).sort((a, b) => a[1] - b[1])[0];

  const parts: string[] = [];
  if (bestGain) parts.push(`+${formatHours(bestGain[1])} en ${bestGain[0]}`);
  if (bestCut) parts.push(`−${formatHours(Math.abs(bestCut[1]))} en ${bestCut[0]}`);

  if (parts.length > 0) return parts.join(" · ");
  return `Cubre aprox. el ${coveragePct(sol, activities)}% de tus metas`;
}

function curatePlans(solutions: ParetoSolution[], activities: Activity[]): CuratedPlan[] {
  if (solutions.length === 0) return [];
  if (solutions.length === 1) {
    return [
      {
        key: "recommended",
        tag: "Recomendado",
        title: "Plan recomendado",
        description: "Distribución ajustada a tus prioridades y tiempo disponible.",
        highlight: `Cubre el ${coveragePct(solutions[0], activities)}% de tus metas`,
        solution: solutions[0],
        isReference: true,
      },
    ];
  }

  // Normalizar los 3 ejes [0..1] para encontrar perfiles realmente distintos
  const mins = [0, 1, 2].map((ax) => Math.min(...solutions.map((s) => s.axis_scores[ax] ?? 0)));
  const maxs = [0, 1, 2].map((ax) => Math.max(...solutions.map((s) => s.axis_scores[ax] ?? 0)));
  const norm = solutions.map((s) =>
    [0, 1, 2].map((ax) => {
      const span = maxs[ax] - mins[ax];
      return span > 1e-6 ? ((s.axis_scores[ax] ?? 0) - mins[ax]) / span : 1;
    }),
  );

  const distToIdeal = (i: number) => {
    const [a, b, c] = norm[i];
    return Math.hypot(1 - a, 1 - b, 1 - c);
  };

  // 1) Punto más equilibrado (rodilla cercana al ideal)
  let balancedIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < solutions.length; i++) {
    const d = distToIdeal(i);
    if (d < bestDist) {
      bestDist = d;
      balancedIdx = i;
    }
  }

  const chosen: Array<{
    idx: number;
    key: string;
    tag: string;
    title: string;
    description: string;
    isReference: boolean;
  }> = [
    {
      idx: balancedIdx,
      key: "balanced",
      tag: "Recomendado",
      title: "Equilibrio total",
      description: "Reparte tus horas sin descuidar metas, salud ni descanso.",
      isReference: true,
    },
  ];

  const isDistinctEnough = (idx: number, minShift = 45) =>
    chosen.every((c) => c.idx !== idx && allocShiftMin(solutions[c.idx], solutions[idx]) >= minShift);

  const bestForAxis = (ax: number) => {
    let best = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < solutions.length; i++) {
      // Desempata prefiriendo mejor puntuación global en los otros ejes
      const score = norm[i][ax] * 10 + (norm[i][0] + norm[i][1] + norm[i][2]);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  };

  const archetypes: Array<{
    ax: number;
    key: string;
    tag: string;
    title: string;
    description: string;
  }> = [
    {
      ax: 0,
      key: "focus",
      tag: "Productividad",
      title: "Foco en metas y estudio",
      description: "Maximiza tus proyectos, formación y actividades prioritarias.",
    },
    {
      ax: 1,
      key: "health",
      tag: "Bienestar",
      title: "Salud y descanso primero",
      description: "Protege sueño, comida y ejercicio por encima de todo lo demás.",
    },
    {
      ax: 2,
      key: "life",
      tag: "Tiempo libre",
      title: "Más aire y vida personal",
      description: "Gana margen para ocio, hobbies y salidas sin sobrecargarte.",
    },
  ];

  for (const arch of archetypes) {
    const idx = bestForAxis(arch.ax);
    if (isDistinctEnough(idx, 45)) {
      chosen.push({
        idx,
        key: arch.key,
        tag: arch.tag,
        title: arch.title,
        description: arch.description,
        isReference: false,
      });
    }
  }

  // 5ta opción opcional: solo si existe una combinación intermedia muy diferente (>= 90 min)
  if (chosen.length < 5) {
    let farIdx = -1;
    let farScore = -1;
    for (let i = 0; i < solutions.length; i++) {
      if (!isDistinctEnough(i, 90)) continue;
      const minNormDist = Math.min(
        ...chosen.map((c) =>
          Math.hypot(
            norm[i][0] - norm[c.idx][0],
            norm[i][1] - norm[c.idx][1],
            norm[i][2] - norm[c.idx][2],
          ),
        ),
      );
      if (minNormDist > farScore) {
        farScore = minNormDist;
        farIdx = i;
      }
    }
    if (farIdx >= 0 && farScore > 0.25) {
      const [n0, n1, n2] = norm[farIdx];
      let title = "Ritmo sostenible";
      let description = "Combina avance constante con espacio para recuperarte.";
      if (n0 >= n2 && n1 >= n2) {
        title = "Foco con salud protegida";
        description = "Sube tus metas manteniendo sueño y ejercicio intactos.";
      } else if (n0 >= n1 && n2 >= n1) {
        title = "Metas con respiro";
        description = "Avanza en tus prioridades conservando espacio de ocio.";
      } else {
        title = "Descanso y disfrute";
        description = "Prioriza recuperación física junto con vida social y hobbies.";
      }
      chosen.push({
        idx: farIdx,
        key: "blend",
        tag: "Intermedio",
        title,
        description,
        isReference: false,
      });
    }
  }

  const refSolution = solutions[balancedIdx];
  return chosen.map((c) => ({
    key: c.key,
    tag: c.tag,
    title: c.title,
    description: c.description,
    highlight: c.isReference
      ? `Cubre el ${coveragePct(solutions[c.idx], activities)}% de tus metas semanales`
      : buildDiffHighlight(solutions[c.idx], refSolution, activities),
    solution: solutions[c.idx],
    isReference: c.isReference,
  }));
}

function buildRadarData(
  selected: CuratedPlan,
  reference: CuratedPlan,
  activities: Activity[],
): { data: RadarDatum[]; refLabel: string; highlightText: string } {
  const active = activities.filter((a) => a.active);
  const comparingToTarget = selected.key === reference.key;
  const refLabel = comparingToTarget ? "Tu meta (100%)" : reference.title;

  // Agrupar por categoría (pillar) si hay >= 3 categorías
  const byPillar = new Map<string, Activity[]>();
  for (const a of active) {
    const label = a.pillar_name?.trim() || "General";
    const list = byPillar.get(label) ?? [];
    list.push(a);
    byPillar.set(label, list);
  }

  let rawGroups: Array<{ area: string; acts: Activity[] }> = [];
  if (byPillar.size >= 3) {
    rawGroups = [...byPillar.entries()]
      .map(([area, acts]) => ({ area, acts }))
      .sort(
        (a, b) =>
          b.acts.reduce((s, x) => s + x.target_min_week, 0) -
          a.acts.reduce((s, x) => s + x.target_min_week, 0),
      )
      .slice(0, 7);
  } else if (active.length >= 3) {
    rawGroups = [...active]
      .sort((a, b) => b.target_min_week - a.target_min_week)
      .slice(0, 6)
      .map((a) => ({ area: a.name, acts: [a] }));
  }

  let data: RadarDatum[] = [];
  if (rawGroups.length >= 3) {
    data = rawGroups.map(({ area, acts }) => {
      const targetMin = acts.reduce((s, a) => s + a.target_min_week, 0);
      const selectedMin = acts.reduce(
        (s, a) => s + (selected.solution.allocations[String(a.id)] ?? 0),
        0,
      );
      const refMin = comparingToTarget
        ? targetMin
        : acts.reduce((s, a) => s + (reference.solution.allocations[String(a.id)] ?? 0), 0);
      const base = Math.max(30, targetMin);
      return {
        area: area.length > 14 ? `${area.slice(0, 13)}…` : area,
        selectedPct: Math.round((selectedMin / base) * 100),
        refPct: comparingToTarget ? 100 : Math.round((refMin / base) * 100),
        selectedMin,
        refMin,
        targetMin,
      };
    });
  } else {
    // Fallback para 1 o 2 actividades: usar los 3 macro-ejes
    const labels = ["Enfoque", "Salud", "Tiempo libre"];
    const maxS = Math.max(1, ...selected.solution.axis_scores, ...reference.solution.axis_scores);
    data = labels.map((area, idx) => {
      const sel = Math.round(((selected.solution.axis_scores[idx] ?? 0) / maxS) * 100);
      const ref = Math.round(((reference.solution.axis_scores[idx] ?? 0) / maxS) * 100);
      return {
        area,
        selectedPct: sel,
        refPct: comparingToTarget ? 100 : ref,
        selectedMin: 0,
        refMin: 0,
        targetMin: 0,
      };
    });
  }

  // Texto corto explicando qué destaca en este plan
  const sortedByGain = [...data].sort(
    (a, b) => b.selectedPct - b.refPct - (a.selectedPct - a.refPct),
  );
  const topBoosted = sortedByGain.filter((d) => d.selectedPct - d.refPct >= 5).slice(0, 2);
  const topCovered = [...data].sort((a, b) => b.selectedPct - a.selectedPct).slice(0, 2);

  let highlightText = selected.description;
  if (!comparingToTarget && topBoosted.length > 0) {
    highlightText = `Potencia ${topBoosted.map((d) => d.area).join(" y ")} frente al plan equilibrado.`;
  } else if (topCovered.length > 0) {
    highlightText = `Mayor cobertura en ${topCovered.map((d) => `${d.area} (${d.selectedPct}%)`).join(" y ")}.`;
  }

  return { data, refLabel, highlightText };
}

export default function ParetoScreen() {
  const navigate = useNavigate();
  const [activities, setActivities] = useState<Activity[]>([]);
  const [result, setResult] = useState<ParetoOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>("balanced");
  const [solver, setSolver] = useState<"milp" | "cpsat">("milp");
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
    () => curatePlans(result?.solutions ?? [], activities),
    [result, activities],
  );

  const referencePlan = curatedPlans[0] ?? null;
  const selectedPlan =
    curatedPlans.find((p) => p.key === selectedKey) ?? curatedPlans[0] ?? null;

  const radar = useMemo(() => {
    if (!selectedPlan || !referencePlan) return null;
    return buildRadarData(selectedPlan, referencePlan, activities);
  }, [selectedPlan, referencePlan, activities]);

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
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <label className="inline-label" style={{ fontSize: "var(--text-xs)" }}>
            Algoritmo
            <InfoBubble label="Algoritmo de optimización" text="MILP (programación lineal entera) y CP-SAT (restricciones exactas) reparten tus horas semanales usando tus prioridades (1–5). Luego CP-SAT arma los bloques cruzando tus picos de energía aprendidos."/>
            <select
              aria-label="Algoritmo de optimización"
              value={solver}
              disabled={loading}
              onChange={(e) => {
                const next = e.target.value as "milp" | "cpsat";
                setSolver(next);
                void load(next);
              }}
              style={{ width: "auto", padding: "6px 10px" }}
            >
              <option value="milp">MILP (rápido)</option>
              <option value="cpsat">CP-SAT (exacto)</option>
            </select>
          </label>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={loading}
            onClick={() => void load(solver)}
          >
            {loading ? "Calculando…" : "Recalcular"}
          </button>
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

      {!loading && !error && selectedPlan && radar && (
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

            <PlanRadarChart
              data={radar.data}
              selectedLabel={selectedPlan.title}
              refLabel={radar.refLabel}
              highlightText={radar.highlightText}
            />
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
