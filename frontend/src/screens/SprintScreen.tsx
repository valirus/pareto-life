import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiDownload, apiRequest, errorMessage } from "../api/client";
import type { Activity, Deliverable, Sprint, SprintBlock } from "../api/types";
import CrisisPanel from "../components/CrisisPanel";
import { formatClock, formatHours, softTint } from "../lib/format";

type WeekView = "both" | "w1" | "w2";

const WEEKDAYS_LONG = [
  "domingo",
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
];
const WEEKDAYS_SHORT = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS_SHORT = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

const FALLBACK_COLORS: Record<string, string> = {
  high: "#9A3412",
  medium: "#2B547E",
  low: "#5B5876",
  rest: "#2F6F4E",
};

function formatDayShort(startDate: string, offset: number): string {
  const date = new Date(`${startDate}T12:00:00`);
  if (Number.isNaN(date.getTime())) return `Día ${offset + 1}`;
  date.setDate(date.getDate() + offset);
  return `${WEEKDAYS_SHORT[date.getDay()]} ${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`;
}

function formatDayTitle(startDate: string, offset: number): string {
  const date = new Date(`${startDate}T12:00:00`);
  if (Number.isNaN(date.getTime())) return `Día ${offset + 1}`;
  date.setDate(date.getDate() + offset);
  return `${WEEKDAYS_LONG[date.getDay()]} ${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`;
}

function sprintFriendlyLabel(sprint: Sprint): string {
  if (sprint.label === "B") return "Plan B";
  if (sprint.label === "IA") return "Ajustado con asistente";
  if (sprint.label) return sprint.label;
  return sprint.blocks_json && sprint.blocks_json.length > 0 ? "Plan principal" : "Borrador";
}

function minutesToHoursInput(minutes: number): string {
  return String(Math.round((minutes / 60) * 100) / 100);
}

function parseHoursInput(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned || !/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const hrs = Number(cleaned);
  if (!Number.isFinite(hrs) || hrs < 0) return null;
  return Math.min(10080, Math.round(hrs * 60));
}

function WeekSchedule({
  weekNumber,
  startDate,
  blocksByDay,
  dayOffset,
  colorByActivityId,
}: {
  weekNumber: number;
  startDate: string;
  blocksByDay: SprintBlock[][];
  dayOffset: number;
  colorByActivityId: Map<number, { color: string; pillar: string }>;
}) {
  return (
    <section className="week-column" aria-labelledby={`week-${weekNumber}-title`}>
      <div className="week-column__head">
        <h3 id={`week-${weekNumber}-title`}>Semana {weekNumber}</h3>
        <span className="muted" style={{ fontSize: "var(--text-xs)" }}>
          {formatDayShort(startDate, dayOffset)} — {formatDayShort(startDate, dayOffset + 6)}
        </span>
      </div>

      <ol className="day-list">
        {Array.from({ length: 7 }, (_, i) => dayOffset + i).map((day) => {
          const blocks = blocksByDay[day] ?? [];
          const dayTotalMin = blocks.reduce((sum, b) => sum + Math.max(0, b.end_min - b.start_min), 0);

          return (
            <li key={day} className="day-card">
              <div className="day-card__head">
                <span className="day-card__title">{formatDayTitle(startDate, day)}</span>
                <span className="day-card__sub num">
                  {blocks.length > 0 ? formatHours(dayTotalMin) : "Libre"}
                </span>
              </div>

              {blocks.length === 0 ? (
                <p className="day-empty">Sin actividades programadas</p>
              ) : (
                <ul className="block-list">
                  {blocks.map((block, idx) => {
                    const dayDelta =
                      Math.floor(block.end_min / 1440) - Math.floor(block.start_min / 1440);
                    const durationMin = Math.max(0, block.end_min - block.start_min);
                    const meta = colorByActivityId.get(block.activity_id);
                    const accent = meta?.color ?? FALLBACK_COLORS[block.energy] ?? "#52525b";

                    return (
                      <li
                        key={`${block.activity_id}-${block.start_min}-${idx}`}
                        className="block-row"
                        style={{
                          background: softTint(accent, 0.09),
                          borderLeftColor: accent,
                        }}
                        title={meta?.pillar ? `${block.name} · ${meta.pillar}` : block.name}
                      >
                        <span className="block-time mono">
                          {formatClock(block.start_min)}–{formatClock(block.end_min)}
                          {dayDelta > 0 ? ` +${dayDelta}d` : ""}
                        </span>
                        <span className="block-card">
                          <span className="block-card__name">{block.name}</span>
                          <span className="block-card__dur num">{formatHours(durationMin)}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function DeliverableRow({
  sprintId,
  index,
  item,
  onUpdated,
}: {
  sprintId: number;
  index: number;
  item: Deliverable;
  onUpdated: (index: number, updated: Deliverable) => void;
}) {
  const [hoursValue, setHoursValue] = useState(() => minutesToHoursInput(item.done_min));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setHoursValue(minutesToHoursInput(item.done_min));
    setSaved(false);
  }, [item.done_min, item.activity, index]);

  const complete = item.quota_min > 0 && item.done_min >= item.quota_min;
  const pct = item.quota_min > 0 ? Math.min(100, (item.done_min / item.quota_min) * 100) : 0;
  const parsedCurrent = parseHoursInput(hoursValue);
  const dirty = parsedCurrent !== null && parsedCurrent !== item.done_min;

  const persistProgress = async (nextDoneMin: number) => {
    setError(null);
    setSaved(false);
    setBusy(true);
    try {
      const updated = await apiRequest<Deliverable>(
        `/api/sprints/${sprintId}/deliverables/${index}/progress`,
        { method: "POST", body: { done_min: nextDoneMin } },
      );
      onUpdated(index, { ...item, ...updated });
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = () => {
    const nextDone = complete ? 0 : item.quota_min;
    void persistProgress(nextDone);
  };

  const handleSaveManual = () => {
    if (parsedCurrent === null) {
      setError("Escribe un número válido de horas.");
      return;
    }
    void persistProgress(parsedCurrent);
  };

  return (
    <li className="deliverable-card">
      <div className="deliverable-card__top">
        <label className="deliverable-check">
          <input
            type="checkbox"
            checked={complete}
            disabled={busy}
            onChange={handleToggle}
          />
          <span>
            <span
              className="deliverable-check__title"
              style={complete ? { textDecoration: "line-through", opacity: 0.7 } : undefined}
            >
              {item.activity}
            </span>
            <span className="deliverable-check__meta">
              {item.week ? `Semana ${item.week} · ` : ""}
              Meta: {formatHours(item.quota_min)}
            </span>
          </span>
        </label>

        <span className={`badge ${complete ? "badge--ok" : "badge--neutral"} num`}>
          {formatHours(item.done_min)} / {formatHours(item.quota_min)}
        </span>
      </div>

      <div
        className="progress-track"
        role="progressbar"
        aria-label={`Avance de ${item.activity}`}
        aria-valuemin={0}
        aria-valuemax={item.quota_min}
        aria-valuenow={Math.min(item.done_min, item.quota_min)}
      >
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>

      <div className="deliverable-card__controls">
        <label
          htmlFor={`deliv-${sprintId}-${index}`}
          className="muted"
          style={{ fontSize: "var(--text-xs)" }}
        >
          Horas hechas:
        </label>
        <input
          id={`deliv-${sprintId}-${index}`}
          type="text"
          inputMode="decimal"
          value={hoursValue}
          onChange={(e) => {
            setHoursValue(e.target.value);
            setSaved(false);
          }}
        />
        {dirty && (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy}
            onClick={handleSaveManual}
          >
            {busy ? "Guardando…" : "Guardar"}
          </button>
        )}
        {saved && !dirty && (
          <span className="badge badge--ok" role="status">
            Guardado
          </span>
        )}
      </div>

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

function SprintView({
  active,
  sprints,
  activities,
  onSelectSprint,
  onDeliverableUpdated,
  onPlanBCreated,
}: {
  active: Sprint;
  sprints: Sprint[];
  activities: Activity[];
  onSelectSprint: (id: number) => void;
  onDeliverableUpdated: (sprintId: number, index: number, updated: Deliverable) => void;
  onPlanBCreated: (planB: Sprint) => void;
}) {
  const [weekView, setWeekView] = useState<WeekView>("both");
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [crisisOpen, setCrisisOpen] = useState(false);

  useEffect(() => {
    if (!crisisOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCrisisOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [crisisOpen]);

  const colorByActivityId = useMemo(() => {
    const map = new Map<number, { color: string; pillar: string }>();
    for (const act of activities) {
      map.set(act.id, {
        color: act.pillar_color ?? "#52525b",
        pillar: act.pillar_name ?? "General",
      });
    }
    return map;
  }, [activities]);

  const blocksByDay = useMemo(() => {
    const days: SprintBlock[][] = Array.from({ length: 14 }, () => []);
    for (const block of active.blocks_json ?? []) {
      if (block.day >= 0 && block.day < 14) days[block.day].push(block);
    }
    for (const day of days) {
      day.sort((a, b) => a.start_min - b.start_min || a.end_min - b.end_min);
    }
    return days;
  }, [active]);

  const choice = active.pareto_choice_json as { energy_relaxed?: unknown } | null;
  const energyRelaxed = Boolean(choice?.energy_relaxed);
  const hasPlan = Boolean(active.blocks_json && active.blocks_json.length > 0);
  const deliverables = active.deliverables_json ?? [];
  const completedCount = deliverables.filter((d) => d.quota_min > 0 && d.done_min >= d.quota_min).length;
  const parentSprint = active.parent_sprint_id
    ? sprints.find((s) => s.id === active.parent_sprint_id) ?? null
    : null;

  const download = async (fmt: "ics" | "csv") => {
    setExportError(null);
    setExporting(fmt);
    try {
      const blob = await apiDownload(`/api/sprints/${active.id}/export.${fmt}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `pareto-life-plan-${active.id}.${fmt}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setExporting(null);
    }
  };

  return (
    <>
      <div className="sprint-topbar">
        <div className="field field--inline">
          <label htmlFor="sprint-select">Plan</label>
          <select
            id="sprint-select"
            value={active.id}
            onChange={(e) => onSelectSprint(Number(e.target.value))}
          >
            {sprints.map((s) => (
              <option key={s.id} value={s.id}>
                {sprintFriendlyLabel(s)} · {formatDayShort(s.start_date, 0)}
              </option>
            ))}
          </select>
        </div>

        <div className="sprint-topbar__actions">
          {hasPlan && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setCrisisOpen(true)}
            >
              Ajustar por imprevisto
            </button>
          )}
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={!hasPlan || exporting !== null}
            onClick={() => void download("csv")}
          >
            {exporting === "csv" ? "Exportando…" : "CSV"}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!hasPlan || exporting !== null}
            onClick={() => void download("ics")}
          >
            {exporting === "ics" ? "Generando…" : "Exportar calendario (.ics)"}
          </button>
        </div>
      </div>

      {exportError && (
        <div className="notice notice--error" role="alert" style={{ marginBottom: "var(--space-4)" }}>
          {exportError}
        </div>
      )}

      {parentSprint && (
        <p className="muted" style={{ fontSize: "var(--text-xs)", marginBottom: "var(--space-4)" }}>
          Ajustado desde{" "}
          <button
            type="button"
            className="link-button"
            onClick={() => onSelectSprint(parentSprint.id)}
          >
            {sprintFriendlyLabel(parentSprint)} ({formatDayShort(parentSprint.start_date, 0)})
          </button>
        </p>
      )}

      {energyRelaxed && (
        <div className="notice notice--warn" role="status" style={{ marginBottom: "var(--space-4)" }}>
          <span>
            Para encajar todas tus horas, algunas sesiones se ubicaron fuera de su franja ideal.
            Revísalas antes de exportarlas a tu calendario.
          </span>
        </div>
      )}

      {!hasPlan ? (
        <div className="empty">
          <h3>Este plan todavía no tiene horario generado</h3>
          <p className="muted">
            Elige una opción en el paso anterior para distribuir tus bloques en las próximas dos
            semanas.
          </p>
          <Link to="/pareto" className="btn btn--primary">
            Elegir un plan
          </Link>
        </div>
      ) : (
        <>
          <section aria-labelledby="calendario-title">
            <div className="section__head">
              <div>
                <h2 id="calendario-title">Calendario de 14 días</h2>
                <p className="section__subtitle">
                  Horarios locales en {active.timezone}
                </p>
              </div>

              <div className="segmented" role="group" aria-label="Filtrar semanas">
                <button
                  type="button"
                  className={`segmented__btn${weekView === "both" ? " active" : ""}`}
                  onClick={() => setWeekView("both")}
                >
                  14 días
                </button>
                <button
                  type="button"
                  className={`segmented__btn${weekView === "w1" ? " active" : ""}`}
                  onClick={() => setWeekView("w1")}
                >
                  Semana 1
                </button>
                <button
                  type="button"
                  className={`segmented__btn${weekView === "w2" ? " active" : ""}`}
                  onClick={() => setWeekView("w2")}
                >
                  Semana 2
                </button>
              </div>
            </div>

            <div
              className="weeks-grid"
              style={weekView === "both" ? undefined : { gridTemplateColumns: "1fr" }}
            >
              {(weekView === "both" || weekView === "w1") && (
                <WeekSchedule
                  weekNumber={1}
                  startDate={active.start_date}
                  blocksByDay={blocksByDay}
                  dayOffset={0}
                  colorByActivityId={colorByActivityId}
                />
              )}
              {(weekView === "both" || weekView === "w2") && (
                <WeekSchedule
                  weekNumber={2}
                  startDate={active.start_date}
                  blocksByDay={blocksByDay}
                  dayOffset={7}
                  colorByActivityId={colorByActivityId}
                />
              )}
            </div>
          </section>

          <section className="section" aria-labelledby="entregables-title">
            <div className="section__head">
              <div>
                <h2 id="entregables-title">Entregables de estas dos semanas</h2>
                <p className="section__subtitle">
                  Marca cada meta al completarla o registra las horas avanzadas.
                </p>
              </div>
              {deliverables.length > 0 && (
                <span className="badge badge--neutral num">
                  {completedCount} de {deliverables.length} completados
                </span>
              )}
            </div>

            {deliverables.length === 0 ? (
              <p className="muted">Este plan no incluye metas de seguimiento por separado.</p>
            ) : (
              <ul className="deliverable-list">
                {deliverables.map((item, index) => (
                  <DeliverableRow
                    key={`${item.activity_id ?? item.activity}-${index}`}
                    sprintId={active.id}
                    index={index}
                    item={item}
                    onUpdated={(idx, updated) => onDeliverableUpdated(active.id, idx, updated)}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {crisisOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCrisisOpen(false);
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="crisis-modal-title"
          >
            <div className="modal__head">
              <div>
                <span className="label">Ajuste rápido</span>
                <h2 id="crisis-modal-title" style={{ marginTop: 2 }}>
                  Ajustar por imprevisto
                </h2>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setCrisisOpen(false)}
              >
                Cerrar
              </button>
            </div>
            <div className="modal__body">
              <p className="muted" style={{ fontSize: "var(--text-sm)", marginBottom: "var(--space-4)" }}>
                Tu plan actual no se borra. Calcularemos una copia alternativa (Plan B) para que veas
                exactamente qué horas cambian antes de adoptarla.
              </p>
              <CrisisPanel
                key={active.id}
                sprint={active}
                onCreated={onPlanBCreated}
                onOpenSprint={(id) => {
                  onSelectSprint(id);
                  setCrisisOpen(false);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function SprintScreen() {
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, acts] = await Promise.all([
        apiRequest<Sprint[]>("/api/sprints"),
        apiRequest<Activity[]>("/api/activities").catch(() => [] as Activity[]),
      ]);
      setSprints(list);
      setActivities(acts);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const queryId = params.get("sprint");
  const active = useMemo(() => {
    if (sprints.length === 0) return null;
    if (queryId) {
      const found = sprints.find((s) => s.id === Number(queryId));
      if (found) return found;
    }
    return sprints.find((s) => s.blocks_json && s.blocks_json.length > 0) ?? sprints[0];
  }, [sprints, queryId]);

  const selectSprint = (id: number) => {
    setParams({ sprint: String(id) }, { replace: true });
  };

  const handleDeliverableUpdated = (sprintId: number, index: number, updated: Deliverable) => {
    setSprints((prev) =>
      prev.map((sprint) => {
        if (sprint.id !== sprintId) return sprint;
        const list = [...(sprint.deliverables_json ?? [])];
        list[index] = updated;
        return { ...sprint, deliverables_json: list };
      }),
    );
  };

  const handlePlanBCreated = (planB: Sprint) => {
    setSprints((prev) => [planB, ...prev.filter((s) => s.id !== planB.id)]);
  };

  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <div className="page-head__eyebrow">Paso 3 de 3 · Mi horario</div>
          <h1>Tus próximas dos semanas</h1>
          <p className="lede">
            Consulta cada bloque por día, marca tus metas conforme avanzas y exporta tu horario
            directamente a Google Calendar, Apple Calendar u Outlook.
          </p>
        </div>
        <div className="page-head__actions">
          <Link to="/pareto" className="btn btn--ghost">
            ← Opciones de plan
          </Link>
        </div>
      </div>

      {loading && (
        <div aria-busy="true">
          <div className="skeleton" style={{ height: 56, marginBottom: 16 }} />
          <div className="skeleton" style={{ height: 340 }} />
          <p className="muted" style={{ marginTop: 16 }}>
            Cargando tu horario…
          </p>
        </div>
      )}

      {!loading && error && (
        <div className="notice notice--error" role="alert">
          <span>No se pudo cargar tu horario: {error}</span>
          <button type="button" className="btn btn--sm" onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      )}

      {!loading && !error && !active && (
        <div className="empty">
          <h3>Todavía no tienes un horario creado</h3>
          <p className="muted">
            Ve al paso de Opciones de plan, elige el que mejor se adapte a ti y genera tus 14 días.
          </p>
          <Link to="/pareto" className="btn btn--primary">
            Ver opciones de plan
          </Link>
        </div>
      )}

      {!loading && !error && active && (
        <SprintView
          active={active}
          sprints={sprints}
          activities={activities}
          onSelectSprint={selectSprint}
          onDeliverableUpdated={handleDeliverableUpdated}
          onPlanBCreated={handlePlanBCreated}
        />
      )}
    </main>
  );
}
