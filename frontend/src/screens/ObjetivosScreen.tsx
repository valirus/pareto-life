import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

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
import { formatNumber } from "../lib/format";

const KINDS: { value: ActivityKind; label: string }[] = [
  { value: "flexible_bucket", label: "Flexible (bucket)" },
  { value: "flexible_deliverable", label: "Entregable flexible" },
  { value: "anchor_daily", label: "Ancla diaria" },
  { value: "fixed_preferred", label: "Fija preferida" },
];

const ENERGIES: { value: EnergyLevel; label: string }[] = [
  { value: "high", label: "Alta (mañana)" },
  { value: "medium", label: "Media" },
  { value: "low", label: "Baja (tarde/noche)" },
  { value: "rest", label: "Descanso" },
];

const PILLAR_COLORS = [
  "#7A2E1C",
  "#34506B",
  "#3C6B4A",
  "#8A6116",
  "#5C5A6E",
  "#9C5A33",
];

interface RowState {
  name: string;
  pillar_id: string;
  min: string;
  target: string;
  max: string;
  priority: string;
  energy: EnergyLevel;
  active: boolean;
}

interface AddState extends RowState {
  kind: ActivityKind;
  chunk_min: string;
  chunk_max: string;
}

const EMPTY_ADD: AddState = {
  name: "",
  pillar_id: "",
  min: "0",
  target: "120",
  max: "240",
  priority: "3",
  energy: "medium",
  active: true,
  kind: "flexible_bucket",
  chunk_min: "30",
  chunk_max: "120",
};

function parseNonNegInt(raw: string): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0 || value > 10080) return null;
  return value;
}

function validateBands(min: number, target: number, max: number): string | null {
  if (!(min <= target && target <= max)) {
    return "Las bandas deben cumplir mín ≤ meta ≤ máx.";
  }
  return null;
}

interface RowProps {
  activity: Activity;
  pillars: Pillar[];
  onUpdated: (updated: Activity) => void;
  onDeleted: (id: number) => void;
}

function ActivityRow({ activity, pillars, onUpdated, onDeleted }: RowProps) {
  const [form, setForm] = useState<RowState>(() => ({
    name: activity.name,
    pillar_id: String(activity.pillar_id),
    min: String(activity.min_min_week),
    target: String(activity.target_min_week),
    max: String(activity.max_min_week),
    priority: String(activity.priority),
    energy: activity.energy,
    active: activity.active,
  }));
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setForm({
      name: activity.name,
      pillar_id: String(activity.pillar_id),
      min: String(activity.min_min_week),
      target: String(activity.target_min_week),
      max: String(activity.max_min_week),
      priority: String(activity.priority),
      energy: activity.energy,
      active: activity.active,
    });
    setSaved(false);
  }, [activity]);

  const dirty = useMemo(() => {
    return (
      form.name !== activity.name ||
      form.pillar_id !== String(activity.pillar_id) ||
      form.min !== String(activity.min_min_week) ||
      form.target !== String(activity.target_min_week) ||
      form.max !== String(activity.max_min_week) ||
      form.priority !== String(activity.priority) ||
      form.energy !== activity.energy ||
      form.active !== activity.active
    );
  }, [form, activity]);

  const save = async () => {
    setError(null);
    setSaved(false);
    const name = form.name.trim();
    if (!name) {
      setError("El nombre no puede estar vacío.");
      return;
    }
    const min = parseNonNegInt(form.min);
    const target = parseNonNegInt(form.target);
    const max = parseNonNegInt(form.max);
    if (min === null || target === null || max === null) {
      setError("Las bandas deben ser enteros entre 0 y 10,080.");
      return;
    }
    const bandError = validateBands(min, target, max);
    if (bandError) {
      setError(bandError);
      return;
    }
    const payload: ActivityPayload = {
      name,
      pillar_id: Number(form.pillar_id),
      min_min_week: min,
      target_min_week: target,
      max_min_week: max,
      priority: Number(form.priority),
      kind: activity.kind,
      energy: form.energy,
      chunk_min: activity.chunk_min,
      chunk_max: activity.chunk_max,
      active: form.active,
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
    if (!confirmingDelete) {
      setConfirmingDelete(true);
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

  return (
    <div className={`activity-row${activity.active ? "" : " inactive-row"}`}>
      <div className="cell cell--name">
        <span className="activity-row__mobile-label">Actividad</span>
        <input
          aria-label={`Nombre de ${activity.name}`}
          value={form.name}
          maxLength={120}
          onChange={(e) => {
            setSaved(false);
            setForm({ ...form, name: e.target.value });
          }}
        />
      </div>
      <div className="cell cell--pillar">
        <span className="activity-row__mobile-label">Pilar</span>
        <select
          aria-label={`Pilar de ${activity.name}`}
          value={form.pillar_id}
          onChange={(e) => {
            setSaved(false);
            setForm({ ...form, pillar_id: e.target.value });
          }}
        >
          {pillars.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="cell">
        <span className="activity-row__mobile-label">Mín</span>
        <input
          aria-label={`Mínimo semanal de ${activity.name}`}
          type="number"
          min={0}
          max={10080}
          step={5}
          value={form.min}
          onChange={(e) => {
            setSaved(false);
            setForm({ ...form, min: e.target.value });
          }}
        />
      </div>
      <div className="cell">
        <span className="activity-row__mobile-label">Meta</span>
        <input
          aria-label={`Meta semanal de ${activity.name}`}
          type="number"
          min={0}
          max={10080}
          step={5}
          value={form.target}
          onChange={(e) => {
            setSaved(false);
            setForm({ ...form, target: e.target.value });
          }}
        />
      </div>
      <div className="cell">
        <span className="activity-row__mobile-label">Máx</span>
        <input
          aria-label={`Máximo semanal de ${activity.name}`}
          type="number"
          min={0}
          max={10080}
          step={5}
          value={form.max}
          onChange={(e) => {
            setSaved(false);
            setForm({ ...form, max: e.target.value });
          }}
        />
      </div>
      <div className="cell">
        <span className="activity-row__mobile-label">Prior.</span>
        <select
          aria-label={`Prioridad de ${activity.name}`}
          value={form.priority}
          onChange={(e) => {
            setSaved(false);
            setForm({ ...form, priority: e.target.value });
          }}
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <div className="cell">
        <span className="activity-row__mobile-label">Energía</span>
        <select
          aria-label={`Energía de ${activity.name}`}
          value={form.energy}
          onChange={(e) => {
            setSaved(false);
            setForm({ ...form, energy: e.target.value as EnergyLevel });
          }}
        >
          {ENERGIES.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      <div className="activity-row__actions">
        <label className="check-inline" title="Actividad activa">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => {
              setSaved(false);
              setForm({ ...form, active: e.target.checked });
            }}
          />
          <span>Activa</span>
        </label>
        <button
          type="button"
          className="btn btn--sm"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          {busy ? "…" : saved ? "Guardado" : "Guardar"}
        </button>
        <button
          type="button"
          className={`btn btn--sm ${confirmingDelete ? "btn--danger" : "btn--ghost"}`}
          disabled={busy}
          onClick={() => void remove()}
          onBlur={() => setConfirmingDelete(false)}
        >
          {confirmingDelete ? "¿Eliminar?" : "Eliminar"}
        </button>
      </div>
      <div className="activity-meta" style={{ gridColumn: "1 / -1" }}>
        {KINDS.find((k) => k.value === activity.kind)?.label ?? activity.kind} · bloques{" "}
        {activity.chunk_min}–{activity.chunk_max} min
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
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(
    null,
  );
  const [savingOverhead, setSavingOverhead] = useState(false);
  const [seeding, setSeeding] = useState<"primo" | "template" | null>(null);
  const [addForm, setAddForm] = useState<AddState>(EMPTY_ADD);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [newPillarName, setNewPillarName] = useState("");
  const [newPillarColor, setNewPillarColor] = useState(PILLAR_COLORS[0]);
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
      setOverhead(o);
      setBufferPct(o.buffer_pct);
      setFixedOverhead(o.fixed_overhead_min_week);
      setAddForm((prev) => ({
        ...prev,
        pillar_id: prev.pillar_id || (p[0] ? String(p[0].id) : ""),
      }));
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const totalTarget = useMemo(
    () => activities.filter((a) => a.active).reduce((sum, a) => sum + a.target_min_week, 0),
    [activities],
  );
  const capacity = useMemo(() => {
    const h = Math.min(10080, Math.max(0, Number.isFinite(fixedOverhead) ? fixedOverhead : 0));
    const b = Math.min(50, Math.max(0, Number.isFinite(bufferPct) ? bufferPct : 0));
    return Math.max(0, Math.floor((10080 - h) * (1 - b / 100)));
  }, [bufferPct, fixedOverhead]);

  const overheadDirty =
    overhead !== null &&
    (bufferPct !== overhead.buffer_pct || fixedOverhead !== overhead.fixed_overhead_min_week);

  const saveOverhead = async () => {
    setNotice(null);
    if (!Number.isInteger(bufferPct) || bufferPct < 0 || bufferPct > 50) {
      setNotice({ kind: "error", text: "El colchón debe ser un entero entre 0 y 50%." });
      return;
    }
    if (!Number.isInteger(fixedOverhead) || fixedOverhead < 0) {
      setNotice({ kind: "error", text: "El overhead fijo debe ser un entero ≥ 0." });
      return;
    }
    setSavingOverhead(true);
    try {
      const updated = await apiRequest<Overhead>("/api/overhead", {
        method: "PUT",
        body: { buffer_pct: bufferPct, fixed_overhead_min_week: fixedOverhead },
      });
      setOverhead(updated);
      setBufferPct(updated.buffer_pct);
      setFixedOverhead(updated.fixed_overhead_min_week);
      setNotice({ kind: "ok", text: "Colchón de vida actualizado." });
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
      !window.confirm(
        "Esto reemplaza tus pilares y actividades actuales. ¿Deseas continuar?",
      )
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
            ? "Perfil Primo cargado: 11 actividades, 10,025 min de metas por semana."
            : "Plantilla Valentino cargada: 5 pilares y 5 actividades.",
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
    const name = newPillarName.trim();
    if (!name) {
      setPillarError("Escribe un nombre para el pilar.");
      return;
    }
    setCreatingPillar(true);
    try {
      const created = await apiRequest<Pillar>("/api/pillars", {
        method: "POST",
        body: { name, color: newPillarColor, position: pillars.length },
      });
      setPillars((prev) => [...prev, created]);
      setNewPillarName("");
      setAddForm((prev) => ({
        ...prev,
        pillar_id: prev.pillar_id || String(created.id),
      }));
      setNotice({ kind: "ok", text: `Pilar «${created.name}» creado.` });
    } catch (err) {
      setPillarError(errorMessage(err));
    } finally {
      setCreatingPillar(false);
    }
  };

  const addActivity = async (event: FormEvent) => {
    event.preventDefault();
    setAddError(null);
    const name = addForm.name.trim();
    if (!name) {
      setAddError("El nombre no puede estar vacío.");
      return;
    }
    if (!addForm.pillar_id) {
      setAddError("Crea o elige un pilar primero.");
      return;
    }
    const min = parseNonNegInt(addForm.min);
    const target = parseNonNegInt(addForm.target);
    const max = parseNonNegInt(addForm.max);
    if (min === null || target === null || max === null) {
      setAddError("Las bandas deben ser enteros entre 0 y 10,080.");
      return;
    }
    const bandError = validateBands(min, target, max);
    if (bandError) {
      setAddError(bandError);
      return;
    }
    const chunkMin = parseNonNegInt(addForm.chunk_min);
    const chunkMax = parseNonNegInt(addForm.chunk_max);
    if (chunkMin === null || chunkMax === null || chunkMin < 1 || chunkMin > chunkMax) {
      setAddError("Los bloques deben cumplir 1 ≤ mín ≤ máx.");
      return;
    }
    const payload: ActivityPayload = {
      name,
      pillar_id: Number(addForm.pillar_id),
      min_min_week: min,
      target_min_week: target,
      max_min_week: max,
      priority: Number(addForm.priority),
      kind: addForm.kind,
      energy: addForm.energy,
      chunk_min: chunkMin,
      chunk_max: chunkMax,
      active: addForm.active,
    };
    setAdding(true);
    try {
      const created = await apiRequest<Activity>("/api/activities", {
        method: "POST",
        body: payload,
      });
      setActivities((prev) => [...prev, created]);
      setAddForm({
        ...EMPTY_ADD,
        pillar_id: addForm.pillar_id,
      });
      setNotice({ kind: "ok", text: `Actividad «${created.name}» creada.` });
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  if (loading) {
    return (
      <main className="page-shell" aria-busy="true">
        <div className="skeleton" style={{ height: 44, width: "40%", marginBottom: 16 }} />
        <div className="skeleton" style={{ height: 120, marginBottom: 24 }} />
        <div className="skeleton" style={{ height: 320 }} />
        <p className="muted" style={{ marginTop: 16 }}>
          Cargando objetivos y capacidad…
        </p>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="page-shell">
        <div className="notice notice--error" role="alert">
          No se pudieron cargar tus datos: {loadError}
        </div>
        <button
          type="button"
          className="btn"
          style={{ marginTop: 16 }}
          onClick={() => {
            setLoading(true);
            void loadAll();
          }}
        >
          Reintentar
        </button>
      </main>
    );
  }

  const sortedActivities = [...activities].sort((a, b) => a.position - b.position || a.id - b.id);

  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <div className="page-head__eyebrow">01 — Objetivos &amp; capacidad</div>
          <h1>Lo que cabe en tus semanas</h1>
          <p className="lede">
            Edita tus bandas semanales, el colchón de vida y el overhead fijo. El medidor se
            actualiza en tiempo real: si la suma de metas supera la capacidad útil, se marca en
            rojo.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={seeding !== null}
            onClick={() => void loadSeed("template")}
          >
            {seeding === "template" ? "Cargando…" : "Plantilla Valentino"}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={seeding !== null}
            onClick={() => void loadSeed("primo")}
          >
            {seeding === "primo" ? "Cargando…" : "Cargar ejemplo Primo"}
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`notice ${notice.kind === "error" ? "notice--error" : notice.kind === "ok" ? "notice--ok" : ""}`}
          role={notice.kind === "error" ? "alert" : "status"}
          style={{ marginTop: "var(--space-6)" }}
        >
          {notice.text}
        </div>
      )}

      <section className="section" aria-labelledby="capacidad-title">
        <div className="section__head">
          <h2 id="capacidad-title">Saturación semanal</h2>
          <span className="index">01 / 04</span>
        </div>
        <div className="capacity-grid">
          <SaturationMeter total={totalTarget} capacity={capacity} />
          <div className="capacity-controls">
            <div className="field">
              <label htmlFor="buffer-pct">Colchón de vida (%)</label>
              <input
                id="buffer-pct"
                type="number"
                min={0}
                max={50}
                step={1}
                value={bufferPct}
                onChange={(e) => setBufferPct(Number(e.target.value))}
              />
              <span className="hint">
                Reserva para higiene, traslados, cocina e imprevistos. Aplica sobre 10,080 −
                overhead fijo.
              </span>
            </div>
            <div className="field">
              <label htmlFor="fixed-overhead">Overhead fijo (min/sem)</label>
              <input
                id="fixed-overhead"
                type="number"
                min={0}
                max={10080}
                step={5}
                value={fixedOverhead}
                onChange={(e) => setFixedOverhead(Number(e.target.value))}
              />
              <span className="hint">Minutos semanales que no son ni trabajo ni descanso útil.</span>
            </div>
            <div className="actions">
              <button
                type="button"
                className="btn"
                disabled={savingOverhead || !overheadDirty}
                onClick={() => void saveOverhead()}
              >
                {savingOverhead ? "Guardando…" : "Guardar colchón"}
              </button>
              {overheadDirty && (
                <span className="muted" style={{ fontSize: "var(--text-sm)" }}>
                  Cambios sin guardar · capacidad útil {formatNumber(capacity)} min/sem
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="actividades-title">
        <div className="section__head">
          <div>
            <h2 id="actividades-title">Actividades por pilar</h2>
            <p className="muted" style={{ fontSize: "var(--text-sm)", marginTop: 4 }}>
              {sortedActivities.length} actividades · {pillars.length} pilares. Los cambios se
              guardan por fila.
            </p>
          </div>
          <span className="index">02 / 04</span>
        </div>

        {pillars.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
            {pillars.map((p) => (
              <span key={p.id} className="badge badge--neutral">
                <span className="pill" style={{ background: p.color }} />
                {p.name}
              </span>
            ))}
          </div>
        )}

        {sortedActivities.length === 0 ? (
          <div className="empty">
            <h3>Aún no tienes actividades</h3>
            <p className="muted">
              Carga el ejemplo Primo para ver la saturación en rojo, o empieza con la plantilla
              Valentino y personaliza tus pilares.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn--primary"
                disabled={seeding !== null}
                onClick={() => void loadSeed("primo")}
              >
                Cargar ejemplo Primo
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={seeding !== null}
                onClick={() => void loadSeed("template")}
              >
                Plantilla Valentino
              </button>
            </div>
          </div>
        ) : (
          <div className="activities">
            <div className="activity-row activity-row--head" aria-hidden="true">
              <div>Actividad</div>
              <div>Pilar</div>
              <div>Mín</div>
              <div>Meta</div>
              <div>Máx</div>
              <div>Prior.</div>
              <div>Energía</div>
              <div />
            </div>
            {sortedActivities.map((activity) => (
              <ActivityRow
                key={activity.id}
                activity={activity}
                pillars={pillars}
                onUpdated={(updated) => {
                  setActivities((prev) =>
                    prev.map((item) => (item.id === updated.id ? updated : item)),
                  );
                  setNotice(null);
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

      <section className="section" aria-labelledby="nueva-title">
        <div className="section__head">
          <h2 id="nueva-title">Añadir actividad</h2>
          <span className="index">03 / 04</span>
        </div>
        <form onSubmit={addActivity} noValidate>
          <div className="add-activity__grid">
            <div className="field add-field--wide">
              <label htmlFor="add-name">Nombre</label>
              <input
                id="add-name"
                value={addForm.name}
                maxLength={120}
                onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
              />
            </div>
            <div className="field add-field--wide">
              <label htmlFor="add-pillar">Pilar</label>
              <select
                id="add-pillar"
                value={addForm.pillar_id}
                onChange={(e) => setAddForm({ ...addForm, pillar_id: e.target.value })}
                disabled={pillars.length === 0}
              >
                {pillars.length === 0 && <option value="">Sin pilares</option>}
                {pillars.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="add-min">Mín sem.</label>
              <input
                id="add-min"
                type="number"
                min={0}
                max={10080}
                step={5}
                value={addForm.min}
                onChange={(e) => setAddForm({ ...addForm, min: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="add-target">Meta sem.</label>
              <input
                id="add-target"
                type="number"
                min={0}
                max={10080}
                step={5}
                value={addForm.target}
                onChange={(e) => setAddForm({ ...addForm, target: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="add-max">Máx sem.</label>
              <input
                id="add-max"
                type="number"
                min={0}
                max={10080}
                step={5}
                value={addForm.max}
                onChange={(e) => setAddForm({ ...addForm, max: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="add-priority">Prioridad</label>
              <select
                id="add-priority"
                value={addForm.priority}
                onChange={(e) => setAddForm({ ...addForm, priority: e.target.value })}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div className="field add-field--span2">
              <label htmlFor="add-kind">Tipo</label>
              <select
                id="add-kind"
                value={addForm.kind}
                onChange={(e) =>
                  setAddForm({ ...addForm, kind: e.target.value as ActivityKind })
                }
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field add-field--span2">
              <label htmlFor="add-energy">Energía</label>
              <select
                id="add-energy"
                value={addForm.energy}
                onChange={(e) =>
                  setAddForm({ ...addForm, energy: e.target.value as EnergyLevel })
                }
              >
                {ENERGIES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="add-chunk-min">Bloque mín</label>
              <input
                id="add-chunk-min"
                type="number"
                min={1}
                max={10080}
                value={addForm.chunk_min}
                onChange={(e) => setAddForm({ ...addForm, chunk_min: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="add-chunk-max">Bloque máx</label>
              <input
                id="add-chunk-max"
                type="number"
                min={1}
                max={10080}
                value={addForm.chunk_max}
                onChange={(e) => setAddForm({ ...addForm, chunk_max: e.target.value })}
              />
            </div>
            <div className="field" style={{ justifyContent: "flex-end" }}>
              <label htmlFor="add-active">Estado</label>
              <label className="check-inline" style={{ minHeight: 44 }}>
                <input
                  id="add-active"
                  type="checkbox"
                  checked={addForm.active}
                  onChange={(e) => setAddForm({ ...addForm, active: e.target.checked })}
                />
                <span>Activa</span>
              </label>
            </div>
            <div className="field" style={{ justifyContent: "flex-end" }}>
              <span className="label" aria-hidden="true">
                &nbsp;
              </span>
              <button type="submit" className="btn" disabled={adding}>
                {adding ? "Creando…" : "Añadir actividad"}
              </button>
            </div>
          </div>
          {addError && (
            <div className="field-error" role="alert" style={{ marginTop: 8 }}>
              {addError}
            </div>
          )}
        </form>

        <div className="pillar-creator">
          <form
            onSubmit={addPillar}
            noValidate
            style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap", alignItems: "flex-end" }}
          >
            <div className="field">
              <label htmlFor="new-pillar-name">Nuevo pilar</label>
              <input
                id="new-pillar-name"
                value={newPillarName}
                maxLength={60}
                onChange={(e) => setNewPillarName(e.target.value)}
                placeholder="Investigación"
              />
            </div>
            <div className="field" style={{ width: 96 }}>
              <label htmlFor="new-pillar-color">Color</label>
              <select
                id="new-pillar-color"
                value={newPillarColor}
                onChange={(e) => setNewPillarColor(e.target.value)}
              >
                {PILLAR_COLORS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="btn btn--ghost" disabled={creatingPillar}>
              {creatingPillar ? "Creando…" : "Agregar pilar"}
            </button>
          </form>
          {pillarError && (
            <div className="field-error" role="alert">
              {pillarError}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
