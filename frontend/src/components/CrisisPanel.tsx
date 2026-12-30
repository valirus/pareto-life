import { useEffect, useMemo, useState, type FormEvent } from "react";

import { apiRequest, errorMessage } from "../api/client";
import type { CrisisInput, ReoptimizeOut, Sprint } from "../api/types";
import { formatHours, formatNumber } from "../lib/format";
import DiffTable from "./DiffTable";

interface Props {
  sprint: Sprint;
  onCreated?: (planB: Sprint) => void;
  onOpenSprint?: (sprintId: number) => void;
}

function addDaysIso(startDate: string, days: number): string {
  const d = new Date(`${startDate}T12:00:00`);
  if (Number.isNaN(d.getTime())) return startDate;
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function CrisisPanel({ sprint, onCreated, onOpenSprint }: Props) {
  const [lostMinutes, setLostMinutes] = useState("480");
  const [lostTouched, setLostTouched] = useState(false);
  const [eventTitle, setEventTitle] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReoptimizeOut | null>(null);

  const dateBounds = useMemo(() => {
    const endDate = addDaysIso(sprint.start_date, 13);
    return {
      min: `${sprint.start_date}T00:00`,
      max: `${endDate}T23:59`,
    };
  }, [sprint.start_date]);

  useEffect(() => {
    setResult(null);
    setError(null);
    setLostMinutes("480");
    setLostTouched(false);
    setEventTitle("");
    setEventStart("");
    setEventEnd("");
  }, [sprint.id]);

  const handleEventInput = (setter: (val: string) => void, value: string) => {
    setter(value);
    if (value.trim() && !lostTouched) {
      setLostMinutes("");
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const payload: CrisisInput = {};
    if (lostMinutes.trim() !== "") {
      if (!/^\d+$/.test(lostMinutes.trim())) {
        setError("Los minutos perdidos deben ser un entero no negativo.");
        return;
      }
      payload.lost_minutes = Number(lostMinutes.trim());
    }
    const hasAnyEvent = Boolean(eventTitle.trim() || eventStart || eventEnd);
    if (hasAnyEvent) {
      if (!eventTitle.trim() || !eventStart || !eventEnd) {
        setError("Completa título, inicio y fin del evento urgente, o deja los tres vacíos.");
        return;
      }
      if (eventEnd <= eventStart) {
        setError("La hora de fin del evento debe ser posterior al inicio.");
        return;
      }
      payload.urgent_event = {
        title: eventTitle.trim(),
        start: eventStart,
        end: eventEnd,
      };
    }
    if (payload.lost_minutes === undefined && !payload.urgent_event) {
      setError("Indica minutos perdidos o un evento urgente para simular la crisis.");
      return;
    }
    setBusy(true);
    try {
      const out = await apiRequest<ReoptimizeOut>(`/api/sprints/${sprint.id}/reoptimize`, {
        method: "POST",
        body: payload,
      });
      setResult(out);
      onCreated?.(out.plan_b);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="crisis-panel">
      <form className="form-row crisis-form" onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="crisis-lost">Minutos semanales perdidos</label>
          <input
            id="crisis-lost"
            type="number"
            min={0}
            step={15}
            placeholder="0"
            value={lostMinutes}
            onChange={(e) => {
              setLostTouched(true);
              setLostMinutes(e.target.value);
            }}
            aria-describedby="crisis-lost-hint"
          />
          <span className="hint" id="crisis-lost-hint">
            Déjalo vacío si solo bloqueas un evento urgente; se descuenta automáticamente.
          </span>
        </div>
        <div className="field">
          <label htmlFor="crisis-title">Evento urgente (opcional)</label>
          <input
            id="crisis-title"
            type="text"
            maxLength={200}
            placeholder="Trámite imprevisto, viaje…"
            value={eventTitle}
            onChange={(e) => handleEventInput(setEventTitle, e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="crisis-start">Inicio</label>
          <input
            id="crisis-start"
            type="datetime-local"
            min={dateBounds.min}
            max={dateBounds.max}
            value={eventStart}
            onChange={(e) => handleEventInput(setEventStart, e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="crisis-end">Fin</label>
          <input
            id="crisis-end"
            type="datetime-local"
            min={eventStart || dateBounds.min}
            max={dateBounds.max}
            value={eventEnd}
            onChange={(e) => handleEventInput(setEventEnd, e.target.value)}
          />
        </div>
        <div className="actions">
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? "Calculando Plan B…" : "Crear plan B"}
          </button>
        </div>
      </form>

      {error && (
        <div className="notice notice--error" role="alert" style={{ marginTop: "var(--space-4)" }}>
          {error}
        </div>
      )}

      {result && (
        <div className="crisis-result" role="region" aria-label="Resultado de la reoptimización">
          <div className="crisis-result__head">
            <div>
              <span className="label">Resultado</span>
              <h3>Plan B generado desde el sprint #{sprint.id}</h3>
            </div>
            {onOpenSprint && (
              <button
                type="button"
                className="btn"
                onClick={() => onOpenSprint(result.plan_b.id)}
              >
                Abrir Plan B #{result.plan_b.id}
              </button>
            )}
          </div>

          <dl className="stat-strip">
            <div>
              <dt>Tiempo disponible</dt>
              <dd className="num">{formatHours(result.new_capacity_min)}/sem</dd>
            </div>
            <div>
              <dt>Tiempo perdido</dt>
              <dd className="num">{formatHours(result.delta_weekly_min)}/sem</dd>
            </div>
            <div>
              <dt>Impacto en tus metas</dt>
              <dd className="num">{formatNumber(result.utility_loss_total, 1)}</dd>
            </div>
            <div>
              <dt>Plan B</dt>
              <dd className="num">#{result.plan_b.id}</dd>
            </div>
          </dl>

          {result.warnings.length > 0 && (
            <div className="notice notice--warn" role="status">
              <strong>Avisos:</strong>
              <ul className="warning-list">
                {result.warnings.map((w, idx) => (
                  <li key={idx}>
                    {typeof w.message === "string" ? w.message : JSON.stringify(w)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <DiffTable
            rows={result.diff}
            planALabel={`Plan A (#${sprint.id})`}
            planBLabel={`Plan B (#${result.plan_b.id})`}
            caption="Sacrificios exactos entre Plan A y Plan B"
          />
        </div>
      )}
    </div>
  );
}
