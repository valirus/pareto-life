import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiDownload, apiRequest, errorMessage } from "../api/client";
import type { Deliverable, Sprint, SprintBlock } from "../api/types";
import CrisisPanel from "../components/CrisisPanel";
import BlockEditor from "../components/BlockEditor";
import { dayOffsetFromToday } from "../lib/format";

const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const HOUR_HEIGHT = 44;

interface IndexedBlock {
  block: SprintBlock;
  index: number;
}

function formatMinutes(min: number): string {
  const mNorm = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(mNorm / 60);
  const m = Math.round(mNorm % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function getDayInfo(startDate: string, offset: number) {
  const d = new Date(`${startDate}T12:00:00`);
  if (Number.isNaN(d.getTime())) {
    return { weekday: `D${offset + 1}`, dayNum: offset + 1, month: "", isToday: false };
  }
  d.setDate(d.getDate() + offset);
  const now = new Date();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  return {
    weekday: WEEKDAYS[d.getDay()],
    dayNum: d.getDate(),
    month: MONTHS[d.getMonth()],
    isToday,
  };
}

function formatRange(startDate: string, fromOffset: number, toOffset: number): string {
  const a = getDayInfo(startDate, fromOffset);
  const b = getDayInfo(startDate, toOffset);
  if (a.month === b.month) return `${a.dayNum}–${b.dayNum} ${a.month}`;
  return `${a.dayNum} ${a.month} – ${b.dayNum} ${b.month}`;
}

function formatCreatedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (sameDay) return `Hoy ${hh}:${mm}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${hh}:${mm}`;
}

function sprintOriginLabel(sprint: Sprint): string {
  if (sprint.label === "IA") return "Asistente IA";
  if (sprint.label === "B") return "Imprevisto";
  if (sprint.label) return sprint.label;
  return "Planificar";
}

function isUrgentBlock(block: SprintBlock): boolean {
  return Boolean(block.is_urgent) || block.activity_id <= 0 || block.energy === "urgent" || block.energy === "fixed";
}

function blockTone(block: SprintBlock): string {
  if (block.done) return "gcal-event--done";
  if (isUrgentBlock(block)) return "gcal-event--urgent";
  const lower = block.name.toLowerCase();
  if (lower.includes("dormir") || block.energy === "rest") return "gcal-event--rest";
  if (lower.includes("comer")) return "gcal-event--meal";
  if (block.energy === "high") return "gcal-event--high";
  if (block.energy === "low") return "gcal-event--low";
  return "gcal-event--medium";
}

function HorizontalWeekCalendar({
  startDate,
  blocksByDay,
  dayOffset,
  onSelectBlock,
}: {
  startDate: string;
  blocksByDay: IndexedBlock[][];
  dayOffset: number;
  onSelectBlock: (item: IndexedBlock) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => dayOffset + i);

  const startHour = useMemo(() => {
    let minH = 6;
    for (const d of days) {
      for (const { block: b } of blocksByDay[d] ?? []) {
        const tod = b.start_min - b.day * 1440;
        if (tod >= 0 && tod < minH * 60) {
          minH = Math.max(0, Math.floor(tod / 60));
        }
      }
    }
    return minH;
  }, [blocksByDay, days]);

  const endHour = 24;
  const totalHours = endHour - startHour;
  const hours = Array.from({ length: totalHours }, (_, i) => startHour + i);
  const gridHeight = totalHours * HOUR_HEIGHT;

  return (
    <div className="gcal-wrap">
      <div className="gcal">
        <div className="gcal-header">
          <div className="gcal-corner" />
          {days.map((day) => {
            const info = getDayInfo(startDate, day);
            return (
              <div key={day} className={`gcal-day-head${info.isToday ? " is-today" : ""}`}>
                <span className="gcal-day-head__wk">{info.weekday}</span>
                <span className="gcal-day-head__num">{info.dayNum}</span>
              </div>
            );
          })}
        </div>

        <div className="gcal-body" style={{ height: gridHeight }}>
          <div className="gcal-times">
            {hours.map((h) => (
              <div key={h} className="gcal-time-slot" style={{ height: HOUR_HEIGHT }}>
                <span>{String(h).padStart(2, "0")}:00</span>
              </div>
            ))}
          </div>

          {days.map((day) => {
            const blocks = blocksByDay[day] ?? [];
            return (
              <div key={day} className="gcal-day-col">
                {hours.map((h) => (
                  <div key={h} className="gcal-hour-line" style={{ height: HOUR_HEIGHT }} />
                ))}

                {blocks.map((item) => {
                  const { block, index } = item;
                  const rawStartTod = block.start_min - block.day * 1440;
                  const rawEndTod = block.end_min - block.day * 1440;
                  const clampedStart = Math.max(startHour * 60, rawStartTod);
                  const clampedEnd = Math.min(endHour * 60, rawEndTod);
                  const visibleDur = Math.max(20, clampedEnd - clampedStart);

                  const topPx = ((clampedStart - startHour * 60) / 60) * HOUR_HEIGHT;
                  const heightPx = Math.max(22, (visibleDur / 60) * HOUR_HEIGHT - 2);
                  const crossesMidnight = rawEndTod > 1440;
                  const timeLabel = `${formatMinutes(block.start_min)}–${formatMinutes(block.end_min)}${crossesMidnight ? " (+1d)" : ""}`;
                  const compact = heightPx < 36;

                  return (
                    <button
                      key={`${block.activity_id}-${block.start_min}-${index}`}
                      type="button"
                      className={`gcal-event ${blockTone(block)}${compact ? " gcal-event--compact" : ""}`}
                      style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                      title={`${block.name} · ${timeLabel}`}
                      onClick={() => onSelectBlock(item)}
                    >
                      <span className="gcal-event__title">
                        {block.done ? "✓ " : isUrgentBlock(block) ? "● " : ""}
                        {block.name}
                      </span>
                      {!compact && <span className="gcal-event__time">{timeLabel}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function DayAgendaView({
  onEdit,
  startDate,
  blocksByDay,
  dayOffset,
  selectedDay,
  onSelectDay,
  onToggleDone,
  togglingIndex,
}: {
  startDate: string;
  blocksByDay: IndexedBlock[][];
  dayOffset: number;
  selectedDay: number;
  onSelectDay: (d: number) => void;
  onToggleDone: (index: number) => void;
  togglingIndex: number | null;
  onEdit: (index: number, block: SprintBlock) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => dayOffset + i);
  const items = blocksByDay[selectedDay] ?? [];

  return (
    <div className="agenda-mobile">
      <div className="agenda-day-strip" role="tablist" aria-label="Elegir día">
        {days.map((d) => {
          const info = getDayInfo(startDate, d);
          const count = (blocksByDay[d] ?? []).filter(({ block }) => block.done).length;
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={selectedDay === d}
              className={`agenda-day-pill${selectedDay === d ? " is-active" : ""}${info.isToday ? " is-today" : ""}`}
              onClick={() => onSelectDay(d)}
            >
              <span className="agenda-day-pill__wk">{info.weekday}</span>
              <strong className="agenda-day-pill__num">{info.dayNum}</strong>
              {count > 0 && <span className="agenda-day-pill__done">✓{count}</span>}
            </button>
          );
        })}
      </div>

      <div className="agenda-list">
        {items.length === 0 ? (
          <p className="muted" style={{ padding: 16 }}>
            Sin bloques programados para este día.
          </p>
        ) : (
          items.map(({ block, index }) => {
            const durH = Math.round(((block.end_min - block.start_min) / 60) * 10) / 10;
            const busy = togglingIndex === index;
            return (
              <div key={`${block.start_min}-${index}`} className={`agenda-item${block.done ? " is-done" : ""}`}>
                <button
                  type="button"
                  className={`agenda-check${block.done ? " is-checked" : ""}`}
                  disabled={busy}
                  aria-label={`Marcar ${block.name} como completado`}
                  onClick={() => onToggleDone(index)}
                >
                  {busy ? "…" : block.done ? "✓" : ""}
                </button>
                <div className="agenda-item__body">
                  <strong>{block.name}</strong>
                  <button type="button" className="link-button" onClick={() => onEdit(index, block)}>
                    Cambiar
                  </button>
                  <span className="muted">
                    {formatMinutes(block.start_min)}–{formatMinutes(block.end_min)} · {durH} h
                  </span>
                </div>
                <span className="agenda-item__status">
                  {block.done ? "Hecho" : "Pendiente"}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function DeliverableCard({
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
  const [busy, setBusy] = useState(false);
  const pct = item.quota_min > 0 ? Math.min(100, Math.round((item.done_min / item.quota_min) * 100)) : 0;
  const doneH = Math.round((item.done_min / 60) * 10) / 10;
  const quotaH = Math.round((item.quota_min / 60) * 10) / 10;

  const setMinutes = async (nextMin: number) => {
    const safe = Math.max(0, Math.min(10080, Math.round(nextMin)));
    setBusy(true);
    try {
      const updated = await apiRequest<Deliverable>(
        `/api/sprints/${sprintId}/deliverables/${index}/progress`,
        { method: "POST", body: { done_min: safe } },
      );
      onUpdated(index, { ...item, ...updated });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="deliverable-row">
      <div className="deliverable-row__head">
        <strong>{item.activity}</strong>
        <span className="muted">
          {doneH} / {quotaH} h ({pct}%)
        </span>
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="deliverable-quick-btns">
        <button
          type="button"
          className="chip"
          disabled={busy}
          onClick={() => void setMinutes(item.done_min + 30)}
        >
          +30m
        </button>
        <button
          type="button"
          className="chip"
          disabled={busy}
          onClick={() => void setMinutes(item.done_min + 60)}
        >
          +1h
        </button>
        {item.done_min < item.quota_min ? (
          <button
            type="button"
            className="chip chip--ok"
            disabled={busy}
            onClick={() => void setMinutes(item.quota_min)}
          >
            ✓ Completar
          </button>
        ) : (
          <button
            type="button"
            className="chip"
            disabled={busy}
            onClick={() => void setMinutes(0)}
          >
            Reiniciar
          </button>
        )}
      </div>
    </li>
  );
}

export default function SprintScreen() {
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [weekTab, setWeekTab] = useState<0 | 1>(0);
  const [viewMode, setViewMode] = useState<"week" | "day">(() =>
    typeof window !== "undefined" && window.innerWidth < 720 ? "day" : "week",
  );
  const [selectedDay, setSelectedDay] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [selectedBlock, setSelectedBlock] = useState<IndexedBlock | null>(null);
  const [togglingIndex, setTogglingIndex] = useState<number | null>(null);
  const [showCrisis, setShowCrisis] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"deleteOne" | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);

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

  const blocksByDay = useMemo(() => {
    const days: IndexedBlock[][] = Array.from({ length: 14 }, () => []);
    (active?.blocks_json ?? []).forEach((block, index) => {
      if (block.day >= 0 && block.day < 14) days[block.day].push({ block, index });
    });
    for (const day of days) {
      day.sort((a, b) => a.block.start_min - b.block.start_min);
    }
    return days;
  }, [active]);

  const activeId = active?.id;
  const activeStart = active?.start_date;
  useEffect(() => {
    if (activeId === undefined || !activeStart) return;
    if (queryId !== String(activeId)) setParams({ sprint: String(activeId) }, { replace: true });
  }, [activeId, activeStart, queryId, setParams]);

  useEffect(() => {
    if (!activeStart) return;
    const offset = dayOffsetFromToday(activeStart);
    const day = offset >= 0 && offset < 14 ? offset : 0;
    setWeekTab(day >= 7 ? 1 : 0);
    setSelectedDay(day);
    setActionError(null);
  }, [activeId, activeStart]);

  const selectSprint = (id: number) => {
    setSelectedBlock(null);
    setConfirmAction(null);
    setParams({ sprint: String(id) }, { replace: true });
  };

  const switchWeek = (wk: 0 | 1) => {
    setWeekTab(wk);
    setSelectedDay(wk === 0 ? 0 : 7);
    setSelectedBlock(null);
  };

  const toggleBlockDone = async (blockIndex: number) => {
    if (!active || togglingIndex !== null) return;
    setTogglingIndex(blockIndex);
    try {
      const updated = await apiRequest<Sprint>(
        `/api/sprints/${active.id}/blocks/${blockIndex}/toggle-done`,
        { method: "POST" },
      );
      setSprints((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (selectedBlock && selectedBlock.index === blockIndex && updated.blocks_json) {
        setSelectedBlock({ block: updated.blocks_json[blockIndex], index: blockIndex });
      }
      setActionError(null);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setTogglingIndex(null);
    }
  };

  const handleDeleteCurrent = async () => {
    if (!active) return;
    setBusyDelete(true);
    try {
      await apiRequest(`/api/sprints/${active.id}`, { method: "DELETE" });
      const remaining = sprints.filter((s) => s.id !== active.id);
      setSprints(remaining);
      setSelectedBlock(null);
      setConfirmAction(null);
      if (remaining.length > 0) {
        setParams({ sprint: String(remaining[0].id) }, { replace: true });
      } else {
        setParams({}, { replace: true });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyDelete(false);
    }
  };

  const exportIcs = async () => {
    if (!active) return;
    setExporting(true);
    try {
      const blob = await apiDownload(`/api/sprints/${active.id}/export.ics`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `calendario-horario-${active.id}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionError(null);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const handleDeliverableUpdated = (sprintId: number, index: number, updated: Deliverable) => {
    setSprints((prev) =>
      prev.map((s) => {
        if (s.id !== sprintId) return s;
        const list = [...(s.deliverables_json ?? [])];
        list[index] = updated;
        return { ...s, deliverables_json: list };
      }),
    );
  };

  const handlePlanBCreated = (planB: Sprint) => {
    setSprints((prev) => [planB, ...prev.filter((s) => s.id !== planB.id)]);
  };

  const hasPlan = Boolean(active?.blocks_json && active.blocks_json.length > 0);
  const currentWeekNum = weekTab + 1;
  const visibleDeliverables = useMemo(() => {
    const all = active?.deliverables_json ?? [];
    return all
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.week == null || item.week === currentWeekNum);
  }, [active, currentWeekNum]);

  return (
    <main className="page-shell page-shell--wide">
      {loading && <div className="skeleton" style={{ height: 480 }} />}
      {!loading && error && <div className="notice notice--error">{error}</div>}

      {!loading && !error && (!active || !hasPlan) && (
        <div className="empty">
          <h3>Tu calendario está vacío</h3>
          <p className="muted">
            Ve a «Planificar» para generar un horario de 2 semanas basado en tus actividades.
          </p>
          <Link to="/pareto" className="btn btn--primary" style={{ marginTop: 12 }}>
            Generar nuevo horario →
          </Link>
        </div>
      )}

      {!loading && !error && active && hasPlan && (
        <>
          <div className="gcal-toolbar">
            <div className="gcal-toolbar__left">
              <div className="week-switcher" role="tablist" aria-label="Semana">
                <button
                  type="button"
                  role="tab"
                  aria-selected={weekTab === 0}
                  className={weekTab === 0 ? "active" : ""}
                  onClick={() => switchWeek(0)}
                >
                  Semana 1 ({formatRange(active.start_date, 0, 6)})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={weekTab === 1}
                  className={weekTab === 1 ? "active" : ""}
                  onClick={() => switchWeek(1)}
                >
                  Semana 2 ({formatRange(active.start_date, 7, 13)})
                </button>
              </div>

              <div className="seg-control seg-control--compact">
                <button
                  type="button"
                  className={viewMode === "week" ? "is-active" : ""}
                  onClick={() => setViewMode("week")}
                >
                  Semana
                </button>
                <button
                  type="button"
                  className={viewMode === "day" ? "is-active" : ""}
                  onClick={() => setViewMode("day")}
                >
                  Día
                </button>
              </div>
            </div>

            <div className="gcal-toolbar__right">
              <div className="plan-history-box">
                <span className="muted" style={{ fontSize: "0.82rem" }}>Horario:</span>
                <select
                  aria-label="Historial de horarios guardados"
                  value={active.id}
                  onChange={(e) => selectSprint(Number(e.target.value))}
                  className="gcal-sprint-select"
                >
                  {sprints.map((s) => (
                    <option key={s.id} value={s.id}>
                      #{s.id} · {sprintOriginLabel(s)} · {formatCreatedAt(s.created_at)}
                    </option>
                  ))}
                </select>
              </div>

              <Link to="/pareto" className="btn btn--ghost btn--sm">
                + Nuevo
              </Link>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setShowCrisis((v) => !v)}
              >
                {showCrisis ? "Cerrar imprevisto" : "Imprevisto"}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setConfirmAction("deleteOne")}
                title="Eliminar solo este horario"
              >
                Borrar plan
              </button>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={exporting}
                onClick={() => void exportIcs()}
              >
                {exporting ? "…" : "Exportar .ics"}
              </button>
            </div>
          </div>

          {actionError && (
            <div className="notice notice--error" role="alert">
              {actionError}
            </div>
          )}

          {confirmAction && (
            <div className="confirm-bar" role="alertdialog">
              <span>
                {`¿Eliminar este horario (${formatCreatedAt(active.created_at)})?`}
              </span>
              <div className="confirm-bar__btns">
                <button
                  type="button"
                  className="btn btn--danger btn--sm"
                  disabled={busyDelete}
                  onClick={() =>
                    void handleDeleteCurrent()
                  }
                >
                  {busyDelete ? "Eliminando…" : "Sí, eliminar"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busyDelete}
                  onClick={() => setConfirmAction(null)}
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {selectedBlock && (
            <div className="gcal-detail-bar" role="status">
              <div>
                <strong>{selectedBlock.block.name}</strong> ·{" "}
                {getDayInfo(active.start_date, selectedBlock.block.day).weekday}{" "}
                {getDayInfo(active.start_date, selectedBlock.block.day).dayNum}{" "}
                {getDayInfo(active.start_date, selectedBlock.block.day).month} ·{" "}
                {formatMinutes(selectedBlock.block.start_min)}–{formatMinutes(selectedBlock.block.end_min)} (
                {Math.round(((selectedBlock.block.end_min - selectedBlock.block.start_min) / 60) * 10) / 10} h)
              </div>
              <BlockEditor
                key={`${active.id}-${selectedBlock.index}-${selectedBlock.block.start_min}`}
                sprintId={active.id}
                index={selectedBlock.index}
                block={selectedBlock.block}
                dayLabels={Array.from({ length: 14 }, (_, i) => {
                  const d = getDayInfo(active.start_date, i);
                  return `${d.weekday} ${d.dayNum} ${d.month}`;
                })}
                onSaved={(updated) => {
                  setSprints((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
                  setSelectedBlock(null);
                }}
              />
              <div className="gcal-detail-bar__actions">
                <button
                  type="button"
                  className={`btn btn--sm ${selectedBlock.block.done ? "btn--ghost" : "btn--primary"}`}
                  disabled={togglingIndex === selectedBlock.index}
                  onClick={() => void toggleBlockDone(selectedBlock.index)}
                >
                  {togglingIndex === selectedBlock.index
                    ? "Guardando…"
                    : selectedBlock.block.done
                      ? "✓ Completado (desmarcar)"
                      : "✓ Marcar completado"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setSelectedBlock(null)}
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {Number(active.pareto_choice_json?.trimmed_pct ?? 0) > 0 && (
            <div className="notice notice--warn">
              No entraba todo, así que reduje tus actividades un {Number(active.pareto_choice_json?.trimmed_pct)}%.
              Dormir y comer siguen igual.
            </div>
          )}
          {Number(active.pareto_choice_json?.unplaced_min ?? 0) > 0 && (
            <div className="notice notice--warn">
              Quedaron {Math.ceil(Number(active.pareto_choice_json?.unplaced_min) / 60)} h por semana sin hueco.
              Baja las horas de alguna actividad.
            </div>
          )}
          <p className="muted">Toca una actividad para moverla o cambiar cuánto dura.</p>

          {viewMode === "week" ? (
            <HorizontalWeekCalendar
              startDate={active.start_date}
              blocksByDay={blocksByDay}
              dayOffset={weekTab === 0 ? 0 : 7}
              onSelectBlock={setSelectedBlock}
            />
          ) : (
            <DayAgendaView
              startDate={active.start_date}
              blocksByDay={blocksByDay}
              dayOffset={weekTab === 0 ? 0 : 7}
              selectedDay={selectedDay}
              onSelectDay={setSelectedDay}
              onToggleDone={(idx) => void toggleBlockDone(idx)}
              onEdit={(index, block) => setSelectedBlock({ index, block })}
              togglingIndex={togglingIndex}
            />
          )}

          {showCrisis && (
            <section className="section">
              <h2 style={{ marginBottom: 12 }}>Reportar imprevisto → Plan B</h2>
              <CrisisPanel
                key={active.id}
                sprint={active}
                onCreated={handlePlanBCreated}
                onOpenSprint={(id) => {
                  setShowCrisis(false);
                  selectSprint(id);
                }}
              />
            </section>
          )}

          {visibleDeliverables.length > 0 && (
            <section className="section">
              <div className="section-head-inline">
                <h2>Avance · Semana {currentWeekNum}</h2>
                <span className="muted" style={{ fontSize: "0.85rem" }}>
                  Toca cualquier bloque arriba para marcarlo completado o suma tiempo aquí.
                </span>
              </div>
              <ul className="deliverable-list">
                {visibleDeliverables.map(({ item, idx }) => (
                  <DeliverableCard
                    key={`${item.activity_id ?? item.activity}-${idx}`}
                    sprintId={active.id}
                    index={idx}
                    item={item}
                    onUpdated={(i, upd) => handleDeliverableUpdated(active.id, i, upd)}
                  />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}
