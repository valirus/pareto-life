import { formatNumber } from "../lib/format";

interface Props {
  total: number;
  capacity: number;
  rawWeekMinutes?: number;
}

export default function SaturationMeter({ total, capacity, rawWeekMinutes = 10080 }: Props) {
  const excess = Math.max(0, total - capacity);
  const free = Math.max(0, capacity - total);
  const over = total > capacity;
  const tight = !over && capacity > 0 && total / capacity > 0.9;
  const scaleMax = Math.max(total, capacity, 1);
  const fillPct = Math.min(100, (total / scaleMax) * 100);
  const thresholdPct = Math.min(100, (capacity / scaleMax) * 100);
  const rawFree = Math.max(0, rawWeekMinutes - total);

  return (
    <div
      className={`meter ${over ? "meter--danger" : tight ? "meter--warn" : "meter--ok"}`}
      role="status"
      aria-live="polite"
    >
      <div className="meter__numbers">
        <div className="meter__figure">
          <strong>{formatNumber(total)}</strong>
          <span className="sep">/</span>
          <span>{formatNumber(capacity)}</span>
          <span className="sep">min</span>
        </div>
        <div className="meter__verdict">
          {over
            ? `excedes ${formatNumber(excess)} min`
            : `${formatNumber(free)} min libres`}
        </div>
      </div>
      <div
        className="meter__track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={capacity}
        aria-valuenow={Math.round(total)}
        aria-label="Saturación semanal: suma de metas sobre capacidad útil"
      >
        <div className="meter__fill" style={{ width: `${fillPct}%` }} />
        <div
          className="meter__threshold"
          style={{ left: `${thresholdPct}%` }}
          title={`Capacidad útil: ${formatNumber(capacity)} min`}
        />
      </div>
      <div className="meter__scale mono">
        <span>0</span>
        <span>capacidad útil {formatNumber(capacity)} min</span>
        <span>{formatNumber(scaleMax)}</span>
      </div>
      <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
        Suma de metas semanales: <span className="num">{formatNumber(total)}</span> min · Semana
        bruta: <span className="num">{formatNumber(rawWeekMinutes)}</span> min (quedan{" "}
        <span className="num">{formatNumber(rawFree)}</span> min sin colchón)
      </p>
    </div>
  );
}
