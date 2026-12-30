import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { apiDownload, apiRequest, errorMessage } from "../api/client";
import { slotFromMinuteOfDay } from "../api/habits";
import type { Deliverable, Sprint, SprintBlock } from "../api/types";

const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const HOUR_HEIGHT = 44;

function formatMinutes(min: number): string {
  const mNorm = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(mNorm / 60);
  const m = Math.round(mNorm % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function minToHoursStr(min: number): string {
  const h = Math.round((min / 60) * 10) / 10;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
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

function sprintLabel(sprint: Sprint): string {
  if (sprint.label === "B") return "Plan ajustado";
  if (sprint.label === "IA") return "Ajustado con asistente";
  if (sprint.label) return sprint.label;
  return sprint.blocks_json && sprint.blocks_json.length > 0 ? "Plan actual" : "Borrador";
}

function isUrgentBlock(block: SprintBlock): boolean {
  const maybe = block as SprintBlock & { is_urgent?: boolean };
  return Boolean(maybe.is_urgent) || block.activity_id <= 0 || block.energy === "urgent";
}

function blockTone(block: SprintBlock): string {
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
  blocksByDay: SprintBlock[][];
  dayOffset: number;
  onSelectBlock: (block: SprintBlock) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => dayOffset + i);

  const startHour = useMemo(() => {
    let minH = 6;
    for (const d of days) {
      for (const b of blocksByDay[d] ?? []) {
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

                {blocks.map((block, idx) => {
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
                      key={`${block.activity_id}-${block.start_min}-${idx}`}
                      type="button"
                      className={`gcal-event ${blockTone(block)}${compact ? " gcal-event--compact" : ""}`}
                      style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                      title={`${block.name} · ${timeLabel}`}
                      onClick={() => onSelectBlock(block)}
                    >
                      <span className="gcal-event__title">
                        {isUrgentBlock(block) ? "● " : ""}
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
  const [hoursStr, setHoursStr] = useState(() => minToHoursStr(item.done_min));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setHoursStr(minToHoursStr(item.done_min));
  }, [item.done_min]);

  const pct = item.quota_min > 0 ? Math.min(100, (item.done_min / item.quota_min) * 100) : 0;
  const dirty = hoursStr !== minToHoursStr(item.done_min);

  const save = async () => {
    const parsed = Number(hoursStr.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 168) return;
    const doneMin = Math.round(parsed * 60);
    setBusy(true);
    try {
      const updated = await apiRequest<Deliverable>(
        `/api/sprints/${sprintId}/deliverables/${index}/progress`,
        { method: "POST", body: { done_min: doneMin } },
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
          {minToHoursStr(item.done_min)} / {minToHoursStr(item.quota_min)} h
        </span>
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="deliverable-row__controls">
        <input
          type="number"
          min={0}
          max={168}
          step={0.5}
          value={hoursStr}
          onChange={(e) => setHoursStr(e.target.value)}
          aria-label={`Horas completadas de ${item.activity}`}
        />
        <span className="muted" style={{ fontSize: "var(--text-xs)" }}>h hechas</span>
        <button
          type="button"
          className="btn btn--sm"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          {busy ? "Guardando…" : "Guardar"}
        </button>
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
  const [exporting, setExporting] = useState(false);
  const [selectedBlock, setSelectedBlock] = useState<SprintBlock | null>(null);
  const [blockEnergy, setBlockEnergy] = useState(4);
  const [blockLoggedMsg, setBlockLoggedMsg] = useState<string | null>(null);
  const [loggingBlock, setLoggingBlock] = useState(false);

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
    const days: SprintBlock[][] = Array.from({ length: 14 }, () => []);
    for (const block of active?.blocks_json ?? []) {
      if (block.day >= 0 && block.day < 14) days[block.day].push(block);
    }
    for (const day of days) {
      day.sort((a, b) => a.start_min - b.start_min);
    }
    return days;
  }, [active]);

  const logSelectedBlock = async (completed: boolean) => {
    if (!selectedBlock) return;
    setLoggingBlock(true);
    setBlockLoggedMsg(null);
    try {
      await apiRequest("/api/habits/logs", {
        method: "POST",
        body: {
          slot: slotFromMinuteOfDay(selectedBlock.start_min),
          energy_level: blockEnergy,
          focus_level: completed ? blockEnergy : Math.max(1, blockEnergy - 1),
          completed,
          activity_id: selectedBlock.activity_id > 0 ? selectedBlock.activity_id : null,
          activity_name: selectedBlock.name,
        },
      });
      setBlockLoggedMsg("Registrado en tus hábitos.");
    } finally {
      setLoggingBlock(false);
    }
  };

  const selectSprint = (id: number) => {
    setSelectedBlock(null);
    setBlockLoggedMsg(null);
    setParams({ sprint: String(id) }, { replace: true });
  };

  const exportIcs = async () => {
    if (!active) return;
    setExporting(true);
    try {
      const blob = await apiDownload(`/api/sprints/${active.id}/export.ics`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `calendario-${active.start_date}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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

  const hasPlan = Boolean(active?.blocks_json && active.blocks_json.length > 0);
  const deliverables = active?.deliverables_json ?? [];

  return (
    <main className="page-shell page-shell--wide">
      {loading && <div className="skeleton" style={{ height: 480 }} />}

      {!loading && error && <div className="notice notice--error">{error}</div>}

      {!loading && !error && (!active || !hasPlan) && (
        <div className="empty">
          <h3>Todavía no tienes un calendario generado</h3>
          <p className="muted">Elige un plan para armar tus próximas 2 semanas.</p>
          <Link to="/pareto" className="btn btn--primary" style={{ marginTop: 12 }}>
            Elegir plan →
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
                  onClick={() => setWeekTab(0)}
                >
                  Semana 1 ({formatRange(active.start_date, 0, 6)})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={weekTab === 1}
                  className={weekTab === 1 ? "active" : ""}
                  onClick={() => setWeekTab(1)}
                >
                  Semana 2 ({formatRange(active.start_date, 7, 13)})
                </button>
              </div>

              {sprints.length > 1 && (
                <select
                  aria-label="Cambiar horario"
                  value={active.id}
                  onChange={(e) => selectSprint(Number(e.target.value))}
                  className="gcal-sprint-select"
                >
                  {sprints.map((s) => (
                    <option key={s.id} value={s.id}>
                      {sprintLabel(s)} · {s.start_date}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="gcal-toolbar__right">
              <Link to="/asistente" className="btn btn--ghost btn--sm">
                Ajustar con asistente
              </Link>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={exporting}
                onClick={() => void exportIcs()}
              >
                {exporting ? "Exportando…" : "Exportar .ics"}
              </button>
            </div>
          </div>

          {selectedBlock && (
            <div className="gcal-detail-bar" role="status">
              <div>
                <strong>{selectedBlock.name}</strong> ·{" "}
                {getDayInfo(active.start_date, selectedBlock.day).weekday}{" "}
                {getDayInfo(active.start_date, selectedBlock.day).dayNum}{" "}
                {getDayInfo(active.start_date, selectedBlock.day).month} ·{" "}
                {formatMinutes(selectedBlock.start_min)}–{formatMinutes(selectedBlock.end_min)} (
                {minToHoursStr(selectedBlock.end_min - selectedBlock.start_min)} h)
              </div>
              <div className="gcal-detail-actions">
                {blockLoggedMsg ? (
                  <span className="badge badge--ok">{blockLoggedMsg}</span>
                ) : (
                  <>
                    <span className="muted" style={{ fontSize: "var(--text-xs)" }}>Energía:</span>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`scale-pill scale-pill--sm${blockEnergy === n ? " active" : ""}`}
                        onClick={() => setBlockEnergy(n)}
                      >
                        {n}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      disabled={loggingBlock}
                      onClick={() => void logSelectedBlock(true)}
                    >
                      Cumplido
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={loggingBlock}
                      onClick={() => void logSelectedBlock(false)}
                    >
                      Me costó
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setSelectedBlock(null);
                    setBlockLoggedMsg(null);
                  }}
                >
                  ×
                </button>
              </div>
            </div>
          )}

          <HorizontalWeekCalendar
            startDate={active.start_date}
            blocksByDay={blocksByDay}
            dayOffset={weekTab === 0 ? 0 : 7}
            onSelectBlock={(b) => { setSelectedBlock(b); setBlockLoggedMsg(null); }}
          />

          {deliverables.length > 0 && (
            <section className="section">
              <h2 style={{ marginBottom: 12 }}>Avance semanal</h2>
              <ul className="deliverable-list">
                {deliverables.map((item, idx) => (
                  <DeliverableRow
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
