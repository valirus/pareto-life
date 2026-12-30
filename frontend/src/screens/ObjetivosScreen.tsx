import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type { Activity, ActivityKind, EnergyLevel, Overhead, Pillar } from "../api/types";
import InfoBubble from "../components/InfoBubble";
import { formatHours } from "../lib/format";

const WEEK_MINUTES = 168 * 60;

const TEMPLATES: {
  label: string;
  name: string;
  kind: ActivityKind;
  hours: number;
  priority: number;
  energy: EnergyLevel;
}[] = [
  { label: "Estudio", name: "Estudio", kind: "flexible_deliverable", hours: 6, priority: 4, energy: "high" },
  { label: "Clases / Trabajo", name: "Clases", kind: "fixed_preferred", hours: 12, priority: 5, energy: "high" },
  { label: "Ejercicio", name: "Ejercicio", kind: "flexible_deliverable", hours: 4, priority: 4, energy: "medium" },
  { label: "Hobby", name: "Hobby", kind: "flexible_bucket", hours: 3, priority: 2, energy: "low" },
  { label: "Rutina diaria", name: "Rutina diaria", kind: "anchor_daily", hours: 1, priority: 5, energy: "medium" },
];

const PRIORITY_META: Record<number, { label: string; short: string }> = {
  5: { label: "5 · Clave", short: "Clave" },
  4: { label: "4 · Alta", short: "Alta" },
  3: { label: "3 · Media", short: "Media" },
  2: { label: "2 · Baja", short: "Baja" },
  1: { label: "1 · Opcional", short: "Opcional" },
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function isDailyActivity(a: Activity): boolean {
  return a.kind === "anchor_daily";
}

function ActivityCard({
  activity,
  pillars,
  onUpdated,
  onDeleted,
}: {
  activity: Activity;
  pillars: Pillar[];
  onUpdated: (a: Activity) => void;
  onDeleted: (id: number) => void;
}) {
  const daily = isDailyActivity(activity);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(activity.name);
  const [pillarId, setPillarId] = useState(activity.pillar_id);
  const [kind, setKind] = useState<ActivityKind>(activity.kind);
  const [hoursInput, setHoursInput] = useState(() =>
    daily
      ? String(round1(activity.target_min_week / 60 / 7))
      : String(round1(activity.target_min_week / 60)),
  );
  const [priority, setPriority] = useState(activity.priority);
  const [energy, setEnergy] = useState<EnergyLevel>(activity.energy);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const editIsDaily = kind === "anchor_daily";
  const pillar = pillars.find((p) => p.id === activity.pillar_id);
  const dailyHours = round1(activity.target_min_week / 60 / 7);
  const weeklyHours = round1(activity.target_min_week / 60);

  const switchKind = (nextKind: ActivityKind) => {
    const prevDaily = kind === "anchor_daily";
    const nextDaily = nextKind === "anchor_daily";
    const curVal = Number(hoursInput) || 0;
    if (!prevDaily && nextDaily && curVal > 0) {
      setHoursInput(String(round1(curVal / 7)));
    } else if (prevDaily && !nextDaily && curVal > 0) {
      setHoursInput(String(round1(curVal * 7)));
    }
    setKind(nextKind);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const rawH = Number(hoursInput);
    if (!name.trim() || !Number.isFinite(rawH) || rawH <= 0) {
      setErr("Ingresa un nombre y horas válidas.");
      return;
    }
    const targetMin = Math.round((editIsDaily ? rawH * 7 : rawH) * 60);
    const minMin = editIsDaily
      ? Math.max(30, Math.round(targetMin * 0.85))
      : Math.max(30, Math.round(targetMin * 0.5));
    const maxMin = Math.min(WEEK_MINUTES, Math.max(targetMin, Math.round(targetMin * 1.35)));
    const chunkMin = editIsDaily
      ? Math.max(15, Math.min(60, Math.round((rawH * 60) / (name.toLowerCase().includes("comer") ? 3 : 1))))
      : Math.min(activity.chunk_min || 30, Math.max(15, targetMin));
    const chunkMax = editIsDaily
      ? Math.max(chunkMin, Math.min(600, Math.round(rawH * 60 * 1.25)))
      : Math.max(chunkMin, activity.chunk_max || 180);

    setSaving(true);
    setErr(null);
    try {
      const updated = await apiRequest<Activity>(`/api/activities/${activity.id}`, {
        method: "PATCH",
        body: {
          name: name.trim(),
          pillar_id: pillarId,
          kind,
          target_min_week: targetMin,
          min_min_week: Math.min(minMin, targetMin),
          max_min_week: maxMin,
          priority,
          energy,
          chunk_min: chunkMin,
          chunk_max: chunkMax,
        },
      });
      onUpdated(updated);
      setEditing(false);
    } catch (error) {
      setErr(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await apiRequest(`/api/activities/${activity.id}`, { method: "DELETE" });
      onDeleted(activity.id);
    } catch (error) {
      setErr(errorMessage(error));
      setDeleting(false);
    }
  };

  return (
    <div className={`act-card${editing ? " is-editing" : ""}`}>
      <div className="act-card__main">
        <div className="act-card__left">
          <span
            className="act-card__dot"
            style={{ background: pillar?.color || activity.pillar_color || "#52525b" }}
            aria-hidden="true"
          />
          <div>
            <div className="act-card__title-row">
              <strong>{activity.name}</strong>
              <span className={`act-chip ${daily ? "act-chip--daily" : "act-chip--weekly"}`}>
                {daily ? "Diaria" : activity.kind === "fixed_preferred" ? "Horario fijo" : "Semanal"}
              </span>
              {pillar && <span className="act-card__pillar">{pillar.name}</span>}
            </div>
            <div className="act-card__sub">
              {daily ? (
                <>
                  <strong className="act-hours-primary">{dailyHours} h/día</strong>
                  <span className="muted"> · {weeklyHours} h/sem</span>
                </>
              ) : (
                <strong className="act-hours-primary">{weeklyHours} h/sem</strong>
              )}
              <span className="muted"> · Prioridad {PRIORITY_META[activity.priority]?.short ?? activity.priority}</span>
            </div>
          </div>
        </div>

        <div className="act-card__actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "Cerrar" : "Editar"}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm act-card__del"
            disabled={deleting}
            aria-label={`Eliminar ${activity.name}`}
            onClick={() => void remove()}
          >
            {deleting ? "…" : "×"}
          </button>
        </div>
      </div>

      {editing && (
        <form className="act-card__edit" onSubmit={(e) => void save(e)}>
          {err && <div className="notice notice--error">{err}</div>}
          <div className="ux-form-grid">
            <div className="field">
              <label>Nombre</label>
              <input value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="field">
              <label>Frecuencia</label>
              <div className="seg-control">
                <button
                  type="button"
                  className={editIsDaily ? "is-active" : ""}
                  onClick={() => switchKind("anchor_daily")}
                >
                  Todos los días
                </button>
                <button
                  type="button"
                  className={!editIsDaily ? "is-active" : ""}
                  onClick={() => switchKind("flexible_deliverable")}
                >
                  Por semana
                </button>
              </div>
            </div>
            <div className="field">
              <label>{editIsDaily ? "Horas al día" : "Horas por semana"}</label>
              <input
                type="number"
                min={0.25}
                max={editIsDaily ? 24 : 168}
                step={0.25}
                value={hoursInput}
                onChange={(e) => setHoursInput(e.target.value)}
                required
              />
              {editIsDaily && Number(hoursInput) > 0 && (
                <small className="muted">= {round1(Number(hoursInput) * 7)} h/sem</small>
              )}
            </div>
            <div className="field">
              <label>Área</label>
              <select value={pillarId} onChange={(e) => setPillarId(Number(e.target.value))}>
                {pillars.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="ux-inline-row">
            <div className="field" style={{ flex: 1 }}>
              <label>Importancia</label>
              <div className="prio-pills">
                {[1, 2, 3, 4, 5].map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    className={`prio-pill${priority === lvl ? " is-active" : ""}`}
                    onClick={() => setPriority(lvl)}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label>Momento ideal</label>
              <select value={energy} onChange={(e) => setEnergy(e.target.value as EnergyLevel)}>
                <option value="high">Mañana (alta energía)</option>
                <option value="medium">Cualquier hora del día</option>
                <option value="low">Tarde / noche</option>
                <option value="rest">Descanso / noche</option>
              </select>
            </div>
          </div>

          <div className="ux-form-foot">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
              {saving ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function ObjetivosScreen() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [pillars, setPillars] = useState<Pillar[]>([]);
  const [overhead, setOverhead] = useState<Overhead | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "daily" | "weekly">("all");
  const [showAdd, setShowAdd] = useState(false);

  // Estado del formulario simplificado "Nueva actividad"
  const [newName, setNewName] = useState("");
  const [newFreq, setNewFreq] = useState<"daily" | "weekly">("weekly");
  const [newHours, setNewHours] = useState("4");
  const [newPriority, setNewPriority] = useState(4);
  const [newPillarId, setNewPillarId] = useState<number>(0);
  const [newEnergy, setNewEnergy] = useState<EnergyLevel>("medium");
  const [newKind, setNewKind] = useState<ActivityKind>("flexible_deliverable");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [acts, pils, ov] = await Promise.all([
        apiRequest<Activity[]>("/api/activities"),
        apiRequest<Pillar[]>("/api/pillars"),
        apiRequest<Overhead>("/api/overhead"),
      ]);
      setActivities(acts);
      setPillars(pils);
      setOverhead(ov);
      if (pils.length > 0) setNewPillarId((cur) => cur || pils[0].id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeList = useMemo(() => activities.filter((a) => a.active), [activities]);
  const dailyMin = useMemo(
    () => activeList.filter(isDailyActivity).reduce((s, a) => s + a.target_min_week, 0),
    [activeList],
  );
  const weeklyTaskMin = useMemo(
    () => activeList.filter((a) => !isDailyActivity(a)).reduce((s, a) => s + a.target_min_week, 0),
    [activeList],
  );
  const totalTargetMin = dailyMin + weeklyTaskMin;
  const bufferPct = overhead?.buffer_pct ?? 10;
  const fixedOv = overhead?.fixed_overhead_min_week ?? 0;
  const capacityMin = Math.max(0, Math.round(WEEK_MINUTES * (1 - bufferPct / 100) - fixedOv));
  const bufferHoursApprox = round1((WEEK_MINUTES * (bufferPct / 100)) / 60);

  const filtered = useMemo(() => {
    const list = [...activeList].sort((a, b) => {
      if (isDailyActivity(a) !== isDailyActivity(b)) return isDailyActivity(a) ? -1 : 1;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.target_min_week - a.target_min_week;
    });
    if (filter === "daily") return list.filter(isDailyActivity);
    if (filter === "weekly") return list.filter((a) => !isDailyActivity(a));
    return list;
  }, [activeList, filter]);

  const applyTemplate = (tpl: (typeof TEMPLATES)[number]) => {
    setNewName(tpl.name);
    setNewFreq(tpl.kind === "anchor_daily" ? "daily" : "weekly");
    setNewKind(tpl.kind);
    setNewHours(String(tpl.hours));
    setNewPriority(tpl.priority);
    setNewEnergy(tpl.energy);
    setFormErr(null);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const hoursNum = Number(newHours);
    if (!newName.trim()) {
      setFormErr("Escribe un nombre para la actividad.");
      return;
    }
    if (!Number.isFinite(hoursNum) || hoursNum <= 0) {
      setFormErr("Indica cuántas horas quieres dedicarle.");
      return;
    }
    if (!newPillarId && pillars.length === 0) {
      setFormErr("Primero necesitas un área creada.");
      return;
    }

    const isDaily = newFreq === "daily";
    const effKind: ActivityKind = isDaily ? "anchor_daily" : newKind === "anchor_daily" ? "flexible_deliverable" : newKind;
    const targetMin = Math.round((isDaily ? hoursNum * 7 : hoursNum) * 60);
    const minMin = isDaily
      ? Math.max(15, Math.round(targetMin * 0.85))
      : Math.max(30, Math.round(targetMin * 0.5));
    const maxMin = Math.min(WEEK_MINUTES, Math.max(targetMin, Math.round(targetMin * 1.4)));
    const chunkMin = isDaily ? Math.max(15, Math.min(60, Math.round(hoursNum * 60))) : 30;
    const chunkMax = isDaily
      ? Math.max(chunkMin, Math.min(600, Math.round(hoursNum * 60 * 1.25)))
      : Math.max(60, Math.min(180, targetMin));

    setCreating(true);
    setFormErr(null);
    try {
      const created = await apiRequest<Activity>("/api/activities", {
        method: "POST",
        body: {
          name: newName.trim(),
          pillar_id: newPillarId || pillars[0].id,
          min_min_week: Math.min(minMin, targetMin),
          target_min_week: targetMin,
          max_min_week: maxMin,
          priority: newPriority,
          kind: effKind,
          energy: newEnergy,
          chunk_min: chunkMin,
          chunk_max: chunkMax,
          active: true,
        },
      });
      setActivities((prev) => [...prev, created]);
      setNewName("");
      setNewHours(newFreq === "daily" ? "1" : "4");
      setShowAdd(false);
    } catch (err) {
      setFormErr(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const dailyPct = Math.min(100, (dailyMin / WEEK_MINUTES) * 100);
  const taskPct = Math.min(100 - dailyPct, (weeklyTaskMin / WEEK_MINUTES) * 100);
  const overbooked = totalTargetMin > capacityMin;

  return (
    <main className="page-shell">
      <div className="ux-page-header">
        <div>
          <h1>Mis actividades</h1>
          <p className="muted">
            Define tus rutinas diarias y tus metas semanales. Luego genera tu horario con un clic.
          </p>
        </div>
        <div className="ux-header-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setShowAdd((v) => !v)}
          >
            {showAdd ? "Cerrar formulario" : "+ Nueva actividad"}
          </button>
          <Link to="/pareto" className="btn">
            Planificar horario →
          </Link>
        </div>
      </div>

      {error && <div className="notice notice--error">{error}</div>}

      {/* Barra visual de presupuesto semanal (168 h) */}
      <section className="budget-card">
        <div className="budget-card__top">
          <div className="budget-card__title">
            <strong>Presupuesto de tu semana (168 h)</strong>
            <InfoBubble
              label="Presupuesto semanal"
              text={`Tu semana tiene 168 h. Reservamos ${bufferPct}% (${bufferHoursApprox} h) para pausas e imprevistos. Aquí ves cuánto ocupa tu rutina diaria (dormir/comer) y cuánto dedicas a tus metas.`}
            />
          </div>
          <span className={`budget-pill ${overbooked ? "budget-pill--warn" : "budget-pill--ok"}`}>
            {overbooked
              ? `+${formatHours(totalTargetMin - capacityMin)} sobre el límite`
              : `${formatHours(capacityMin - totalTargetMin)} disponibles`}
          </span>
        </div>

        <div className="seg-bar" role="img" aria-label="Distribución de las 168 horas semanales">
          <div className="seg-bar__seg seg-bar__seg--routine" style={{ width: `${dailyPct}%` }} />
          <div className="seg-bar__seg seg-bar__seg--active" style={{ width: `${taskPct}%` }} />
        </div>

        <div className="budget-legend">
          <span>
            <i className="dot dot--routine" /> Rutina diaria: <strong>{formatHours(dailyMin)}</strong>{" "}
            <small className="muted">(~{round1(dailyMin / 60 / 7)} h/día)</small>
          </span>
          <span>
            <i className="dot dot--active" /> Metas y actividades: <strong>{formatHours(weeklyTaskMin)}</strong>{" "}
            <small className="muted">(~{round1(weeklyTaskMin / 60 / 7)} h/día)</small>
          </span>
          <span>
            <i className="dot dot--free" /> Margen reservado: <strong>{bufferHoursApprox} h</strong>
          </span>
        </div>
      </section>

      {/* Formulario simplificado de creación arriba (Progressive Disclosure) */}
      {showAdd && (
        <section className="add-drawer" aria-label="Crear nueva actividad">
          <div className="add-drawer__head">
            <h2>Nueva actividad</h2>
            <div className="template-chips">
              <span className="muted" style={{ fontSize: "0.8rem" }}>Rápido:</span>
              {TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  className="chip"
                  onClick={() => applyTemplate(tpl)}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={(e) => void handleCreate(e)} className="add-drawer__form">
            {formErr && <div className="notice notice--error">{formErr}</div>}

            <div className="ux-form-grid">
              <div className="field">
                <label htmlFor="new-act-name">¿Qué quieres hacer?</label>
                <input
                  id="new-act-name"
                  placeholder="Ej. Matemáticas, Gimnasio, Inglés…"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                  required
                />
              </div>

              <div className="field">
                <label>¿Con qué frecuencia?</label>
                <div className="seg-control">
                  <button
                    type="button"
                    className={newFreq === "daily" ? "is-active" : ""}
                    onClick={() => {
                      setNewFreq("daily");
                      setNewKind("anchor_daily");
                      if (Number(newHours) > 12) setNewHours("1");
                    }}
                  >
                    Todos los días
                  </button>
                  <button
                    type="button"
                    className={newFreq === "weekly" ? "is-active" : ""}
                    onClick={() => {
                      setNewFreq("weekly");
                      setNewKind("flexible_deliverable");
                    }}
                  >
                    Horas a la semana
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="new-act-hours">
                  {newFreq === "daily" ? "Horas al día" : "Horas por semana"}
                </label>
                <div className="hours-input-row">
                  <input
                    id="new-act-hours"
                    type="number"
                    min={0.25}
                    max={newFreq === "daily" ? 16 : 80}
                    step={0.25}
                    value={newHours}
                    onChange={(e) => setNewHours(e.target.value)}
                    required
                  />
                  <div className="quick-hour-chips">
                    {(newFreq === "daily" ? [0.5, 1, 1.5, 2] : [2, 4, 6, 10]).map((h) => (
                      <button
                        key={h}
                        type="button"
                        className={`chip${Number(newHours) === h ? " is-selected" : ""}`}
                        onClick={() => setNewHours(String(h))}
                      >
                        {h}h
                      </button>
                    ))}
                  </div>
                </div>
                {newFreq === "daily" && Number(newHours) > 0 && (
                  <small className="muted">Equivale a {round1(Number(newHours) * 7)} h/sem</small>
                )}
              </div>
            </div>

            <div className="ux-inline-row">
              <div className="field" style={{ flex: 1 }}>
                <label>Área</label>
                <div className="pillar-chips">
                  {pillars.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`pillar-chip${newPillarId === p.id ? " is-active" : ""}`}
                      onClick={() => setNewPillarId(p.id)}
                    >
                      <span className="pillar-chip__dot" style={{ background: p.color }} />
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Importancia ({PRIORITY_META[newPriority]?.short})</label>
                <div className="prio-pills">
                  {[1, 2, 3, 4, 5].map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      className={`prio-pill${newPriority === lvl ? " is-active" : ""}`}
                      onClick={() => setNewPriority(lvl)}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="advanced-toggle">
              <button
                type="button"
                className="link-button"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? "▾ Ocultar ajustes avanzados" : "▸ Ajustes avanzados (energía y tipo)"}
              </button>
              {showAdvanced && (
                <div className="ux-form-grid" style={{ marginTop: 12 }}>
                  <div className="field">
                    <label>Mejor momento del día</label>
                    <select
                      value={newEnergy}
                      onChange={(e) => setNewEnergy(e.target.value as EnergyLevel)}
                    >
                      <option value="high">Mañana (alta concentración)</option>
                      <option value="medium">Cualquier momento del día</option>
                      <option value="low">Tarde / noche (baja carga mental)</option>
                      <option value="rest">Descanso</option>
                    </select>
                  </div>
                  {newFreq === "weekly" && (
                    <div className="field">
                      <label>Comportamiento en calendario</label>
                      <select
                        value={newKind}
                        onChange={(e) => setNewKind(e.target.value as ActivityKind)}
                      >
                        <option value="flexible_deliverable">Meta con avance semanal</option>
                        <option value="fixed_preferred">Horario fijo / preferido</option>
                        <option value="flexible_bucket">Flexible sin meta estricta</option>
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="ux-form-foot">
              <button type="button" className="btn btn--ghost" onClick={() => setShowAdd(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn--primary" disabled={creating}>
                {creating ? "Agregando…" : "Guardar actividad"}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filtros y listado limpio */}
      <section className="section">
        <div className="list-toolbar">
          <div className="seg-control seg-control--compact">
            <button
              type="button"
              className={filter === "all" ? "is-active" : ""}
              onClick={() => setFilter("all")}
            >
              Todas ({activeList.length})
            </button>
            <button
              type="button"
              className={filter === "daily" ? "is-active" : ""}
              onClick={() => setFilter("daily")}
            >
              Diarias ({activeList.filter(isDailyActivity).length})
            </button>
            <button
              type="button"
              className={filter === "weekly" ? "is-active" : ""}
              onClick={() => setFilter("weekly")}
            >
              Semanales ({activeList.filter((a) => !isDailyActivity(a)).length})
            </button>
          </div>
        </div>

        {loading ? (
          <div className="skeleton" style={{ height: 220 }} />
        ) : filtered.length === 0 ? (
          <div className="empty">
            <p className="muted">No hay actividades en esta categoría.</p>
            <button type="button" className="btn btn--primary" onClick={() => setShowAdd(true)}>
              + Agregar actividad
            </button>
          </div>
        ) : (
          <div className="act-card-list">
            {filtered.map((act) => (
              <ActivityCard
                key={act.id}
                activity={act}
                pillars={pillars}
                onUpdated={(updated) =>
                  setActivities((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
                }
                onDeleted={(id) => setActivities((prev) => prev.filter((x) => x.id !== id))}
              />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
