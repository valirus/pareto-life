import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type { Activity, ActivityPayload, EnergyLevel, Overhead, Pillar } from "../api/types";

const MOMENT_OPTIONS: { value: EnergyLevel; label: string }[] = [
  { value: "high", label: "Mañana (foco)" },
  { value: "medium", label: "Día (normal)" },
  { value: "low", label: "Tarde / noche" },
  { value: "rest", label: "Descanso" },
];

const PILLAR_COLORS = ["#7A2E1C", "#34506B", "#3C6B4A", "#8A6116", "#5C5A6E", "#9C5A33"];

function minToHoursStr(min: number): string {
  const h = Math.round((min / 60) * 10) / 10;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

function hoursStrToMin(raw: string): number | null {
  const n = Number(raw.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0 || n > 168) return null;
  return Math.max(5, Math.round((n * 60) / 5) * 5);
}

function formatHours(min: number): string {
  const h = min / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

function ActivityRow({
  activity,
  pillars,
  onUpdated,
  onDeleted,
}: {
  activity: Activity;
  pillars: Pillar[];
  onUpdated: (updated: Activity) => void;
  onDeleted: (id: number) => void;
}) {
  const [name, setName] = useState(activity.name);
  const [pillarId, setPillarId] = useState(String(activity.pillar_id));
  const [hours, setHours] = useState(() => minToHoursStr(activity.target_min_week));
  const [priority, setPriority] = useState(String(activity.priority));
  const [energy, setEnergy] = useState<EnergyLevel>(activity.energy);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setName(activity.name);
    setPillarId(String(activity.pillar_id));
    setHours(minToHoursStr(activity.target_min_week));
    setPriority(String(activity.priority));
    setEnergy(activity.energy);
    setSaved(false);
  }, [activity]);

  const dirty =
    name !== activity.name ||
    pillarId !== String(activity.pillar_id) ||
    hours !== minToHoursStr(activity.target_min_week) ||
    priority !== String(activity.priority) ||
    energy !== activity.energy;

  const save = async () => {
    setError(null);
    setSaved(false);
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Escribe un nombre.");
      return;
    }
    const targetMin = hoursStrToMin(hours);
    if (targetMin === null) {
      setError("Horas debe ser un número mayor a 0.");
      return;
    }
    // Mantiene proporciones seguras de min/max sin pedirlas al usuario
    const minMin = Math.min(activity.min_min_week, targetMin);
    const maxMin = Math.max(activity.max_min_week, targetMin);

    const payload: ActivityPayload = {
      name: trimmed,
      pillar_id: Number(pillarId),
      min_min_week: minMin,
      target_min_week: targetMin,
      max_min_week: Math.min(10080, maxMin),
      priority: Number(priority),
      kind: activity.kind,
      energy,
      chunk_min: activity.chunk_min,
      chunk_max: activity.chunk_max,
      active: true,
    };
    setBusy(true);
    try {
      const updated = await apiRequest<Activity>(`/api/activities/${activity.id}`, {
        method: "PUT",
        body: payload,
      });
      onUpdated(updated);
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/api/activities/${activity.id}`, { method: "DELETE" });
      onDeleted(activity.id);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="simple-act-row">
      <input
        aria-label={`Nombre de ${activity.name}`}
        value={name}
        maxLength={120}
        onChange={(e) => {
          setSaved(false);
          setName(e.target.value);
        }}
      />
      <select
        aria-label={`Categoría de ${activity.name}`}
        value={pillarId}
        onChange={(e) => {
          setSaved(false);
          setPillarId(e.target.value);
        }}
      >
        {pillars.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <div className="hours-input">
        <input
          aria-label={`Horas semanales de ${activity.name}`}
          type="number"
          min={0.5}
          max={168}
          step={0.5}
          value={hours}
          onChange={(e) => {
            setSaved(false);
            setHours(e.target.value);
          }}
        />
        <span>h/sem</span>
      </div>
      <select
        aria-label={`Prioridad de ${activity.name}`}
        value={priority}
        onChange={(e) => {
          setSaved(false);
          setPriority(e.target.value);
        }}
      >
        <option value="5">5 · Esencial</option>
        <option value="4">4 · Alta</option>
        <option value="3">3 · Media</option>
        <option value="2">2 · Baja</option>
        <option value="1">1 · Opcional</option>
      </select>
      <select
        aria-label={`Momento de ${activity.name}`}
        value={energy}
        onChange={(e) => {
          setSaved(false);
          setEnergy(e.target.value as EnergyLevel);
        }}
      >
        {MOMENT_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <div className="simple-act-row__actions">
        <button
          type="button"
          className="btn btn--sm"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          {busy ? "…" : saved ? "Listo" : "Guardar"}
        </button>
        <button
          type="button"
          className={`btn btn--sm ${confirming ? "btn--danger" : "btn--ghost"}`}
          disabled={busy}
          onClick={() => void remove()}
          onBlur={() => setConfirming(false)}
        >
          {confirming ? "¿Borrar?" : "×"}
        </button>
      </div>
      {error && (
        <div className="field-error" style={{ gridColumn: "1 / -1" }} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export default function ObjetivosScreen() {
  const [pillars, setPillars] = useState<Pillar[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [overhead, setOverhead] = useState<Overhead | null>(null);
  const [bufferPct, setBufferPct] = useState(10);
  const [fixedOverhead, setFixedOverhead] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [seeding, setSeeding] = useState(false);

  const [newName, setNewName] = useState("");
  const [newPillarId, setNewPillarId] = useState("");
  const [newHours, setNewHours] = useState("4");
  const [newPriority, setNewPriority] = useState("3");
  const [newEnergy, setNewEnergy] = useState<EnergyLevel>("medium");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [newPillarName, setNewPillarName] = useState("");
  const [creatingPillar, setCreatingPillar] = useState(false);
  const [savingOverhead, setSavingOverhead] = useState(false);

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
      setOverhead(o);
      setBufferPct(o.buffer_pct);
      setFixedOverhead(o.fixed_overhead_min_week);
      setNewPillarId((prev) => prev || (p[0] ? String(p[0].id) : ""));
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const totalTargetMin = useMemo(
    () => activities.filter((a) => a.active).reduce((sum, a) => sum + a.target_min_week, 0),
    [activities],
  );
  const capacityMin = useMemo(() => {
    const h = Math.min(10080, Math.max(0, Number.isFinite(fixedOverhead) ? fixedOverhead : 0));
    const b = Math.min(50, Math.max(0, Number.isFinite(bufferPct) ? bufferPct : 0));
    return Math.max(0, Math.floor((10080 - h) * (1 - b / 100)));
  }, [bufferPct, fixedOverhead]);

  const over = totalTargetMin > capacityMin;
  const fillPct = Math.min(100, capacityMin > 0 ? (totalTargetMin / capacityMin) * 100 : 0);

  const loadPreset = async (kind: "primo" | "template") => {
    const hasData = activities.length > 0 || pillars.length > 0;
    if (hasData && !window.confirm("Esto reemplaza tus actividades actuales. ¿Continuar?")) {
      return;
    }
    setSeeding(true);
    setNotice(null);
    try {
      await apiRequest(`/api/seed/${kind}${hasData ? "?replace=true" : ""}`, { method: "POST" });
      await loadAll();
      setNotice({ kind: "ok", text: "Plantilla cargada." });
    } catch (err) {
      setNotice({ kind: "error", text: errorMessage(err) });
    } finally {
      setSeeding(false);
    }
  };

  const addActivity = async (e: FormEvent) => {
    e.preventDefault();
    setAddError(null);
    const trimmed = newName.trim();
    if (!trimmed) {
      setAddError("Escribe el nombre de la actividad.");
      return;
    }
    if (!newPillarId) {
      setAddError("Primero crea una categoría o carga una plantilla.");
      return;
    }
    const targetMin = hoursStrToMin(newHours);
    if (targetMin === null) {
      setAddError("Ingresa las horas semanales (ej. 4).");
      return;
    }
    const minMin = Math.max(30, Math.round((targetMin * 0.5) / 5) * 5);
    const maxMin = Math.min(10080, Math.round((targetMin * 1.25) / 5) * 5);
    const payload: ActivityPayload = {
      name: trimmed,
      pillar_id: Number(newPillarId),
      min_min_week: Math.min(minMin, targetMin),
      target_min_week: targetMin,
      max_min_week: Math.max(maxMin, targetMin),
      priority: Number(newPriority),
      kind: "flexible_bucket",
      energy: newEnergy,
      chunk_min: Math.min(30, targetMin),
      chunk_max: Math.min(120, Math.max(60, targetMin)),
      active: true,
    };
    setAdding(true);
    try {
      const created = await apiRequest<Activity>("/api/activities", {
        method: "POST",
        body: payload,
      });
      setActivities((prev) => [...prev, created]);
      setNewName("");
      setNewHours("4");
      setNotice({ kind: "ok", text: `«${created.name}» agregada.` });
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  const addPillar = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newPillarName.trim();
    if (!trimmed) return;
    setCreatingPillar(true);
    try {
      const color = PILLAR_COLORS[pillars.length % PILLAR_COLORS.length];
      const created = await apiRequest<Pillar>("/api/pillars", {
        method: "POST",
        body: { name: trimmed, color, position: pillars.length },
      });
      setPillars((prev) => [...prev, created]);
      setNewPillarId((prev) => prev || String(created.id));
      setNewPillarName("");
    } catch (err) {
      setNotice({ kind: "error", text: errorMessage(err) });
    } finally {
      setCreatingPillar(false);
    }
  };

  const saveOverhead = async () => {
    setSavingOverhead(true);
    try {
      const updated = await apiRequest<Overhead>("/api/overhead", {
        method: "PUT",
        body: { buffer_pct: bufferPct, fixed_overhead_min_week: fixedOverhead },
      });
      setOverhead(updated);
      setNotice({ kind: "ok", text: "Ajustes de descanso guardados." });
    } catch (err) {
      setNotice({ kind: "error", text: errorMessage(err) });
    } finally {
      setSavingOverhead(false);
    }
  };

  if (loading) {
    return (
      <main className="page-shell">
        <div className="skeleton" style={{ height: 48, width: "40%", marginBottom: 16 }} />
        <div className="skeleton" style={{ height: 220 }} />
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="page-shell">
        <div className="notice notice--error" role="alert">
          {loadError}
        </div>
        <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => void loadAll()}>
          Reintentar
        </button>
      </main>
    );
  }

  const sorted = [...activities].sort((a, b) => b.priority - a.priority || a.id - b.id);
  const overheadDirty =
    overhead !== null &&
    (bufferPct !== overhead.buffer_pct || fixedOverhead !== overhead.fixed_overhead_min_week);

  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <h1>Tus actividades semanales</h1>
          <p className="lede">
            Define cuántas horas a la semana quieres dedicar a cada cosa y su prioridad.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link to="/pareto" className="btn btn--primary">
            Armar mi calendario →
          </Link>
        </div>
      </div>

      {notice && (
        <div
          className={`notice ${notice.kind === "error" ? "notice--error" : "notice--ok"}`}
          style={{ marginTop: 16 }}
        >
          {notice.text}
        </div>
      )}

      <div className={`simple-meter ${over ? "simple-meter--over" : ""}`}>
        <div className="simple-meter__top">
          <span>
            <strong>{formatHours(totalTargetMin)}</strong> planeadas de{" "}
            <strong>{formatHours(capacityMin)}</strong> disponibles por semana
          </span>
          <span className={over ? "simple-meter__alert" : "muted"}>
            {over
              ? `Sobran ${formatHours(totalTargetMin - capacityMin)} — el planificador recortará lo menos prioritario`
              : `${formatHours(capacityMin - totalTargetMin)} libres`}
          </span>
        </div>
        <div className="simple-meter__bar">
          <div style={{ width: `${fillPct}%` }} />
        </div>
      </div>

      <section className="section">
        {sorted.length === 0 ? (
          <div className="empty">
            <h3>Todavía no tienes actividades</h3>
            <p className="muted">Empieza con una base rápida y edítala a tu gusto.</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              <button
                type="button"
                className="btn btn--primary"
                disabled={seeding}
                onClick={() => void loadPreset("template")}
              >
                Empezar con plantilla simple (5)
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={seeding}
                onClick={() => void loadPreset("primo")}
              >
                Cargar rutina completa (11)
              </button>
            </div>
          </div>
        ) : (
          <div className="simple-act-list">
            <div className="simple-act-row simple-act-row--head" aria-hidden="true">
              <span>Actividad</span>
              <span>Categoría</span>
              <span>Horas/sem</span>
              <span>Prioridad</span>
              <span>Momento</span>
              <span />
            </div>
            {sorted.map((act) => (
              <ActivityRow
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

      <section className="section">
        <h2 style={{ marginBottom: 12 }}>Agregar actividad</h2>
        <form onSubmit={addActivity} className="simple-add-form" noValidate>
          <input
            placeholder="Ej. Gimnasio, Tesis, Inglés…"
            value={newName}
            maxLength={120}
            onChange={(e) => setNewName(e.target.value)}
          />
          <select
            value={newPillarId}
            onChange={(e) => setNewPillarId(e.target.value)}
            disabled={pillars.length === 0}
          >
            {pillars.length === 0 && <option value="">Sin categorías</option>}
            {pillars.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <div className="hours-input">
            <input
              type="number"
              min={0.5}
              max={168}
              step={0.5}
              value={newHours}
              onChange={(e) => setNewHours(e.target.value)}
            />
            <span>h/sem</span>
          </div>
          <select value={newPriority} onChange={(e) => setNewPriority(e.target.value)}>
            <option value="5">5 · Esencial</option>
            <option value="4">4 · Alta</option>
            <option value="3">3 · Media</option>
            <option value="2">2 · Baja</option>
            <option value="1">1 · Opcional</option>
          </select>
          <select
            value={newEnergy}
            onChange={(e) => setNewEnergy(e.target.value as EnergyLevel)}
          >
            {MOMENT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn--primary" disabled={adding}>
            {adding ? "Agregando…" : "+ Agregar"}
          </button>
        </form>
        {addError && (
          <div className="field-error" style={{ marginTop: 8 }}>
            {addError}
          </div>
        )}
      </section>

      <details className="simple-advanced">
        <summary>Ajustes avanzados (categorías, margen libre y plantillas)</summary>
        <div className="simple-advanced__body">
          <form onSubmit={addPillar} className="inline-row">
            <input
              placeholder="Nueva categoría (ej. Universidad)"
              value={newPillarName}
              maxLength={60}
              onChange={(e) => setNewPillarName(e.target.value)}
            />
            <button type="submit" className="btn btn--ghost btn--sm" disabled={creatingPillar}>
              + Categoría
            </button>
          </form>

          <div className="inline-row">
            <label>
              Colchón libre (%):
              <input
                type="number"
                min={0}
                max={50}
                value={bufferPct}
                onChange={(e) => setBufferPct(Number(e.target.value))}
                style={{ width: 72, marginLeft: 8 }}
              />
            </label>
            <label>
              Tiempo fijo no agendable (min/sem):
              <input
                type="number"
                min={0}
                max={5000}
                step={30}
                value={fixedOverhead}
                onChange={(e) => setFixedOverhead(Number(e.target.value))}
                style={{ width: 92, marginLeft: 8 }}
              />
            </label>
            <button
              type="button"
              className="btn btn--sm"
              disabled={savingOverhead || !overheadDirty}
              onClick={() => void saveOverhead()}
            >
              {savingOverhead ? "Guardando…" : "Guardar"}
            </button>
          </div>

          <div className="inline-row">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={seeding}
              onClick={() => void loadPreset("template")}
            >
              Restaurar plantilla simple
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={seeding}
              onClick={() => void loadPreset("primo")}
            >
              Cargar ejemplo completo
            </button>
          </div>
        </div>
      </details>
    </main>
  );
}
