import { useState } from "react";

import { apiRequest, errorMessage } from "../api/client";
import type { Sprint, SprintBlock } from "../api/types";

interface Props {
  sprintId: number;
  index: number;
  block: SprintBlock;
  dayLabels: string[];
  onSaved: (sprint: Sprint) => void;
}

const pad = (n: number) => String(n).padStart(2, "0");

export default function BlockEditor({ sprintId, index, block, dayLabels, onSaved }: Props) {
  const startOfDay = block.start_min % 1440;
  const length = block.end_min - block.start_min;
  const [day, setDay] = useState(block.day);
  const [time, setTime] = useState(`${pad(Math.floor(startOfDay / 60))}:${pad(startOfDay % 60)}`);
  const [duration, setDuration] = useState(length);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = Array.from(new Set([15, 30, 45, 60, 90, 120, 180, 240, 480, length]))
    .filter((m) => m >= 15 && m <= 720)
    .sort((a, b) => a - b);

  const send = async (method: "PUT" | "DELETE") => {
    const [h, m] = time.split(":").map(Number);
    setBusy(true);
    setError(null);
    try {
      const body = method === "PUT" ? { day, start_min: h * 60 + m, duration_min: duration } : undefined;
      onSaved(await apiRequest<Sprint>(`/api/sprints/${sprintId}/blocks/${index}`, { method, body }));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end", width: "100%" }}>
      <label>Día
        <select value={day} onChange={(e) => setDay(Number(e.target.value))}>
          {dayLabels.map((label, i) => <option key={label} value={i}>{label}</option>)}
        </select>
      </label>
      <label>Empieza
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </label>
      <label>Dura
        <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
          {options.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${+(m / 60).toFixed(2)} h`}</option>)}
        </select>
      </label>
      <button type="button" className="btn btn--primary btn--sm" disabled={busy || !time} onClick={() => void send("PUT")}>
        Guardar cambio
      </button>
      <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void send("DELETE")}>
        Quitar
      </button>
      <span className="muted">Si choca con otra actividad, esa se mueve después.</span>
      {error && <div className="notice notice--error" role="alert">{error}</div>}
    </div>
  );
}
