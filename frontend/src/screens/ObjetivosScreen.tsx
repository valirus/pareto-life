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
  priority: 5 | 3 | 2;
  energy: EnergyLevel;
}[] = [
  { label: "Estudio", name: "Estudio", kind: "flexible_deliverable", hours: 6, priority: 5, energy: "high" },
  { label: "Clases / Trabajo", name: "Clases", kind: "fixed_preferred", hours: 12, priority: 5, energy: "high" },
  { label: "Ejercicio", name: "Ejercicio", kind: "flexible_deliverable", hours: 4, priority: 3, energy: "medium" },
  { label: "Descanso / Hobby", name: "Hobby", kind: "flexible_bucket", hours: 3, priority: 2, energy: "low" },
  { label: "Rutina diaria", name: "Rutina diaria", kind: "anchor_daily", hours: 1, priority: 5, energy: "medium" },
];

const PRIORITY_TIERS: { value: 5 | 3 | 2; label: string }[] = [
  { value: 5, label: "Alta" },
  { value: 3, label: "Media" },
  { value: 2, label: "Baja" },
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function isDailyActivity(a: Activity): boolean {
  return a.kind === "anchor_daily";
}

function toPriorityTier(p: number): 5 | 3 | 2 {
  if (p >= 4) return 5;
  if (p === 3) return 3;
  return 2;
}

function priorityLabel(p: number): string {
  if (p >= 4) return "Alta";
  if (p === 3) return "Media";
  return "Baja";
}

function autoEnergy(priority: number, name: string): EnergyLevel {
  const lower = name.toLowerCase();
  if (lower.includes("dormir") || lower.includes("siesta")) return "rest";
  if (priority >= 4) return "high";
  if (priority === 3) return "medium";
  return "low";
}

function buildBounds(rawH: number, isDaily: boolean, name: string, prevChunkMin?: number, prevChunkMax?: number) {
  const targetMin = Math.min(WEEK_MINUTES, Math.max(15, Math.round((isDaily ? rawH * 7 : rawH) * 60)));
  const minMin = isDaily
    ? Math.max(15, Math.round(targetMin * 0.85))
    : Math.max(30, Math.round(targetMin * 0.5));
  const maxMin = Math.min(WEEK_MINUTES, Math.max(targetMin, Math.round(targetMin * 1.35)));
  const chunkMin = isDaily
    ? Math.max(15, Math.min(60, Math.round((rawH * 60) / (name.toLowerCase().includes("comer") ? 3 : 1))))
    : Math.min(prevChunkMin || 30, Math.max(15, targetMin));
  const chunkMax = isDaily
    ? Math.max(chunkMin, Math.min(600, Math.round(rawH * 60 * 1.25)))
    : Math.max(chunkMin, Math.min(prevChunkMax || 180, Math.max(60, targetMin)));
  return {
    target_min_week: targetMin,
    min_min_week: Math.min(minMin, targetMin),
    max_min_week: Math.max(maxMin, targetMin),
    chunk_min: chunkMin,
    chunk_max: chunkMax,
  };
}

function classBody(days: number[], from: string, to: string, had: boolean) {
  const m = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  const len = m(to) - m(from);
  if (!days.length || !(len > 0))
    return had ? { fixed_slots: null, kind: "flexible_deliverable" as const } : {};
  const total = days.length * len;
  return {
    kind: "fixed_preferred" as const,
    fixed_slots: days.map((dow) => ({ dow, start: from, end: to, exact: true })),
    target_min_week: total, min_min_week: total, max_min_week: total,
    chunk_min: len, chunk_max: len,
  };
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
  const [showMore, setShowMore] = useState(false);
  const [name, setName] = useState(activity.name);
  const [pillarId, setPillarId] = useState(activity.pillar_id);
  const [kind, setKind] = useState<ActivityKind>(activity.kind);
  const [hoursInput, setHoursInput] = useState(() =>
    daily
      ? String(round1(activity.target_min_week / 60 / 7))
      : String(round1(activity.target_min_week / 60)),
  );
  const [priority, setPriority] = useState<5 | 3 | 2>(() => toPriorityTier(activity.priority));
  const [energy, setEnergy] = useState<EnergyLevel>(activity.energy);
  const [saving, setSaving] = useState(false);
  const [stepping, setStepping] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const exact = (activity.fixed_slots ?? []).filter((s) => s.exact);
  const [days, setDays] = useState<number[]>(exact.map((s) => Number(s.dow)));
  const [from, setFrom] = useState(String(exact[0]?.start ?? "08:00"));
  const [to, setTo] = useState(String(exact[0]?.end ?? "10:00"));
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

  const quickStep = async (deltaHours: number) => {
    const baseH = daily ? activity.target_min_week / 60 / 7 : activity.target_min_week / 60;
    const minH = daily ? 0.5 : 1;
    const maxH = daily ? 16 : 80;
    const nextH = round1(Math.min(maxH, Math.max(minH, baseH + deltaHours)));
    if (nextH === round1(baseH)) return;
    setStepping(true);
    setErr(null);
    try {
      const bounds = buildBounds(nextH, daily, activity.name, activity.chunk_min, activity.chunk_max);
      const updated = await apiRequest<Activity>(`/api/activities/${activity.id}`, {
        method: "PATCH",
        body: bounds,
      });
      setHoursInput(String(nextH));
      onUpdated(updated);
    } catch (error) {
      setErr(errorMessage(error));
    } finally {
      setStepping(false);
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const rawH = Number(hoursInput);
    if (!name.trim() || !Number.isFinite(rawH) || rawH <= 0) {
      setErr("Ingresa un nombre y horas válidas.");
      return;
    }
    const bounds = buildBounds(rawH, editIsDaily, name, activity.chunk_min, activity.chunk_max);

    setSaving(true);
    setErr(null);
    try {
      const updated = await apiRequest<Activity>(`/api/activities/${activity.id}`, {
        method: "PATCH",
        body: {
          name: name.trim(),
          pillar_id: pillarId,
          kind,
          priority,
          energy,
          ...bounds,
          ...classBody(days, from, to, exact.length > 0),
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
                {daily ? "Diaria" : "Semanal"}
              </span>
              <span className="act-card__pillar">{priorityLabel(activity.priority)}</span>
            </div>
            {daily && (
              <div className="act-card__sub muted" style={{ fontSize: "0.8rem" }}>
                {weeklyHours} h/sem{pillar ? ` · ${pillar.name}` : ""}
              </div>
            )}
          </div>
        </div>

        <div className="act-card__actions">
          <div className="act-stepper" aria-label={`Ajustar horas de ${activity.name}`}>
            <button
              type="button"
              disabled={stepping}
              onClick={() => void quickStep(daily ? -0.5 : -1)}
              aria-label="Restar horas"
            >
              −
            </button>
            <span className="act-stepper__val">
              {daily ? `${dailyHours}h/d` : `${weeklyHours}h/s`}
            </span>
            <button
              type="button"
              disabled={stepping}
              onClick={() => void quickStep(daily ? 0.5 : 1)}
              aria-label="Sumar horas"
            >
              +
            </button>
          </div>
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

      {err && !editing && <div className="notice notice--error" style={{ marginTop: 8 }}>{err}</div>}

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
                  Diaria
                </button>
                <button
                  type="button"
                  className={!editIsDaily ? "is-active" : ""}
                  onClick={() => switchKind("flexible_deliverable")}
                >
                  Semanal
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
            </div>
            <div className="field">
              <label>Importancia</label>
              <div className="prio-tier-group">
                {PRIORITY_TIERS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    className={`prio-tier-btn${priority === t.value ? " is-active" : ""}`}
                    onClick={() => setPriority(t.value)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="field">
            <label>¿Clase o compromiso fijo? Marca los días</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((d, i) => (
                <button key={d} type="button" aria-pressed={days.includes(i)}
                  className={`btn btn--sm${days.includes(i) ? " btn--primary" : ""}`}
                  onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>
                  {d}
                </button>
              ))}
              <input type="time" aria-label="Desde" style={{ width: 120 }} value={from} onChange={(e) => setFrom(e.target.value)} />
              <input type="time" aria-label="Hasta" style={{ width: 120 }} value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </div>

          <div className="advanced-toggle">
            <button
              type="button"
              className="link-button"
              onClick={() => setShowMore((v) => !v)}
            >
              {showMore ? "▾ Ocultar opciones" : "▸ Más opciones (área y horario ideal)"}
            </button>
            {showMore && (
              <div className="ux-form-grid" style={{ marginTop: 10 }}>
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
                <div className="field">
                  <label>Horario ideal</label>
                  <select value={energy} onChange={(e) => setEnergy(e.target.value as EnergyLevel)}>
                    <option value="high">Mañana (alta energía)</option>
                    <option value="medium">Cualquier hora</option>
                    <option value="low">Tarde / noche</option>
                    <option value="rest">Descanso</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          <div className="ux-form-foot">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
              {saving ? "Guardando…" : "Guardar"}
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

  // Formulario ultra-simple "Nueva actividad"
  const [newName, setNewName] = useState("");
  const [newFreq, setNewFreq] = useState<"daily" | "weekly">("weekly");
  const [newHours, setNewHours] = useState("4");
  const [newPriority, setNewPriority] = useState<5 | 3 | 2>(5);
  const [newPillarId, setNewPillarId] = useState<number>(0);
  const [newEnergy, setNewEnergy] = useState<EnergyLevel | "auto">("auto");
  const [newKind, setNewKind] = useState<ActivityKind>("flexible_deliverable");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [organizing, setOrganizing] = useState(false);
  const [orgNotice, setOrgNotice] = useState<string | null>(null);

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
      if (acts.filter((a) => a.active).length === 0) setShowAdd(true);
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
  const capacityMin = Math.max(0, Math.floor((WEEK_MINUTES - fixedOv) * (1 - bufferPct / 100)));
  const bufferMin = Math.max(0, WEEK_MINUTES - fixedOv - capacityMin);
  const bufferHoursApprox = round1(bufferMin / 60);

  const handleAutoOrganize = async () => {
    if (!window.confirm("Esto cambiará áreas, tipos, límites y traslados de tus actividades. ¿Continuar?")) return;
    setOrganizing(true);
    setOrgNotice(null);
    setError(null);
    try {
      const res = await apiRequest<{
        updated_count: number;
        fixed_overhead_min_week: number;
        buffer_pct: number;
      }>("/api/activities/auto-organize", { method: "POST" });
      await load();
      setOrgNotice(
        `IA lista: ${res.updated_count} actividades clasificadas por área y ${formatHours(res.fixed_overhead_min_week)} estimados para traslados/preparación.`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setOrganizing(false);
    }
  };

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


    const isDaily = newFreq === "daily";
    const effKind: ActivityKind = isDaily
      ? "anchor_daily"
      : newKind === "anchor_daily"
        ? "flexible_deliverable"
        : newKind;
    const effEnergy: EnergyLevel =
      newEnergy === "auto" ? autoEnergy(newPriority, newName) : newEnergy;
    const bounds = buildBounds(hoursNum, isDaily, newName);

    setCreating(true);
    setFormErr(null);
    try {
      const manualPillar = newPillarId > 0 ? newPillarId : null;
      await apiRequest<Activity>("/api/activities", {
        method: "POST",
        body: {
          name: newName.trim(),
          pillar_id: manualPillar,
          auto_classify: manualPillar === null,
          priority: newPriority,
          kind: effKind,
          energy: effEnergy,
          active: true,
          ...bounds,
        },
      });
      await load();
      setNewPillarId(0);
      setNewName("");
      setNewHours(newFreq === "daily" ? "1" : "4");
      setNewEnergy("auto");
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
            Ajusta tus horas con − / + o agrega actividades en segundos.
          </p>
        </div>
        <div className="ux-header-actions">
          {activeList.length > 0 && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={organizing}
              onClick={() => void handleAutoOrganize()}
              title="La IA asigna áreas, energía y estima traslados/preparación"
            >
              {organizing ? "Organizando…" : "Organizar con IA"}
            </button>
          )}
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setShowAdd((v) => !v)}
          >
            {showAdd ? "Cerrar" : "+ Nueva actividad"}
          </button>
          <Link to="/pareto" className="btn">
            Planificar horario →
          </Link>
        </div>
      </div>

      {error && <div className="notice notice--error">{error}</div>}
      {orgNotice && <div className="notice">{orgNotice}</div>}

      <section className="budget-card">
        <div className="budget-card__top">
          <div className="budget-card__title">
            <strong>Tu semana (168 h)</strong>
            <InfoBubble
              label="Cómo se reparte tu semana"
              text={`De tus 168 h semanales descontamos ${formatHours(fixedOv)} para traslados/preparación y ${bufferPct}% (${bufferHoursApprox} h) de colchón para imprevistos. Te quedan ${formatHours(capacityMin)} útiles para tus actividades.`}
            />
          </div>
          <span className={`budget-pill ${overbooked ? "budget-pill--warn" : "budget-pill--ok"}`}>
            {overbooked
              ? `+${formatHours(totalTargetMin - capacityMin)} sobre el límite`
              : `${formatHours(capacityMin - totalTargetMin)} libres`}
          </span>
        </div>

        <div className="seg-bar" role="img" aria-label="Distribución de las 168 horas semanales">
          <div className="seg-bar__seg seg-bar__seg--routine" style={{ width: `${dailyPct}%` }} />
          <div className="seg-bar__seg seg-bar__seg--active" style={{ width: `${taskPct}%` }} />
        </div>

        <div className="budget-legend" style={{ flexWrap: "wrap", alignItems: "center", gap: "8px 16px" }}>
          <span>
            <i className="dot dot--routine" /> Diarias: <strong>{formatHours(dailyMin)}</strong>
          </span>
          <span>
            <i className="dot dot--active" /> Semanales: <strong>{formatHours(weeklyTaskMin)}</strong>
          </span>
          <span className="inline-label">
            <i className="dot dot--free" /> Traslados y prep.: <strong>{formatHours(fixedOv)}</strong>
            <InfoBubble
              label="Traslados y preparación"
              text="Tiempo extra estimado por la IA para viajes, cambiarte de ropa o alistarte entre actividades. Para cambiarlo, ve al Asistente IA y dile algo como: «tardo 30 min en ir al trabajo»."
            />
          </span>
          <span className="inline-label">
            <i className="dot dot--free" /> Colchón ({bufferPct}%): <strong>{formatHours(bufferMin)}</strong>
            <InfoBubble
              label="Colchón de imprevistos"
              text="Margen automático para pausas y retrasos inesperados, para que tu horario no quede imposible de cumplir. Puedes ajustarlo en el Asistente IA diciendo: «baja mi colchón al 5%»."
            />
          </span>
          <Link to="/asistente" className="muted" style={{ marginLeft: "auto", fontSize: "0.82rem" }}>
            Ajustar en Asistente IA →
          </Link>
        </div>
      </section>

      {showAdd && (
        <section className="add-drawer" aria-label="Crear nueva actividad">
          <div className="add-drawer__head">
            <h2>Nueva actividad</h2>
            <div className="template-chips">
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
                <label htmlFor="new-act-name">Actividad</label>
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
                <label>Frecuencia</label>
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
                    Diaria
                  </button>
                  <button
                    type="button"
                    className={newFreq === "weekly" ? "is-active" : ""}
                    onClick={() => {
                      setNewFreq("weekly");
                      setNewKind("flexible_deliverable");
                    }}
                  >
                    Semanal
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
              </div>

              <div className="field">
                <label>Importancia</label>
                <div className="prio-tier-group">
                  {PRIORITY_TIERS.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      className={`prio-tier-btn${newPriority === t.value ? " is-active" : ""}`}
                      onClick={() => setNewPriority(t.value)}
                    >
                      {t.label}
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
                {showAdvanced ? "▾ Ocultar opciones" : "▸ Más opciones (área, horario ideal)"}
              </button>
              {showAdvanced && (
                <div className="ux-form-grid" style={{ marginTop: 12 }}>
                  <div className="field">
                    <label>Área</label>
                    <select
                      value={newPillarId}
                      onChange={(e) => setNewPillarId(Number(e.target.value))}
                    >
                      {pillars.length === 0 && (
                        <option value={0}>General (se crea automáticamente)</option>
                      )}
                      {pillars.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Horario ideal</label>
                    <select
                      value={newEnergy}
                      onChange={(e) => setNewEnergy(e.target.value as EnergyLevel | "auto")}
                    >
                      <option value="auto">Automático (según importancia)</option>
                      <option value="high">Mañana (alta energía)</option>
                      <option value="medium">Cualquier hora</option>
                      <option value="low">Tarde / noche</option>
                      <option value="rest">Descanso</option>
                    </select>
                  </div>
                  {newFreq === "weekly" && (
                    <div className="field">
                      <label>Tipo</label>
                      <select
                        value={newKind}
                        onChange={(e) => setNewKind(e.target.value as ActivityKind)}
                      >
                        <option value="flexible_deliverable">Flexible (con meta)</option>
                        <option value="fixed_preferred">Horario fijo</option>
                        <option value="flexible_bucket">Opcional</option>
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
                {creating ? "Guardando…" : "Agregar"}
              </button>
            </div>
          </form>
        </section>
      )}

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
            <p className="muted">No hay actividades aquí todavía.</p>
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
