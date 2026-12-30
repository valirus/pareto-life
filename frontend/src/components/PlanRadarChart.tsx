import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";

export interface RadarDatum {
  area: string;
  selectedPct: number;
  refPct: number;
  selectedMin: number;
  refMin: number;
  targetMin: number;
}

interface Props {
  data: RadarDatum[];
  selectedLabel: string;
  refLabel: string;
  highlightText: string;
}

function fmtHours(min: number): string {
  const h = Math.round((min / 60) * 10) / 10;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

function fmtSignedHours(deltaMin: number): string {
  const rounded = Math.round(deltaMin);
  if (Math.abs(rounded) < 5) return "igual";
  const sign = rounded > 0 ? "+" : "−";
  return `${sign}${fmtHours(Math.abs(rounded))}`;
}

function RadarTooltip({
  active,
  payload,
  selectedLabel,
  refLabel,
}: {
  active?: boolean;
  payload?: Array<{ payload?: RadarDatum }>;
  selectedLabel: string;
  refLabel: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  const deltaMin = row.selectedMin - row.refMin;

  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">{row.area}</div>
      <div className="chart-tooltip__row">
        <span>{selectedLabel}</span>
        <strong className="num">
          {fmtHours(row.selectedMin)} ({row.selectedPct}%)
        </strong>
      </div>
      <div className="chart-tooltip__row">
        <span>{refLabel}</span>
        <span className="num">
          {fmtHours(row.refMin)} ({row.refPct}%)
        </span>
      </div>
      <div className="chart-tooltip__row">
        <span>Cambio</span>
        <strong className="num">{fmtSignedHours(deltaMin)}</strong>
      </div>
    </div>
  );
}

export default function PlanRadarChart({
  data,
  selectedLabel,
  refLabel,
  highlightText,
}: Props) {
  const maxVal = Math.max(
    100,
    ...data.flatMap((d) => [d.selectedPct, d.refPct]),
  );
  const domainMax = Math.min(200, Math.ceil(maxVal / 20) * 20);

  return (
    <section className="radar-panel" aria-label="Gráfico radial de distribución del plan">
      <div className="radar-panel__head">
        <div>
          <h2 className="radar-panel__title">Qué desarrolla más este plan</h2>
          <p className="radar-panel__sub">{highlightText}</p>
        </div>
        <div className="radar-legend" aria-hidden="true">
          <span className="radar-legend__item">
            <span className="radar-legend__swatch radar-legend__swatch--sel" />
            {selectedLabel}
          </span>
          <span className="radar-legend__item">
            <span className="radar-legend__swatch radar-legend__swatch--ref" />
            {refLabel}
          </span>
        </div>
      </div>

      <div className="radar-panel__chart">
        <ResponsiveContainer width="100%" height={290}>
          <RadarChart cx="50%" cy="50%" outerRadius="74%" data={data}>
            <PolarGrid stroke="var(--color-rule-strong)" strokeDasharray="3 3" />
            <PolarAngleAxis
              dataKey="area"
              tick={{ fill: "var(--color-ink)", fontSize: 12, fontWeight: 500 }}
            />
            <PolarRadiusAxis
              angle={90}
              domain={[0, domainMax]}
              tickCount={4}
              tickFormatter={(v: number) => `${v}%`}
              tick={{ fill: "var(--color-ink-3)", fontSize: 10, fontFamily: "IBM Plex Mono" }}
              axisLine={false}
            />
            <Radar
              name={refLabel}
              dataKey="refPct"
              stroke="var(--color-ink-3)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              fill="var(--color-ink-3)"
              fillOpacity={0.08}
              isAnimationActive={false}
            />
            <Radar
              name={selectedLabel}
              dataKey="selectedPct"
              stroke="var(--color-accent)"
              strokeWidth={2.2}
              fill="var(--color-accent)"
              fillOpacity={0.22}
              isAnimationActive={false}
            />
            <Tooltip
              content={
                <RadarTooltip selectedLabel={selectedLabel} refLabel={refLabel} />
              }
            />
          </RadarChart>
        </ResponsiveContainer>
      </div>
      <p className="radar-panel__foot">
        Cada eje muestra qué porcentaje de tu meta semanal cubre este plan en esa área.
      </p>
    </section>
  );
}
