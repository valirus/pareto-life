import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type {
  Activity,
  ActivityKind,
  ActivityPayload,
  EnergyLevel,
  Overhead,
  Pillar,
} from "../api/types";
import SaturationMeter from "../components/SaturationMeter";
import {
  energyLabel,
  energyShortLabel,
  formatHours,
  formatHoursPerDay,
  formatHoursPerWeek,
  kindLabel,
  priorityFromLabel,
  priorityLabel,
  priorityTone,
  softTint,
} from "../lib/format";

type TimeUnit = "week" | "day";
type PriorityChoice = "high" | "medium" | "low";

const KINDS: { value: ActivityKind; label: string }[] = [
  { value: "flexible_deliverable", label: "Meta semanal flexible" },
  { value: "flexible_bucket", label: "Tiempo libre / flexible" },
  { value: "anchor_daily", label: "Rutina diaria fija" },
  { value: "fixed_preferred", label: "Horario preferido" },
];

const ENERGIES: { value: EnergyLevel; label: string }[] = [
  { value: "high", label: "Mañana (alta energía)" },
  { value: "medium", label: "Energía media" },
  { value: "low", label: "Tarde / noche" },
  { value: "rest", label: "Descanso" },
];

const PILLAR_COLORS: { hex: string; label: string }[] = [
  { hex: "#9A3412", label: "Terracota" },
  { hex: "#2B547E", label: "Azul pizarra" },
  { hex: "#2F6F4E", label: "Verde bosque" },
  { hex: "#9A6700", label: "Ámbar" },
  { hex: "#5B5876", label: "Lavanda" },
  { hex: "#9C5230", label: "Cobre" },
];

function minutesToHoursStr(minutes: number, unit: TimeUnit): string {
  const hrs = unit === "day" ? minutes / 7 / 60 : minutes / 60;
  return String(Math.round(hrs * 100) / 100);
}

function hoursStrToMinutes(raw: string, unit: TimeUnit): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned || !/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const hrs = Number(cleaned);
  if (!Number.isFinite(hrs) || hrs < 0) return null;
  const mins = Math.round(hrs * 60 * (unit === "day" ? 7 : 1));
  if (mins > 10080) return null;
  return mins;
}

interface CardProps {
  activity: Activity;
  pillars: Pillar[];
  unit: TimeUnit;
  onDraftTarget: (id: number, targetMin: number, active: boolean) => void;
  onUpdated: (updated: Activity) => void;
  onDeleted: (id: number) => void;
}

function ActivityCard({
  activity,
  pillars,
  unit,
  onDraftTarget,
  onUpdated,
  onDeleted,
}: CardProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(activity.name);
  const [pillarId, setPillarId] = useState(String(activity.pillar_id));
  const [minMin, setMinMin] = useState(activity.min_min_week);
  const [targetMin, setTargetMin] = useState(activity.target_min_week);
  const [maxMin, setMaxMin] = useState(activity.max_min_week);
  const [minInput, setMinInput] = useState(() => minutesToHoursStr(activity.min_min_week, unit));
  const [targetInput, setTargetInput] = useState(() =>
    minutesToHoursStr(activity.target_min_week, unit),
  );
  const [maxInput, setMaxInput] = useState(() => minutesToHoursStr(activity.max_min_week, unit));
  const [priority, setPriority] = useState(activity.priority);
  const [energy, setEnergy] = useState<EnergyLevel>(activity.energy);
  const [active, setActive] = useState(activity.active);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState(false);

  useEffect(() => {
    setName(activity.name);
    setPillarId(String(activity.pillar_id));
    setMinMin(activity.min_min_week);
    setTargetMin(activity.target_min_week);
    setMaxMin(activity.max_min_week);
    setPriority(activity.priority);
    setEnergy(activity.energy);
    setActive(activity.active);
    setSavedMsg(false);
  }, [activity]);

  useEffect(() => {
    setMinInput(minutesToHoursStr(minMin, unit));
    setTargetInput(minutesToHoursStr(targetMin, unit));
    setMaxInput(minutesToHoursStr(maxMin, unit));
  }, [unit, minMin, targetMin, maxMin]);

  const dirty =
    name.trim() !== activity.name ||
    pillarId !== String(activity.pillar_id) ||
    minMin !== activity.min_min_week ||
    targetMin !== activity.target_min_week ||
    maxMin !== activity.max_min_week ||
    priority !== activity.priority ||
    energy !== activity.energy ||
    active !== activity.active;

  const pillar = pillars.find((p) => String(p.id) === pillarId);
  const pillarColor = pillar?.color ?? activity.pillar_color ?? "#52525b";
  const pillarName = pillar?.name ?? activity.pillar_name ?? "General";
  const tone = priorityTone(priority);

  const sliderMin = minMin;
  const sliderMax = Math.max(maxMin, minMin);
  const sliderStep = sliderMax - sliderMin >= 600 ? 30 : 15;

  const handleSliderChange = (nextTarget: number) => {
    const clamped = Math.min(sliderMax, Math.max(sliderMin, nextTarget));
    setTargetMin(clamped);
    setTargetInput(minutesToHoursStr(clamped, unit));
    setSavedMsg(false);
    setError(null);
    onDraftTarget(activity.id, clamped, active);
  };

  const handlePrioritySelect = (choice: PriorityChoice) => {
    setPriority(priorityFromLabel(choice));
    setSavedMsg(false);
  };

  const handleToggleActive = (nextActive: boolean) => {
    setActive(nextActive);
    setSavedMsg(false);
    onDraftTarget(activity.id, targetMin, nextActive);
  };

  const save = async () => {
    setError(null);
    setSavedMsg(false);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Escribe un nombre para la actividad.");
      return;
    }
    if (!(minMin <= targetMin && targetMin <= maxMin)) {
      setError("El tiempo debe cumplir: mínimo ≤ meta ≤ máximo.");
      return;
    }
    const payload: ActivityPayload = {
      name: trimmedName,
      pillar_id: Number(pillarId),
      min_min_week: minMin,
      target_min_week: targetMin,
      max_min_week: maxMin,
      priority,
      kind: activity.kind,
      energy,
      chunk_min: activity.chunk_min,
      chunk_max: activity.chunk_max,
      active,
    };
    setBusy(true);
    try {
      const updated = await apiRequest<Activity>(`/api/activities/${activity.id}`, {
        method: "PUT",
        body: payload,
      });
      onUpdated(updated);
      setSavedMsg(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/activities/${activity.id}`, { method: "DELETE" });
      onDeleted(activity.id);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const mainTime =
    unit === "day" ? formatHoursPerDay(targetMin) : formatHoursPerWeek(targetMin);
  const subTime =
    unit === "day" ? formatHoursPerWeek(targetMin) : formatHoursPerDay(targetMin);

  return (
    <article className={`activity-card${active ? "" : " activity-card--inactive"}`}>
      <div className="activity-card__head">
        <div className="activity-card__title-wrap">
          <div className="activity-card__title">{name || activity.name}</div>
          <div className="activity-card__badges">
            <span
              className="pillar-tag"
              style={{ background: softTint(pillarColor, 0.12) }}
            >
              <span className="pillar-dot" style={{ background: pillarColor }} />
              {pillarName}
            </span>
            <span className={`priority-pill priority-pill--${tone}`}>
              Prioridad {priorityLabel(priority)}
            </span>
            <span className="badge badge--neutral">{energyShortLabel(energy)}</span>
          </div>
        </div>

        <div className="activity-card__time">
          <div className="activity-card__time-main">{mainTime}</div>
          <div className="activity-card__time-sub">{subTime}</div>
        </div>
      </div>

      <div className="activity-card__slider">
        <input
          type="range"
          aria-label={`Tiempo meta para ${activity.name}`}
          min={sliderMin}
          max={sliderMax}
          step={sliderStep}
          value={targetMin}
          disabled={sliderMin === sliderMax || !active}
          onChange={(e) => handleSliderChange(Number(e.target.value))}
        />
        <div className="activity-card__slider-labels">
          <span>
            Mín: {unit === "day" ? formatHoursPerDay(minMin) : formatHours(minMin)}
          </span>
          <span>
            Máx: {unit === "day" ? formatHoursPerDay(maxMin) : formatHours(maxMin)}
          </span>
        </div>
      </div>

      {editing && (
        <div className="activity-card__editor">
          <div className="field span-2">
            <label htmlFor={`name-${activity.id}`}>Nombre</label>
            <input
              id={`name-${activity.id}`}
              value={name}
              maxLength={120}
              onChange={(e) => {
                setName(e.target.value);
                setSavedMsg(false);
              }}
            />
          </div>

          <div className="field">
            <label htmlFor={`pillar-${activity.id}`}>Área / pilar</label>
            <select
              id={`pillar-${activity.id}`}
              value={pillarId}
              onChange={(e) => {
                setPillarId(e.target.value);
                setSavedMsg(false);
              }}
            >
              {pillars.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor={`priority-${activity.id}`}>Prioridad</label>
            <select
              id={`priority-${activity.id}`}
              value={tone}
              onChange={(e) => handlePrioritySelect(e.target.value as PriorityChoice)}
            >
              <option value="high">Alta</option>
              <option value="medium">Media</option>
              <option value="low">Baja</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor={`min-${activity.id}`}>
              Mínimo ({unit === "day" ? "h/día" : "h/sem"})
            </label>
            <input
              id={`min-${activity.id}`}
              type="text"
              inputMode="decimal"
              value={minInput}
              onChange={(e) => {
                setMinInput(e.target.value);
                const parsed = hoursStrToMinutes(e.target.value, unit);
                if (parsed !== null) {
                  setMinMin(parsed);
                  setSavedMsg(false);
                }
              }}
            />
          </div>

          <div className="field">
            <label htmlFor={`target-${activity.id}`}>
              Meta ({unit === "day" ? "h/día" : "h/sem"})
            </label>
            <input
              id={`target-${activity.id}`}
              type="text"
              inputMode="decimal"
              value={targetInput}
              onChange={(e) => {
                setTargetInput(e.target.value);
                const parsed = hoursStrToMinutes(e.target.value, unit);
                if (parsed !== null) {
                  setTargetMin(parsed);
                  setSavedMsg(false);
                  onDraftTarget(activity.id, parsed, active);
                }
              }}
            />
          </div>

          <div className="field">
            <label htmlFor={`max-${activity.id}`}>
              Máximo ({unit === "day" ? "h/día" : "h/sem"})
            </label>
            <input
              id={`max-${activity.id}`}
              type="text"
              inputMode="decimal"
              value={maxInput}
              onChange={(e) => {
                setMaxInput(e.target.value);
                const parsed = hoursStrToMinutes(e.target.value, unit);
                if (parsed !== null) {
                  setMaxMin(parsed);
                  setSavedMsg(false);
                }
              }}
            />
          </div>

          <div className="field">
            <label htmlFor={`energy-${activity.id}`}>Momento ideal</label>
            <select
              id={`energy-${activity.id}`}
              value={energy}
              onChange={(e) => {
                setEnergy(e.target.value as EnergyLevel);
                setSavedMsg(false);
              }}
            >
              {ENERGIES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="span-2 muted" style={{ fontSize: "var(--text-xs)" }}>
            {kindLabel(activity.kind)} · sesiones de {formatHours(activity.chunk_min)} a{" "}
            {formatHours(activity.chunk_max)}
          </div>
        </div>
      )}

      {error && (
        <div className="field-error" role="alert">
          {error}
        </div>
      )}

      <div className="activity-card__footer">
        <label className="check-inline">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => handleToggleActive(e.target.checked)}
          />
          <span>Incluir</span>
        </label>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "Ocultar detalles" : "Editar"}
          </button>

          {dirty && (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={() => void save()}
            >
              {busy ? "Guardando…" : "Guardar"}
            </button>
          )}

          {savedMsg && !dirty && (
            <span className="badge badge--ok" role="status">
              Guardado
            </span>
          )}

          {editing && (
            <button
              type="button"
              className={`btn btn--sm ${confirmDelete ? "btn--danger" : "btn--ghost"}`}
              disabled={busy}
              onClick={() => void remove()}
              onBlur={() => setConfirmDelete(false)}
            >
              {confirmDelete ? "¿Confirmar?" : "Eliminar"}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export default function ObjetivosScreen() {
  const [pillars, setPillars] = useState<Pillar[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [drafts, setDrafts] = useState<Record<number, { target: number; active: boolean }>>({});
  const [overhead, setOverhead] = useState<Overhead | null>(null);
  const [bufferPct, setBufferPct] = useState(10);
  const [fixedHours, setFixedHours] = useState("0");
  const [unit, setUnit] = useState<TimeUnit>("week");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [savingOverhead, setSavingOverhead] = useState(false);
  const [seeding, setSeeding] = useState<"primo" | "template" | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [addName, setAddName] = useState("");
  const [addPillarId, setAddPillarId] = useState("");
  const [addHours, setAddHours] = useState("3");
  const [addMinHours, setAddMinHours] = useState("1");
  const [addMaxHours, setAddMaxHours] = useState("5");
  const [addPriority, setAddPriority] = useState<PriorityChoice>("medium");
  const [addEnergy, setAddEnergy] = useState<EnergyLevel>("medium");
  const [addKind, setAddKind] = useState<ActivityKind>("flexible_deliverable");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [newPillarName, setNewPillarName] = useState("");
  const [newPillarColor, setNewPillarColor] = useState(PILLAR_COLORS[0].hex);
  const [creatingPillar, setCreatingPillar] = useState(false);
  const [pillarError, setPillarError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadError(null);
    try {
      const [p, a, o] = await Promise.all([
        apiRequest<Pillar[]>("/api/pillars"),
        apiRequest<Activity[]>("/api/activities"),
        apiRequest<Overhead>("/api/overhead"),
      ]);
      setPillars(p);
      setActivities(a);
      setDrafts({});
      setOverhead(o);
      setBufferPct(o.buffer_pct);
      setFixedHours(String(Math.round((o.fixed_overhead_min_week / 60) * 10) / 10));
      setAddPillarId((prev) => prev || (p[0] ? String(p[0].id) : ""));
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleDraftTarget = useCallback((id: number, target: number, active: boolean) => {
    setDrafts((prev) => ({ ...prev, [id]: { target, active } }));
  }, []);

  const totalTarget = useMemo(() => {
    return activities.reduce((sum, a) => {
      const d = drafts[a.id];
      const isActive = d ? d.active : a.active;
      if (!isActive) return sum;
      return sum + (d ? d.target : a.target_min_week);
    }, 0);
  }, [activities, drafts]);

  const fixedOverheadMin = useMemo(() => {
    const parsed = hoursStrToMinutes(fixedHours, "week");
    return parsed ?? 0;
  }, [fixedHours]);

  const capacity = useMemo(() => {
    const h = Math.min(10080, Math.max(0, fixedOverheadMin));
    const b = Math.min(50, Math.max(0, Number.isFinite(bufferPct) ? bufferPct : 0));
    return Math.max(0, Math.floor((10080 - h) * (1 - b / 100)));
  }, [bufferPct, fixedOverheadMin]);

  const overheadDirty =
    overhead !== null &&
    (bufferPct !== overhead.buffer_pct || fixedOverheadMin !== overhead.fixed_overhead_min_week);

  const saveOverhead = async () => {
    setNotice(null);
    if (!Number.isInteger(bufferPct) || bufferPct < 0 || bufferPct > 50) {
      setNotice({ kind: "error", text: "El margen debe estar entre 0% y 50%." });
      return;
    }
    const parsedFixed = hoursStrToMinutes(fixedHours, "week");
    if (parsedFixed === null) {
      setNotice({ kind: "error", text: "Ingresa horas válidas para tu tiempo fijo." });
      return;
    }
    setSavingOverhead(true);
    try {
      const updated = await apiRequest<Overhead>("/api/overhead", {
        method: "PUT",
        body: { buffer_pct: bufferPct, fixed_overhead_min_week: parsedFixed },
      });
      setOverhead(updated);
      setBufferPct(updated.buffer_pct);
      setFixedHours(String(Math.round((updated.fixed_overhead_min_week / 60) * 10) / 10));
      setNotice({ kind: "ok", text: "Tu capacidad semanal se guardó correctamente." });
    } catch (err) {
      setNotice({ kind: "error", text: errorMessage(err) });
    } finally {
      setSavingOverhead(false);
    }
  };

  const loadSeed = async (kind: "primo" | "template") => {
    const hasData = activities.length > 0 || pillars.length > 0;
    if (
      hasData &&
      !window.confirm("Esto reemplazará tus actividades actuales. ¿Deseas continuar?")
    ) {
      return;
    }
    setNotice(null);
    setSeeding(kind);
    try {
      await apiRequest(`/api/seed/${kind}${hasData ? "?replace=true" : ""}`, {
        method: "POST",
      });
      await loadAll();
      setNotice({
        kind: "ok",
        text:
          kind === "primo"
            ? "Ejemplo Primo cargado: 11 actividades listas para organizar."
            : "Plantilla inicial cargada con 5 actividades base.",
      });
    } catch (err) {
      setNotice({ kind: "error", text: errorMessage(err) });
    } finally {
      setSeeding(null);
    }
  };

  const addPillar = async (event: FormEvent) => {
    event.preventDefault();
    setPillarError(null);
    const trimmed = newPillarName.trim();
    if (!trimmed) {
      setPillarError("Escribe un nombre para el área.");
      return;
    }
    setCreatingPillar(true);
    try {
      const created = await apiRequest<Pillar>("/api/pillars", {
        method: "POST",
        body: { name: trimmed, color: newPillarColor, position: pillars.length },
      });
      setPillars((prev) => [...prev, created]);
      setNewPillarName("");
      setAddPillarId((prev) => prev || String(created.id));
      setNotice({ kind: "ok", text: `Área «${created.name}» creada.` });
    } catch (err) {
      setPillarError(errorMessage(err));
    } finally {
      setCreatingPillar(false);
    }
  };

  const addActivity = async (event: FormEvent) => {
    event.preventDefault();
    setAddError(null);
    const trimmed = addName.trim();
    if (!trimmed) {
      setAddError("Escribe el nombre de la actividad.");
      return;
    }
    if (!addPillarId) {
      setAddError("Primero elige o crea un área.");
      return;
    }
    const min = hoursStrToMinutes(addMinHours, "week");
    const target = hoursStrToMinutes(addHours, "week");
    const max = hoursStrToMinutes(addMaxHours, "week");
    if (min === null || target === null || max === null) {
      setAddError("Revisa las horas semanales (deben ser números válidos).");
      return;
    }
    if (!(min <= target && target <= max)) {
      setAddError("Asegúrate de que Mínimo ≤ Meta ≤ Máximo.");
      return;
    }

    const payload: ActivityPayload = {
      name: trimmed,
      pillar_id: Number(addPillarId),
      min_min_week: min,
      target_min_week: target,
      max_min_week: max,
      priority: priorityFromLabel(addPriority),
      kind: addKind,
      energy: addEnergy,
      chunk_min: 30,
      chunk_max: 120,
      active: true,
    };

    setAdding(true);
    try {
      const created = await apiRequest<Activity>("/api/activities", {
        method: "POST",
        body: payload,
      });
      setActivities((prev) => [...prev, created]);
      setAddName("");
      setAddHours("3");
      setAddMinHours("1");
      setAddMaxHours("5");
      setShowAdd(false);
      setNotice({ kind: "ok", text: `Actividad «${created.name}» añadida.` });
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  if (loading) {
    return (
      <main className="page-shell" aria-busy="true">
        <div className="skeleton" style={{ height: 42, width: "45%", marginBottom: 16 }} />
        <div className="skeleton" style={{ height: 130, marginBottom: 24 }} />
        <div className="skeleton" style={{ height: 320 }} />
        <p className="muted" style={{ marginTop: 16 }}>
          Cargando tus actividades…
        </p>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="page-shell">
        <div className="notice notice--error" role="alert">
          <span>No se pudieron cargar tus actividades: {loadError}</span>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              setLoading(true);
              void loadAll();
            }}
          >
            Reintentar
          </button>
        </div>
      </main>
    );
  }

  const sortedActivities = [...activities].sort((a, b) => a.position - b.position || a.id - b.id);
  const activeCount = activities.filter((a) => a.active).length;

  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <div className="page-head__eyebrow">Paso 1 de 3 · Actividades</div>
          <h1>¿Qué quieres organizar esta semana?</h1>
          <p className="lede">
            Ajusta tus metas en horas y marca qué es prioritario. Cuando estés listo, te mostraremos
            3 opciones de plan adaptadas a tu tiempo disponible.
          </p>
        </div>

        <div className="page-head__actions">
          <button
            type="button"
            className="btn btn--ghost"
            disabled={seeding !== null}
            onClick={() => void loadSeed("primo")}
          >
            {seeding === "primo" ? "Cargando…" : "Cargar ejemplo Primo"}
          </button>
          {sortedActivities.length > 0 && (
            <Link to="/pareto" className="btn btn--primary">
              Ver opciones de plan →
            </Link>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`notice ${notice.kind === "error" ? "notice--error" : "notice--ok"}`}
          role={notice.kind === "error" ? "alert" : "status"}
          style={{ marginBottom: "var(--space-5)" }}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setNotice(null)}
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Tiempo usado vs disponible */}
      <section className="card capacity-card" aria-labelledby="capacidad-title">
        <div>
          <h2 id="capacidad-title" style={{ marginBottom: "var(--space-3)" }}>
            Tiempo usado vs. disponible
          </h2>
          <SaturationMeter total={totalTarget} capacity={capacity} />
        </div>

        <div className="capacity-controls">
          <div className="field">
            <label htmlFor="buffer-pct">
              Margen para imprevistos: <strong className="num">{bufferPct}%</strong>
            </label>
            <input
              id="buffer-pct"
              type="range"
              min={0}
              max={40}
              step={1}
              value={bufferPct}
              onChange={(e) => setBufferPct(Number(e.target.value))}
            />
            <span className="hint">Reserva automática para traslados, pausas y cambios.</span>
          </div>

          <div className="field">
            <label htmlFor="fixed-overhead">Horas fijas fuera del plan (por semana)</label>
            <input
              id="fixed-overhead"
              type="text"
              inputMode="decimal"
              value={fixedHours}
              onChange={(e) => setFixedHours(e.target.value)}
            />
          </div>

          {overheadDirty && (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={savingOverhead}
              onClick={() => void saveOverhead()}
            >
              {savingOverhead ? "Guardando…" : "Guardar capacidad"}
            </button>
          )}
        </div>
      </section>

      {/* Lista de actividades */}
      <section className="section" aria-labelledby="actividades-title">
        <div className="toolbar-row">
          <div>
            <h2 id="actividades-title">Tus actividades</h2>
            <p className="section__subtitle">
              {activeCount} activas de {sortedActivities.length} · desliza para ajustar tu meta
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div className="segmented" role="group" aria-label="Unidad de tiempo">
              <button
                type="button"
                className={`segmented__btn${unit === "week" ? " active" : ""}`}
                onClick={() => setUnit("week")}
              >
                Horas / semana
              </button>
              <button
                type="button"
                className={`segmented__btn${unit === "day" ? " active" : ""}`}
                onClick={() => setUnit("day")}
              >
                Horas / día
              </button>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => setShowAdd((v) => !v)}
            >
              {showAdd ? "Cerrar formulario" : "+ Nueva actividad"}
            </button>
          </div>
        </div>

        {pillars.length > 0 && (
          <div className="pillar-bar" style={{ marginBottom: "var(--space-4)" }}>
            {pillars.map((p) => (
              <span
                key={p.id}
                className="pillar-tag"
                style={{ background: softTint(p.color, 0.12) }}
              >
                <span className="pillar-dot" style={{ background: p.color }} />
                {p.name}
              </span>
            ))}
          </div>
        )}

        {showAdd && (
          <div className="card" style={{ marginBottom: "var(--space-5)" }}>
            <h3 style={{ marginBottom: "var(--space-4)" }}>Añadir actividad</h3>
            <form onSubmit={addActivity} noValidate>
              <div className="add-form-grid">
                <div className="field span-2">
                  <label htmlFor="add-name">Nombre de la actividad</label>
                  <input
                    id="add-name"
                    placeholder="Ej. Leer, Gimnasio, Inglés…"
                    value={addName}
                    maxLength={120}
                    onChange={(e) => setAddName(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="add-pillar">Área</label>
                  <select
                    id="add-pillar"
                    value={addPillarId}
                    onChange={(e) => setAddPillarId(e.target.value)}
                    disabled={pillars.length === 0}
                  >
                    {pillars.length === 0 && <option value="">Sin áreas aún</option>}
                    {pillars.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="add-priority">Prioridad</label>
                  <select
                    id="add-priority"
                    value={addPriority}
                    onChange={(e) => setAddPriority(e.target.value as PriorityChoice)}
                  >
                    <option value="high">Alta</option>
                    <option value="medium">Media</option>
                    <option value="low">Baja</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="add-min">Mínimo (h/sem)</label>
                  <input
                    id="add-min"
                    type="text"
                    inputMode="decimal"
                    value={addMinHours}
                    onChange={(e) => setAddMinHours(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="add-target">Meta ideal (h/sem)</label>
                  <input
                    id="add-target"
                    type="text"
                    inputMode="decimal"
                    value={addHours}
                    onChange={(e) => setAddHours(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="add-max">Máximo (h/sem)</label>
                  <input
                    id="add-max"
                    type="text"
                    inputMode="decimal"
                    value={addMaxHours}
                    onChange={(e) => setAddMaxHours(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="add-energy">Momento ideal</label>
                  <select
                    id="add-energy"
                    value={addEnergy}
                    onChange={(e) => setAddEnergy(e.target.value as EnergyLevel)}
                  >
                    {ENERGIES.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {energyLabel(opt.value)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field span-2">
                  <label htmlFor="add-kind">Cómo prefieres organizarla</label>
                  <select
                    id="add-kind"
                    value={addKind}
                    onChange={(e) => setAddKind(e.target.value as ActivityKind)}
                  >
                    {KINDS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field span-2" style={{ justifyContent: "flex-end" }}>
                  <button type="submit" className="btn btn--primary" disabled={adding}>
                    {adding ? "Añadiendo…" : "Guardar actividad"}
                  </button>
                </div>
              </div>

              {addError && (
                <div className="field-error" role="alert" style={{ marginTop: 10 }}>
                  {addError}
                </div>
              )}
            </form>

            <div
              style={{
                marginTop: "var(--space-5)",
                paddingTop: "var(--space-4)",
                borderTop: "1px solid var(--color-rule)",
              }}
            >
              <form onSubmit={addPillar} noValidate className="form-row">
                <div className="field" style={{ flex: "1 1 200px", maxWidth: 260 }}>
                  <label htmlFor="new-pillar-name">¿Necesitas una nueva área?</label>
                  <input
                    id="new-pillar-name"
                    placeholder="Ej. Proyectos, Familia…"
                    value={newPillarName}
                    maxLength={60}
                    onChange={(e) => setNewPillarName(e.target.value)}
                  />
                </div>
                <div className="field" style={{ width: 150 }}>
                  <label htmlFor="new-pillar-color">Color</label>
                  <select
                    id="new-pillar-color"
                    value={newPillarColor}
                    onChange={(e) => setNewPillarColor(e.target.value)}
                  >
                    {PILLAR_COLORS.map((c) => (
                      <option key={c.hex} value={c.hex}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="btn btn--ghost" disabled={creatingPillar}>
                  {creatingPillar ? "Creando…" : "Crear área"}
                </button>
              </form>
              {pillarError && (
                <div className="field-error" role="alert" style={{ marginTop: 8 }}>
                  {pillarError}
                </div>
              )}
            </div>
          </div>
        )}

        {sortedActivities.length === 0 ? (
          <div className="empty">
            <h3>Todavía no tienes actividades cargadas</h3>
            <p className="muted">
              Puedes empezar en un clic con el ejemplo Primo o crear tus propias actividades arriba.
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn--primary"
                disabled={seeding !== null}
                onClick={() => void loadSeed("primo")}
              >
                {seeding === "primo" ? "Cargando…" : "Cargar ejemplo Primo"}
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={seeding !== null}
                onClick={() => void loadSeed("template")}
              >
                Empezar con plantilla básica
              </button>
            </div>
          </div>
        ) : (
          <div className="activity-grid">
            {sortedActivities.map((activity) => (
              <ActivityCard
                key={activity.id}
                activity={activity}
                pillars={pillars}
                unit={unit}
                onDraftTarget={handleDraftTarget}
                onUpdated={(updated) => {
                  setActivities((prev) =>
                    prev.map((item) => (item.id === updated.id ? updated : item)),
                  );
                  setDrafts((prev) => {
                    const copy = { ...prev };
                    delete copy[updated.id];
                    return copy;
                  });
                }}
                onDeleted={(id) => {
                  setActivities((prev) => prev.filter((item) => item.id !== id));
                  setNotice({ kind: "ok", text: "Actividad eliminada." });
                }}
              />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
