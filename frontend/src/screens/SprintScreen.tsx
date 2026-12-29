import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiDownload, apiRequest, errorMessage } from "../api/client";
import type { Deliverable, Sprint, SprintBlock } from "../api/types";
import CrisisPanel from "../components/CrisisPanel";
import { formatNumber } from "../lib/format";

const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const ENERGY_LABELS: Record<string, string> = {
  high: "Alta",
  medium: "Media",
  low: "Baja",
  rest: "Descanso",
  urgent: "Urgente",
  fixed: "Fijo",
};

function isUrgentBlock(block: SprintBlock): boolean {
  return (
    Boolean(block.is_urgent) ||
    block.energy === "urgent" ||
    block.kind === "urgent_event" ||
    block.activity_id <= 0
  );
}

function formatMinutes(min: number): string {
  const normalized = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = Math.round(normalized % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatDayDate(startDate: string, offset: number): string {
  const date = new Date(`${startDate}T12:00:00`);
  if (Number.isNaN(date.getTime())) return `Día ${offset + 1}`;
  date.setDate(date.getDate() + offset);
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

function formatLongDate(startDate: string): string {
  const date = new Date(`${startDate}T12:00:00`);
  if (Number.isNaN(date.getTime())) return startDate;
  return date.toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function sprintLabel(sprint: Sprint): string {
  if (sprint.label === "B") return "Plan B";
  if (sprint.label === "IA") return "Plan IA";
  if (sprint.label) return sprint.label;
  return sprint.blocks_json && sprint.blocks_json.length > 0 ? "Plan A" : "Borrador";
}

function WeekSchedule({
  weekNumber,
  startDate,
  blocksByDay,
  dayOffset,
}: {
  weekNumber: number;
  startDate: string;
  blocksByDay: SprintBlock[][];
  dayOffset: number;
}) {
  return (
    <section className="week-column" aria-labelledby={`week-${weekNumber}-title`}>
      <div className="week-column__head">
        <h3 id={`week-${weekNumber}-title`}>Semana {weekNumber}</h3>
        <span className="mono muted">
          {formatDayDate(startDate, dayOffset)} — {formatDayDate(startDate, dayOffset + 6)}
        </span>
      </div>
      <ol className="day-list">
        {Array.from({ length: 7 }, (_, i) => dayOffset + i).map((day) => {
          const blocks = blocksByDay[day] ?? [];
          return (
            <li key={day} className="day-card">
              <div className="day-card__head">
                <span className="day-card__num mono">DÍA {day + 1}</span>
                <span className="day-card__date">{formatDayDate(startDate, day)}</span>
              </div>
              {blocks.length === 0 ? (
                <p className="day-empty">Sin bloques · día libre</p>
              ) : (
                <ul className="block-list">
                  {blocks.map((block, idx) => {
                    const dayDelta =
                      Math.floor(block.end_min / 1440) - Math.floor(block.start_min / 1440);
                    const urgent = isUrgentBlock(block);
                    const tagKey = urgent ? "urgent" : block.energy || "medium";
                    return (
                      <li
                        key={`${block.activity_id}-${block.start_min}-${block.end_min}-${idx}`}
                        className={`block-row${urgent ? " block-row--urgent" : ""}`}
                      >
                        <span className="block-time mono">
                          {formatMinutes(block.start_min)}–{formatMinutes(block.end_min)}
                          {dayDelta > 0 ? ` +${dayDelta}d` : ""}
                        </span>
                        <span className="block-body">
                          <span className="block-name">{block.name}</span>
                          <span className={`energy-tag energy-tag--${tagKey}`}>
                            {ENERGY_LABELS[tagKey] || tagKey}
                          </span>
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
  const [value, setValue] = useState(String(item.done_min));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setValue(String(item.done_min));
    setSaved(false);
  }, [item.done_min, item.activity, index]);

  const dirty = value !== String(item.done_min);
  const pct = item.quota_min > 0 ? Math.min(100, (item.done_min / item.quota_min) * 100) : 0;
  const complete = item.quota_min > 0 && item.done_min >= item.quota_min;

  const save = async () => {
    setError(null);
    setSaved(false);
    if (!/^\d+$/.test(value.trim())) {
      setError("Ingresa un entero no negativo.");
      return;
    }
    const done = Number(value.trim());
    if (!Number.isSafeInteger(done) || done > 10080) {
      setError("El avance debe estar entre 0 y 10,080 minutos.");
      return;
    }
    setBusy(true);
    try {
      const updated = await apiRequest<Deliverable>(
        `/api/sprints/${sprintId}/deliverables/${index}/progress`,
        { method: "POST", body: { done_min: done } },
      );
      onUpdated(index, { ...item, ...updated });
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="deliverable-row">
      <div className="deliverable-row__head">
        <div className="deliverable-row__title">
          <strong>{item.activity}</strong>
          <span className="deliverable-row__meta mono">
            {item.week ? `Semana ${item.week} · ` : ""}
            meta {formatNumber(item.quota_min)} min
          </span>
        </div>
        <span className={`badge ${complete ? "badge--ok" : "badge--neutral"}`}>
          {formatNumber(item.done_min)} / {formatNumber(item.quota_min)} min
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
      <div className="deliverable-row__controls">
        <label className="sr-only" htmlFor={`deliv-${sprintId}-${index}`}>
          Minutos completados de {item.activity}
        </label>
        <input
          id={`deliv-${sprintId}-${index}`}
          type="number"
          min={0}
          max={10080}
          step={5}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setSaved(false);
          }}
        />
        <button
          type="button"
          className="btn btn--sm"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          {busy ? "Guardando…" : "Guardar avance"}
        </button>
        {saved && !dirty && (
          <span className="deliverable-row__saved" role="status">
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
  onSelectSprint,
  onDeliverableUpdated,
  onPlanBCreated,
}: {
  active: Sprint;
  sprints: Sprint[];
  onSelectSprint: (id: number) => void;
  onDeliverableUpdated: (sprintId: number, index: number, updated: Deliverable) => void;
  onPlanBCreated: (planB: Sprint) => void;
}) {
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const blocksByDay = useMemo(() => {
    const days: SprintBlock[][] = Array.from({ length: 14 }, () => []);
    for (const block of active.blocks_json ?? []) {
      const day = Number.isInteger(block.day) ? block.day : Math.floor(block.start_min / 1440);
      if (day >= 0 && day < 14) days[day].push(block);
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
  const parentSprint = active.parent_sprint_id
    ? sprints.find((s) => s.id === active.parent_sprint_id) ?? null
    : null;

  const download = async (fmt: "ics" | "csv" | "json") => {
    setExportError(null);
    setExporting(fmt);
    try {
      const blob = await apiDownload(`/api/sprints/${active.id}/export.${fmt}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `pareto-life-sprint-${active.id}.${fmt}`;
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
      <div className="sprint-toolbar">
        <div className="field field--inline">
          <label htmlFor="sprint-select">Sprint</label>
          <select
            id="sprint-select"
            value={active.id}
            onChange={(e) => onSelectSprint(Number(e.target.value))}
          >
            {sprints.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.id} · {sprintLabel(s)} · {s.start_date}
              </option>
            ))}
          </select>
        </div>
        <div className="export-actions" role="group" aria-label="Exportar sprint">
          <button
            type="button"
            className="btn btn--sm"
            disabled={!hasPlan || exporting !== null}
            onClick={() => void download("ics")}
          >
            {exporting === "ics" ? "Generando…" : "Descargar .ics"}
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled={!hasPlan || exporting !== null}
            onClick={() => void download("csv")}
          >
            {exporting === "csv" ? "Generando…" : "Descargar .csv"}
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled={!hasPlan || exporting !== null}
            onClick={() => void download("json")}
          >
            {exporting === "json" ? "Generando…" : "Descargar .json"}
          </button>
        </div>
      </div>
      {exportError && (
        <div className="notice notice--error" role="alert">
          {exportError}
        </div>
      )}

      <dl className="stat-strip">
        <div>
          <dt>Inicio</dt>
          <dd>{formatLongDate(active.start_date)}</dd>
        </div>
        <div>
          <dt>Zona horaria</dt>
          <dd className="mono">{active.timezone}</dd>
        </div>
        <div>
          <dt>Plan</dt>
          <dd>
            <span className="badge badge--accent">{sprintLabel(active)}</span>
          </dd>
        </div>
        <div>
          <dt>Bloques</dt>
          <dd className="num">{active.blocks_json?.length ?? 0}</dd>
        </div>
      </dl>

      <div className="sprint-lineage">
        <span className="label">Linaje</span>
        {parentSprint ? (
          <button
            type="button"
            className="link-button"
            onClick={() => onSelectSprint(parentSprint.id)}
          >
            Plan origen: #{parentSprint.id} · {sprintLabel(parentSprint)}
          </button>
        ) : active.parent_sprint_id ? (
          <span className="muted">Plan origen: #{active.parent_sprint_id}</span>
        ) : (
          <span className="muted">Plan original sin sprint padre</span>
        )}
        {active.status !== "active" && <span className="badge badge--neutral">{active.status}</span>}
      </div>

      {energyRelaxed && (
        <div className="notice notice--warn" role="status" style={{ marginBottom: "var(--space-4)" }}>
          <strong>Energía relajada:</strong> el calendario se generó relajando las preferencias de
          energía (restricción dura de energía no alcanzable). Revisa los bloques antes de
          comprometerte.
        </div>
      )}

      {!hasPlan ? (
        <div className="empty">
          <h3>Este sprint aún no tiene calendario</h3>
          <p className="muted">
            Es un borrador creado desde el asistente o sin punto elegido. Ve a la frontera y elige
            un punto para generar los 14 días.
          </p>
          <Link to="/pareto" className="btn btn--primary" style={{ marginTop: "var(--space-4)" }}>
            Ir a la frontera
          </Link>
        </div>
      ) : (
        <>
          <section className="section" aria-labelledby="calendario-title">
            <div className="section__head">
              <h2 id="calendario-title">Calendario de 14 días</h2>
              <span className="index">01 / 03</span>
            </div>
            <div className="weeks-grid">
              <WeekSchedule
                weekNumber={1}
                startDate={active.start_date}
                blocksByDay={blocksByDay}
                dayOffset={0}
              />
              <WeekSchedule
                weekNumber={2}
                startDate={active.start_date}
                blocksByDay={blocksByDay}
                dayOffset={7}
              />
            </div>
          </section>

          <section className="section" aria-labelledby="entregables-title">
            <div className="section__head">
              <h2 id="entregables-title">Entregables</h2>
              <span className="index">02 / 03</span>
            </div>
            {deliverables.length === 0 ? (
              <p className="muted">Este plan no tiene entregables de seguimiento.</p>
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

          <section className="section" aria-labelledby="crisis-sprint-title">
            <div className="section__head">
              <h2 id="crisis-sprint-title">Crisis → Plan B</h2>
              <span className="index">03 / 03</span>
            </div>
            <p className="lede section-lede">
              Pierde capacidad o bloquea una ventana y genera un Plan B enlazado a este plan, con el
              diff exacto de sacrificios.
            </p>
            <CrisisPanel
              key={active.id}
              sprint={active}
              onCreated={onPlanBCreated}
              onOpenSprint={onSelectSprint}
            />
          </section>
        </>
      )}
    </>
  );
}

export default function SprintScreen() {
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiRequest<Sprint[]>("/api/sprints");
      setSprints(list);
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
          <div className="page-head__eyebrow">03 — Sprint de 2 semanas</div>
          <h1>Dos semanas, minuto a minuto</h1>
          <p className="lede">
            Semana 1 y Semana 2 con bloques fechados, checklist de entregables con avance acumulado y
            exportación a calendario (.ics), hoja de cálculo (.csv) o JSON.
          </p>
        </div>
        <Link to="/pareto" className="btn btn--ghost">
          Explorar frontera
        </Link>
      </div>

      {loading && (
        <div aria-busy="true" style={{ marginTop: "var(--space-6)" }}>
          <div className="skeleton" style={{ height: 72, marginBottom: 16 }} />
          <div className="skeleton" style={{ height: 320 }} />
          <p className="muted" style={{ marginTop: 16 }}>
            Cargando sprints…
          </p>
        </div>
      )}

      {!loading && error && (
        <div style={{ marginTop: "var(--space-6)" }}>
          <div className="notice notice--error" role="alert">
            No se pudieron cargar tus sprints: {error}
          </div>
          <button type="button" className="btn" style={{ marginTop: 16 }} onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      )}

      {!loading && !error && !active && (
        <div className="empty" style={{ marginTop: "var(--space-8)" }}>
          <h3>Todavía no tienes un sprint</h3>
          <p className="muted">
            Explora la frontera de Pareto, elige un punto y crea tu primer sprint de 14 días.
          </p>
          <Link to="/pareto" className="btn btn--primary" style={{ marginTop: "var(--space-4)" }}>
            Ir a la frontera
          </Link>
        </div>
      )}

      {!loading && !error && active && (
        <div style={{ marginTop: "var(--space-6)" }}>
          <SprintView
            active={active}
            sprints={sprints}
            onSelectSprint={selectSprint}
            onDeliverableUpdated={handleDeliverableUpdated}
            onPlanBCreated={handlePlanBCreated}
          />
        </div>
      )}
    </main>
  );
}
