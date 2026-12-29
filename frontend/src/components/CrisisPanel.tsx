import { useEffect, useState, type FormEvent } from "react";

import { apiRequest, errorMessage } from "../api/client";
import type { CrisisInput, ReoptimizeOut, Sprint } from "../api/types";
import { formatHours, formatHoursPerWeek } from "../lib/format";
import DiffTable from "./DiffTable";

interface Props {
  sprint: Sprint;
  onCreated?: (planB: Sprint) => void;
  onOpenSprint?: (sprintId: number) => void;
}

const QUICK_HOURS = ["2", "4", "6", "8"];

function parseHoursToMinutes(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned || !/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const hrs = Number(cleaned);
  if (!Number.isFinite(hrs) || hrs < 0 || hrs > 168) return null;
  return Math.round(hrs * 60);
}

export default function CrisisPanel({ sprint, onCreated, onOpenSprint }: Props) {
  const [lostHours, setLostHours] = useState("4");
  const [eventTitle, setEventTitle] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReoptimizeOut | null>(null);

  useEffect(() => {
    setResult(null);
    setError(null);
  }, [sprint.id]);

  const parsedPreviewMin = lostHours.trim() !== "" ? parseHoursToMinutes(lostHours) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const payload: CrisisInput = {};
    if (lostHours.trim() !== "") {
      const mins = parseHoursToMinutes(lostHours);
      if (mins === null) {
        setError("Ingresa un número válido de horas (entre 0 y 168).");
        return;
      }
      payload.lost_minutes = mins;
    }

    const hasAnyEvent = Boolean(eventTitle.trim() || eventStart || eventEnd);
    if (hasAnyEvent) {
      if (!eventTitle.trim() || !eventStart || !eventEnd) {
        setError("Completa el nombre, inicio y fin del imprevisto, o deja los tres campos vacíos.");
        return;
      }
      if (new Date(eventEnd).getTime() <= new Date(eventStart).getTime()) {
        setError("La hora de fin debe ser posterior a la hora de inicio.");
        return;
      }
      payload.urgent_event = {
        title: eventTitle.trim(),
        start: eventStart,
        end: eventEnd,
      };
    }

    if (payload.lost_minutes === undefined && !payload.urgent_event) {
      setError("Indica cuántas horas pierdes o agrega un compromiso urgente.");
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

  const humanWarnings = (result?.warnings ?? [])
    .map((w) => (typeof w.message === "string" ? w.message.trim() : ""))
    .filter((msg) => msg.length > 0);

  return (
    <div>
      <form className="crisis-form" onSubmit={(e) => void submit(e)}>
        <div className="field span-2">
          <label htmlFor="crisis-lost">¿Cuántas horas pierdes esta semana?</label>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <input
              id="crisis-lost"
              type="text"
              inputMode="decimal"
              style={{ maxWidth: 140 }}
              placeholder="Ej. 4 o 1.5"
              value={lostHours}
              onChange={(e) => setLostHours(e.target.value)}
            />
            {QUICK_HOURS.map((h) => (
              <button
                key={h}
                type="button"
                className={`chip${lostHours.trim() === h ? " active" : ""}`}
                onClick={() => setLostHours(h)}
              >
                {h}h
              </button>
            ))}
          </div>
          <span className="hint">
            {parsedPreviewMin !== null
              ? `Se descontarán ${formatHours(parsedPreviewMin)} de tu semana actual.`
              : "Puedes usar decimales, por ejemplo 1.5 para 1h 30m."}
          </span>
        </div>

        <div className="field span-2">
          <label htmlFor="crisis-title">Compromiso urgente en el calendario (opcional)</label>
          <input
            id="crisis-title"
            type="text"
            maxLength={200}
            placeholder="Ej. Cita médica, trámite, viaje corto…"
            value={eventTitle}
            onChange={(e) => setEventTitle(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="crisis-start">Desde</label>
          <input
            id="crisis-start"
            type="datetime-local"
            value={eventStart}
            onChange={(e) => setEventStart(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="crisis-end">Hasta</label>
          <input
            id="crisis-end"
            type="datetime-local"
            value={eventEnd}
            onChange={(e) => setEventEnd(e.target.value)}
          />
        </div>

        <div className="span-2" style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? "Calculando Plan B…" : "Calcular Plan B"}
          </button>
        </div>
      </form>

      {error && (
        <div className="notice notice--error" role="alert" style={{ marginTop: "var(--space-4)" }}>
          {error}
        </div>
      )}

      {result && (
        <div className="crisis-result" role="region" aria-label="Resumen del Plan B">
          <div className="crisis-result__head">
            <div>
              <span className="label">Alternativa lista</span>
              <h3 style={{ marginTop: 2 }}>Nuevo Plan B generado</h3>
            </div>
            {onOpenSprint && (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => onOpenSprint(result.plan_b.id)}
              >
                Abrir este Plan B →
              </button>
            )}
          </div>

          <dl className="stat-strip">
            <div>
              <dt>Nueva capacidad</dt>
              <dd className="num">{formatHoursPerWeek(result.new_capacity_min)}</dd>
            </div>
            <div>
              <dt>Tiempo ajustado</dt>
              <dd className="num delta-neg">−{formatHours(result.delta_weekly_min)}</dd>
            </div>
            <div>
              <dt>Actividades con cambio</dt>
              <dd className="num">{result.diff.filter((r) => r.delta_min !== 0).length}</dd>
            </div>
          </dl>

          {result.warnings.length > 0 && (
            <div className="notice notice--warn" role="status">
              <div>
                <strong>Nota:</strong>{" "}
                {humanWarnings.length > 0
                  ? humanWarnings.join(" · ")
                  : "Algunos bloques se reacomodaron para hacer espacio a este imprevisto."}
              </div>
            </div>
          )}

          <DiffTable
            rows={result.diff}
            planALabel="Plan actual"
            planBLabel="Plan B"
            caption="Qué cambia en tus horas semanales"
          />
        </div>
      )}
    </div>
  );
}
