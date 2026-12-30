import { useState } from "react";

import { apiRequest, errorMessage } from "../api/client";
import type { Overhead } from "../api/types";

const RESERVE = [
  { pct: 5, label: "Poco" },
  { pct: 10, label: "Normal" },
  { pct: 20, label: "Mucho" },
];

export default function TimeSettings({ value, onSaved }: { value: Overhead; onSaved: (v: Overhead) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const perDay = Math.round(value.fixed_overhead_min_week / 7);

  const save = async (next: Partial<Overhead>) => {
    setBusy(true);
    setError(null);
    try {
      const body = {
        buffer_pct: next.buffer_pct ?? value.buffer_pct,
        fixed_overhead_min_week: next.fixed_overhead_min_week ?? value.fixed_overhead_min_week,
      };
      onSaved(await apiRequest<Overhead>("/api/overhead", { method: "PUT", body }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const row = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 12 } as const;
  return (
    <div>
      <div style={row}>
        <span>Al día, ¿cuánto tardas en alistarte y viajar?</span>
        <button type="button" className="btn btn--sm" aria-label="15 minutos menos" disabled={busy || perDay === 0}
          onClick={() => void save({ fixed_overhead_min_week: Math.max(0, perDay - 15) * 7 })}>−</button>
        <strong>{perDay} min</strong>
        <button type="button" className="btn btn--sm" aria-label="15 minutos más" disabled={busy || perDay >= 480}
          onClick={() => void save({ fixed_overhead_min_week: (perDay + 15) * 7 })}>+</button>
      </div>
      <div style={row}>
        <span>¿Cuánto tiempo libre guardas por si pasa algo?</span>
        {RESERVE.map((r) => (
          <button key={r.pct} type="button" disabled={busy} aria-pressed={value.buffer_pct === r.pct}
            className={`btn btn--sm${value.buffer_pct === r.pct ? " btn--primary" : ""}`}
            onClick={() => void save({ buffer_pct: r.pct })}>{r.label}</button>
        ))}
      </div>
      <p className="muted" style={{ marginTop: 8, fontSize: "var(--text-xs)" }}>
        Se usa la próxima vez que crees tu horario en Planificar.
      </p>
      {error && <div className="notice notice--error" role="alert">{error}</div>}
    </div>
  );
}
