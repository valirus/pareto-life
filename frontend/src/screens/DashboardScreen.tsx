import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type { Activity, Overhead, Sprint } from "../api/types";
import { formatHours } from "../lib/format";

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

function usefulCapacity(overhead: Overhead | null): number {
  const bufferPct = overhead?.buffer_pct ?? 10;
  const fixed = overhead?.fixed_overhead_min_week ?? 0;
  const b = Math.min(50, Math.max(0, bufferPct));
  const h = Math.min(10080, Math.max(0, fixed));
  return Math.max(0, Math.floor((10080 - h) * (1 - b / 100)));
}

export default function DashboardScreen() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [overhead, setOverhead] = useState<Overhead | null>(null);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [acts, ov, sprs] = await Promise.all([
        apiRequest<Activity[]>("/api/activities"),
        apiRequest<Overhead>("/api/overhead"),
        apiRequest<Sprint[]>("/api/sprints"),
      ]);
      setActivities(acts);
      setOverhead(ov);
      setSprints(sprs);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeActivities = useMemo(
    () => activities.filter((a) => a.active),
    [activities],
  );
  const occupiedMin = useMemo(
    () => activeActivities.reduce((sum, a) => sum + a.target_min_week, 0),
    [activeActivities],
  );
  const capacityMin = usefulCapacity(overhead);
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
      if (block.day >= 0 && block.day < 7) {
        byDay[block.day] = (byDay[block.day] ?? 0) + (block.end_min - block.start_min);
      }
    }
    const startDate = activeSprint.start_date ?? todayIso();
    const dayCap = Math.max(60, capacityMin / 7);
    return Array.from({ length: 7 }, (_, offset) => {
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

  const deliverables = activeSprint?.deliverables_json ?? [];

  if (loading) {
    return (
      <main className="page-shell" aria-busy="true">
        <div className="skeleton" style={{ height: 40, width: "35%", marginBottom: 20 }} />
        <div className="skeleton" style={{ height: 110, marginBottom: 24 }} />
        <div className="skeleton" style={{ height: 180 }} />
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
            <Link to={`/sprint?sprint=${activeSprint.id}`} className="btn btn--primary">
              Ver mi calendario
            </Link>
          ) : (
            <Link to={activeActivities.length > 0 ? "/pareto" : "/actividades"} className="btn btn--primary">
              {activeActivities.length > 0 ? "Armar mi semana →" : "Agregar actividades →"}
            </Link>
          )}
          <Link to="/actividades" className="btn btn--ghost">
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
      </section>

      <section className="dash-block">
        <div className="dash-block__head">
          <h2>Tu semana</h2>
          {activeSprint ? (
            <Link to={`/sprint?sprint=${activeSprint.id}`} className="link-button">
              Abrir calendario completo →
            </Link>
          ) : (
            <Link to="/pareto" className="link-button">
              Generar calendario →
            </Link>
          )}
        </div>

        {calendarOutOfSync && (
          <div className="notice notice--warn" style={{ marginBottom: 14 }}>
            <span>Tus actividades cambiaron desde que generaste este horario.</span>
            <Link to="/pareto" className="link-button">
              Actualizar horario →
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
                <span className="dash-day__hours">{day.loadHours} h agendadas</span>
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
            <Link to="/actividades" className="link-button">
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
                  <span className="dash-list__tag">{a.pillar_name}</span>
                  <span className="dash-list__val">{formatHours(a.target_min_week)}/sem</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="dash-stack">
          {deliverables.length > 0 && (
            <section className="dash-card">
              <div className="dash-card__head">
                <h3>Avance semanal</h3>
                {activeSprint && (
                  <Link to={`/sprint?sprint=${activeSprint.id}`} className="link-button">
                    Actualizar
                  </Link>
                )}
              </div>
              <div className="dash-stack" style={{ gap: 12 }}>
                {deliverables.slice(0, 4).map((item, idx) => {
                  const pct =
                    item.quota_min > 0
                      ? Math.min(100, Math.round((item.done_min / item.quota_min) * 100))
                      : 0;
                  return (
                    <div key={`${item.activity}-${idx}`} className="dash-prog">
                      <div className="dash-prog__row">
                        <span>{item.activity}</span>
                        <span className="mono">{pct}%</span>
                      </div>
                      <div className="dash-day__bar">
                        <div style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="dash-card">
            <h3>¿Surgió un imprevisto?</h3>
            <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
              Cuéntale al asistente qué cambió y te mostrará el ajuste antes de aplicarlo.
            </p>
            <div>
              <Link to="/asistente" className="btn btn--primary">
                Abrir asistente
              </Link>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
