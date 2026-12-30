import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import {
  SLOT_OPTIONS,
  slotFromMinuteOfDay,
  type HabitInsights,
  type HabitLog,
  type HabitSlot,
} from "../api/habits";
import type { Activity, Overhead, Sprint } from "../api/types";
import InfoBubble from "../components/InfoBubble";
import { dayOffsetFromToday, formatHours } from "../lib/format";

const WEEKDAYS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function greetingByHour(): string {
  const h = new Date().getHours();
  if (h < 12) return "Buenos días";
  if (h < 20) return "Buenas tardes";
  return "Buenas noches";
}

function formatDateES(): string {
  return new Date().toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function currentSlot(): HabitSlot {
  const now = new Date();
  return slotFromMinuteOfDay(now.getHours() * 60 + now.getMinutes());
}

function usefulCapacity(overhead: Overhead | null): number {
  const bufferPct = overhead?.buffer_pct ?? 10;
  const fixed = overhead?.fixed_overhead_min_week ?? 0;
  const b = Math.min(50, Math.max(0, bufferPct));
  const h = Math.min(10080, Math.max(0, fixed));
  return Math.max(0, Math.floor((10080 - h) * (1 - b / 100)));
}


function splitDayBlocks(blocks: { name: string; start_min: number; end_min: number; energy?: string }[]) {
  let activeMin = 0;
  let sleepMin = 0;
  let mealMin = 0;
  for (const b of blocks) {
    const dur = Math.max(0, b.end_min - b.start_min);
    const n = b.name.toLowerCase();
    if (n.includes("dormir") || b.energy === "rest") sleepMin += dur;
    else if (n.includes("comer")) mealMin += dur;
    else activeMin += dur;
  }
  const freeMin = Math.max(0, 1440 - activeMin - sleepMin - mealMin);
  const toH = (m: number) => Math.round((m / 60) * 10) / 10;
  return {
    activeH: toH(activeMin),
    sleepH: toH(sleepMin),
    mealH: toH(mealMin),
    freeH: toH(freeMin),
    activePct: Math.min(100, (activeMin / 1440) * 100),
    routinePct: Math.min(100, ((sleepMin + mealMin) / 1440) * 100),
  };
}

export default function DashboardScreen() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [overhead, setOverhead] = useState<Overhead | null>(null);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [insights, setInsights] = useState<HabitInsights | null>(null);
  const [recentLogs, setRecentLogs] = useState<HabitLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Registro rápido de hábitos y energía (modo simple 2 clics)
  const [logSlot, setLogSlot] = useState<HabitSlot>(currentSlot);
  const [logPreset, setLogPreset] = useState<"high" | "normal" | "low">("high");
  const [showHabitDetails, setShowHabitDetails] = useState(false);
  const [logActivityId, setLogActivityId] = useState<string>("");
  const [logEnergy, setLogEnergy] = useState<number>(5);
  const [logFocus, setLogFocus] = useState<number>(5);
  const [logCompleted, setLogCompleted] = useState<boolean>(true);
  const [logNote, setLogNote] = useState<string>("");
  const [savingLog, setSavingLog] = useState(false);
  const [logNotice, setLogNotice] = useState<string | null>(null);
  const [logFailed, setLogFailed] = useState(false);

  const selectPreset = (preset: "high" | "normal" | "low") => {
    setLogPreset(preset);
    if (preset === "high") {
      setLogEnergy(5);
      setLogFocus(5);
      setLogCompleted(true);
    } else if (preset === "normal") {
      setLogEnergy(3);
      setLogFocus(3);
      setLogCompleted(true);
    } else {
      setLogEnergy(2);
      setLogFocus(2);
      setLogCompleted(false);
    }
  };

  const deleteHabitLog = async (id: number) => {
    try {
      await apiRequest(`/api/habits/logs/${id}`, { method: "DELETE" });
      setRecentLogs((prev) => prev.filter((l) => l.id !== id));
      const fresh = await apiRequest<HabitInsights>("/api/habits/insights").catch(() => null);
      if (fresh) setInsights(fresh);
    } catch (err) {
      setLogFailed(true);
      setLogNotice(errorMessage(err));
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [acts, ov, sprs, ins, logs] = await Promise.all([
        apiRequest<Activity[]>("/api/activities"),
        apiRequest<Overhead>("/api/overhead"),
        apiRequest<Sprint[]>("/api/sprints"),
        apiRequest<HabitInsights>("/api/habits/insights").catch(() => null),
        apiRequest<HabitLog[]>("/api/habits/logs?limit=6").catch(() => []),
      ]);
      setActivities(acts);
      setOverhead(ov);
      setSprints(sprs);
      setInsights(ins);
      setRecentLogs(logs);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitHabitLog = async (e: FormEvent) => {
    e.preventDefault();
    setSavingLog(true);
    setLogNotice(null);
    setLogFailed(false);
    try {
      const created = await apiRequest<HabitLog>("/api/habits/logs", {
        method: "POST",
        body: {
          slot: logSlot,
          energy_level: logEnergy,
          focus_level: logFocus,
          completed: logCompleted,
          activity_id: logActivityId ? Number(logActivityId) : null,
          note: logNote.trim() || null,
        },
      });
      setRecentLogs((prev) => [created, ...prev].slice(0, 6));
      setLogNote("");
      const fresh = await apiRequest<HabitInsights>("/api/habits/insights");
      setInsights(fresh);
      setLogNotice("Entrada guardada. Tu curva de energía y consejos ya se actualizaron.");
    } catch (err) {
      setLogFailed(true);
      setLogNotice(errorMessage(err));
    } finally {
      setSavingLog(false);
    }
  };

  const activeActivities = useMemo(
    () => activities.filter((a) => a.active),
    [activities],
  );
  const occupiedMin = useMemo(
    () => activeActivities.reduce((sum, a) => sum + a.target_min_week, 0),
    [activeActivities],
  );
  const bufferPct = overhead?.buffer_pct ?? 10;
  const fixedOvMin = overhead?.fixed_overhead_min_week ?? 0;
  const capacityMin = usefulCapacity(overhead);
  const bufferMin = Math.max(0, 10080 - fixedOvMin - capacityMin);
  const freeMin = Math.max(0, capacityMin - occupiedMin);
  const excessMin = Math.max(0, occupiedMin - capacityMin);
  const overloaded = occupiedMin > capacityMin;
  const occupiedPct =
    capacityMin > 0 ? Math.min(100, Math.round((occupiedMin / capacityMin) * 100)) : 0;

  const activeSprint = useMemo(
    () => sprints.find((s) => s.blocks_json && s.blocks_json.length > 0) ?? null,
    [sprints],
  );

  const topPriorities = useMemo(() => {
    return [...activeActivities]
      .sort((a, b) => b.priority - a.priority || b.target_min_week - a.target_min_week)
      .slice(0, 5);
  }, [activeActivities]);

  const weekLoad = useMemo(() => {
    if (!activeSprint) return [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const byDay: Record<number, number> = {};
    for (const block of activeSprint.blocks_json ?? []) {
      if (block.day >= 0 && block.day < 14) {
        byDay[block.day] = (byDay[block.day] ?? 0) + (block.end_min - block.start_min);
      }
    }
    const startDate = activeSprint.start_date ?? todayIso();
    const dayCap = Math.max(60, capacityMin / 7);
    const weekStart = dayOffsetFromToday(startDate) >= 7 ? 7 : 0;
    return Array.from({ length: 7 }, (_, i) => {
      const offset = weekStart + i;
      const d = new Date(`${startDate}T12:00:00`);
      d.setDate(d.getDate() + offset);
      const loadMin = byDay[offset] ?? 0;
      const loadHours = Math.round((loadMin / 60) * 10) / 10;
      const pct = Math.min(100, Math.round((loadMin / dayCap) * 100));
      const isToday =
        d.getFullYear() === today.getFullYear() &&
        d.getMonth() === today.getMonth() &&
        d.getDate() === today.getDate();
      return {
        offset,
        weekday: WEEKDAYS_ES[d.getDay()],
        date: String(d.getDate()),
        loadMin,
        loadHours,
        pct,
        isToday,
      };
    });
  }, [activeSprint, capacityMin]);

  const weekScheduledMin = weekLoad.reduce((sum, d) => sum + d.loadMin, 0);
  const calendarOutOfSync =
    Boolean(activeSprint) &&
    activeActivities.length > 0 &&
    Math.abs(weekScheduledMin - occupiedMin) > 180;

  if (loading) {
    return (
      <main className="page-shell" aria-busy="true">
        <div className="skeleton" style={{ height: 40, width: "35%", marginBottom: 20 }} />
        <div className="skeleton" style={{ height: 110, marginBottom: 24 }} />
        <div className="skeleton" style={{ height: 220 }} />
      </main>
    );
  }

  if (error) {
    return (
      <main className="page-shell">
        <div className="notice notice--error" role="alert">
          {error}
        </div>
        <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => void load()}>
          Reintentar
        </button>
      </main>
    );
  }

  const subtitle =
    activeActivities.length === 0
      ? "Empieza definiendo tus actividades semanales para armar tu horario."
      : overloaded
        ? `Te pasaste por ${formatHours(excessMin)}. Recorta horas o genera un plan equilibrado.`
        : `Tienes ${formatHours(freeMin)} libres esta semana.`;

  return (
    <main className="page-shell">
      <header className="dash-head">
        <div>
          <p className="dash-date">{formatDateES()}</p>
          <h1>{greetingByHour()}</h1>
          <p className="dash-sub">{subtitle}</p>
        </div>
        <div className="dash-head__actions">
          {activeSprint ? (
            <Link className="btn btn--primary" to={`/sprint?sprint=${activeSprint.id}`}>
              Ver mi calendario
            </Link>
          ) : (
            <Link to={activeActivities.length > 0 ? "/pareto" : "/actividades"} className="btn btn--primary">
              {activeActivities.length > 0 ? "Armar mi semana →" : "Agregar actividades →"}
            </Link>
          )}
          <Link className="btn btn--ghost" to="/actividades">
            Editar actividades
          </Link>
        </div>
      </header>

      <section className={`dash-capacity${overloaded ? " dash-capacity--over" : ""}`}>
        <div className="dash-capacity__top">
          <div className="dash-capacity__metric">
            <span className="dash-capacity__big">{formatHours(occupiedMin)}</span>
            <span className="dash-capacity__label">
              planeadas de {formatHours(capacityMin)} disponibles
            </span>
          </div>
          <div className="dash-capacity__meta">
            <span>{activeActivities.length} actividades</span>
            {overloaded ? (
              <span className="dash-capacity__over">+{formatHours(excessMin)} de exceso</span>
            ) : (
              <span className="dash-capacity__free">{formatHours(freeMin)} libres</span>
            )}
          </div>
        </div>
        <div className="dash-bar" role="progressbar" aria-valuenow={occupiedPct} aria-valuemin={0} aria-valuemax={100}>
          <div className="dash-bar__fill" style={{ width: `${occupiedPct}%` }} />
        </div>
        <div
          className="budget-legend"
          style={{ marginTop: 10, flexWrap: "wrap", alignItems: "center", gap: "6px 14px", fontSize: "0.84rem" }}
        >
          <span className="inline-label">
            Traslados y prep.: <strong>{formatHours(fixedOvMin)}</strong>
            <InfoBubble
              label="Traslados y preparación"
              text="Tiempo estimado por la IA para traslados, cambiarte de ropa o alistarte. Sirve para no empalmar bloques seguidos. Modifícalo en el Asistente IA (ej: «tardo 30 min en ir al trabajo»)."
            />
          </span>
          <span className="inline-label">
            Colchón ({bufferPct}%): <strong>{formatHours(bufferMin)}</strong>
            <InfoBubble
              label="Colchón de imprevistos"
              text="Reserva de tu semana para pausas y retrasos inesperados. Sirve para mantener un horario realista. Cámbialo en el Asistente IA (ej: «cambia mi colchón al 8%»)."
            />
          </span>
          <Link to="/asistente" className="muted" style={{ marginLeft: "auto" }}>
            Ajustar con IA →
          </Link>
        </div>
      </section>

      {/* Bloque simplificado de hábitos + Curva IA */}
      <section className="habit-grid">
        <form className="dash-card habit-form" onSubmit={(e) => void submitHabitLog(e)}>
          <div className="dash-card__head">
            <h3 className="inline-label">
              ¿Cómo rendiste hoy?
              <InfoBubble label="Check-in rápido" text="Con 2 clics enseñas al sistema cuándo rindes mejor. Luego tu calendario ubica automáticamente tus tareas clave en esas horas."/>
            </h3>
            <span className="muted" style={{ fontSize: "var(--text-xs)" }}>
              {insights?.total_logs ?? recentLogs.length} reg.
            </span>
          </div>

          <div className="habit-slot-pills" role="group" aria-label="Momento del día">
            {SLOT_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                className={`habit-slot-pill${logSlot === o.value ? " is-active" : ""}`}
                onClick={() => setLogSlot(o.value)}
              >
                {o.label}
              </button>
            ))}
          </div>

          <div className="habit-mood-grid" role="group" aria-label="Nivel de rendimiento">
            {(
              [
                { id: "high", title: "Alto", sub: "Con energía y foco" },
                { id: "normal", title: "Normal", sub: "Ritmo estable" },
                { id: "low", title: "Bajo", sub: "Cansado o distraído" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`habit-mood-btn habit-mood-btn--${opt.id}${logPreset === opt.id ? " is-active" : ""}`}
                onClick={() => selectPreset(opt.id)}
              >
                <strong>{opt.title}</strong>
                <span>{opt.sub}</span>
              </button>
            ))}
          </div>

          <div className="habit-card-foot">
            <button
              type="button"
              className="link-button"
              onClick={() => setShowHabitDetails((v) => !v)}
            >
              {showHabitDetails ? "▾ Ocultar detalle" : "+ Actividad o nota (opcional)"}
            </button>
            <button type="submit" className="btn btn--primary btn--sm" disabled={savingLog}>
              {savingLog ? "Guardando…" : "Guardar"}
            </button>
          </div>

          {showHabitDetails && (
            <div className="habit-details-box">
              <div className="habit-form__row">
                <select
                  aria-label="Actividad"
                  value={logActivityId}
                  onChange={(e) => setLogActivityId(e.target.value)}
                >
                  <option value="">General del día</option>
                  {activeActivities.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <label className="habit-check">
                  <input
                    type="checkbox"
                    checked={logCompleted}
                    onChange={(e) => setLogCompleted(e.target.checked)}
                  />
                  <span>Cumplí lo planeado</span>
                </label>
              </div>
              <input
                placeholder="Nota breve (ej. rendí mejor sin celular…)"
                value={logNote}
                maxLength={300}
                onChange={(e) => setLogNote(e.target.value)}
              />
              <div className="habit-form__scales">
                <div>
                  <span className="label">Energía ({logEnergy}/5)</span>
                  <div className="scale-pills">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`scale-pill scale-pill--sm${logEnergy === n ? " active" : ""}`}
                        onClick={() => setLogEnergy(n)}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="label">Enfoque ({logFocus}/5)</span>
                  <div className="scale-pills">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`scale-pill scale-pill--sm${logFocus === n ? " active" : ""}`}
                        onClick={() => setLogFocus(n)}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {logNotice && (
            <div className={`notice notice--${logFailed ? "error" : "ok"}`} role="status">
              {logNotice}
            </div>
          )}

          {recentLogs.length > 0 && (
            <div className="habit-recent-strip">
              {recentLogs.slice(0, 3).map((l) => {
                const slotLbl = SLOT_OPTIONS.find((s) => s.value === l.slot)?.label ?? l.slot;
                return (
                  <span key={l.id} className="habit-recent-chip">
                    <span>
                      {slotLbl} · {l.energy_level}/5{l.activity_name ? ` · ${l.activity_name}` : ""}
                    </span>
                    <button
                      type="button"
                      aria-label="Eliminar registro"
                      onClick={() => void deleteHabitLog(l.id)}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </form>

        <section className="dash-card habit-insights">
          <div className="dash-card__head">
            <h3 className="inline-label">
              Tu curva de energía
              <InfoBubble label="Curva de energía + IA" text="Aprende tus horas con más energía y las usa al armar tu horario."/>
            </h3>
            <span className={`badge ${insights?.is_personalized ? "badge--ok" : "badge--neutral"}`}>
              {insights?.is_personalized ? "Aprendido" : "Base"}
            </span>
          </div>

          {insights && (
            <>
              <div className="energy-bars">
                {SLOT_OPTIONS.map((opt) => {
                  const score = insights.scores[opt.value] ?? 3;
                  const pct = Math.round((score / 5) * 100);
                  const isPeak = insights.peak_slot === opt.value;
                  return (
                    <div key={opt.value} className={`energy-bar${isPeak ? " is-peak" : ""}`}>
                      <div className="energy-bar__head">
                        <span>
                          {opt.label} {isPeak && <strong>· Pico</strong>}
                        </span>
                        <span className="mono">{score.toFixed(1)}/5</span>
                      </div>
                      <div className="dash-day__bar">
                        <div style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="habit-summary">{insights.summary}</p>
              {insights.tips.length > 0 && (
                <ul className="habit-tips">
                  {insights.tips.slice(0, 2).map((tip, i) => (
                    <li key={i}>{tip}</li>
                  ))}
                </ul>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                <Link className="btn btn--sm" to="/pareto">
                  Aplicar a mi horario →
                </Link>
              </div>
            </>
          )}
        </section>
      </section>

      <section className="dash-block">
        <div className="dash-block__head">
          <h2>Tu semana</h2>
          {activeSprint ? (
            <Link className="link-button" to={`/sprint?sprint=${activeSprint.id}`}>
              Abrir calendario completo →
            </Link>
          ) : (
            <Link className="link-button" to="/pareto">
              Generar calendario →
            </Link>
          )}
        </div>

        {activeSprint && dayOffsetFromToday(activeSprint.start_date) > 13 && (
          <div className="notice notice--warn" style={{ marginBottom: 14 }}>
            <span>Este horario ya terminó.</span>
            <Link className="link-button" to="/pareto">
              Planificar las próximas 2 semanas
            </Link>
          </div>
        )}

        {calendarOutOfSync && (
          <div className="notice notice--warn" style={{ marginBottom: 14 }}>
            <span>Tus actividades cambiaron desde que generaste este horario.</span>
            <Link className="link-button" to="/pareto">
              Recalcular horario →
            </Link>
          </div>
        )}

        {activeSprint ? (
          <div className="dash-week">
            {weekLoad.map((day) => (
              <div key={day.offset} className={`dash-day${day.isToday ? " dash-day--today" : ""}`}>
                <div className="dash-day__head">
                  <span className="dash-day__wk">{day.weekday}</span>
                  <span className="dash-day__num">{day.date}</span>
                </div>
                <div className="dash-day__bar">
                  <div style={{ width: `${day.pct}%` }} />
                </div>
                <span className="dash-day__hours">{(() => { const s = splitDayBlocks((activeSprint.blocks_json ?? []).filter((b) => b.day === day.offset)); return `${s.activeH} h activas · ${s.freeH} h libres`; })()}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty">
            <h3>Todavía no tienes un horario generado</h3>
            <p className="muted">
              Elige un plan según tus prioridades y te armamos la semana en segundos.
            </p>
            <Link to={activeActivities.length > 0 ? "/pareto" : "/actividades"} className="btn btn--primary">
              {activeActivities.length > 0 ? "Elegir plan →" : "Crear actividades →"}
            </Link>
          </div>
        )}
      </section>

      <div className="dash-grid">
        <section className="dash-card">
          <div className="dash-card__head">
            <h3>Lo más importante</h3>
            <Link className="link-button" to="/actividades">
              Ver todas
            </Link>
          </div>
          {topPriorities.length === 0 ? (
            <p className="muted">Aún no agregaste actividades.</p>
          ) : (
            <ul className="dash-list">
              {topPriorities.map((a) => (
                <li key={a.id} className="dash-list__item">
                  <span
                    className="dash-dot"
                    style={{ backgroundColor: a.pillar_color ?? "#7a2e1c" }}
                    aria-hidden="true"
                  />
                  <span className="dash-list__name">{a.name}</span>
                  <span className="dash-list__tag">P{a.priority} · {a.pillar_name}</span>
                  <span className="dash-list__val">{formatHours(a.target_min_week)}/sem</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="dash-card">
          <div className="dash-card__head">
            <h3>Últimas entradas</h3>
            <Link className="link-button" to="/sprint">
              Registrar desde calendario →
            </Link>
          </div>
          {recentLogs.length === 0 ? (
            <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
              Aún no hay entradas registradas. Usa el formulario de arriba o haz clic en cualquier bloque del calendario.
            </p>
          ) : (
            <ul className="dash-list">
              {recentLogs.slice(0, 5).map((log) => (
                <li key={log.id} className="dash-list__item">
                  <span className="dash-list__name">
                    {log.activity_name || "Check-in general"}
                    {log.note ? <span className="muted"> · {log.note}</span> : null}
                  </span>
                  <span className="dash-list__tag">
                    {SLOT_OPTIONS.find((s) => s.value === log.slot)?.label ?? log.slot}
                  </span>
                  <span className="dash-list__val">
                    E{log.energy_level} · F{log.focus_level}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
