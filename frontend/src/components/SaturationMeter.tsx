import { formatHours, formatHoursPerDay } from "../lib/format";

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
  const usagePct = capacity > 0 ? Math.round((total / capacity) * 100) : 0;

  return (
    <div
      className={`meter ${over ? "meter--danger" : tight ? "meter--warn" : "meter--ok"}`}
      role="status"
      aria-live="polite"
    >
      <div className="meter__top">
        <div className="meter__headline">
          <span className="meter__big">{formatHours(total)}</span>
          <span className="meter__of">
            usados de <strong>{formatHours(capacity)}</strong> disponibles esta semana
          </span>
        </div>
        <span className="meter__verdict">
          {over
            ? `Te pasas por ${formatHours(excess)}`
            : free === 0
              ? "Justo al límite"
              : `${formatHours(free)} libres`}
        </span>
      </div>

      <div
        className="meter__track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={capacity}
        aria-valuenow={Math.round(total)}
        aria-label="Tiempo semanal usado frente al disponible"
      >
        <div className="meter__fill" style={{ width: `${fillPct}%` }} />
        <div
          className="meter__threshold"
          style={{ left: `${thresholdPct}%` }}
          title={`Tiempo disponible: ${formatHours(capacity)} por semana`}
        />
      </div>

      <div className="meter__footer">
        <span>
          Promedio diario: <strong className="num">{formatHoursPerDay(total)}</strong> ({usagePct}%
          de tu capacidad)
        </span>
        <span>Semana total: {formatHours(rawWeekMinutes)}</span>
      </div>
    </div>
  );
}
