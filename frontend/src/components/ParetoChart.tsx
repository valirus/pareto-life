import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { ParetoSolution } from "../api/types";
import { formatNumber } from "../lib/format";

export const AXIS_LABELS = [
  "Propósito/Formación",
  "Salud/Recuperación",
  "Hobbies/Ocio/Social",
] as const;

interface PointDatum {
  x: number;
  y: number;
  index: number;
  score: number[];
}

// Recharts passes the rendered point geometry to the Scatter `shape` render
// prop; type it explicitly so `tsc --noEmit` stays at 0 errors.
interface ScatterShapeProps {
  cx?: number;
  cy?: number;
  payload?: PointDatum;
}

interface Props {
  solutions: ParetoSolution[];
  selected: number;
  onSelect: (index: number) => void;
  xAxis: number;
  yAxis: number;
}

function ChartTooltip({
  active,
  payload,
  xAxis,
  yAxis,
}: {
  active?: boolean;
  payload?: Array<{ payload?: PointDatum }>;
  xAxis: number;
  yAxis: number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">Punto {point.index + 1}</div>
      <div className="chart-tooltip__row">
        <span>{AXIS_LABELS[xAxis]}</span>
        <span className="num">{formatNumber(point.score[xAxis] ?? 0, 1)}</span>
      </div>
      <div className="chart-tooltip__row">
        <span>{AXIS_LABELS[yAxis]}</span>
        <span className="num">{formatNumber(point.score[yAxis] ?? 0, 1)}</span>
      </div>
    </div>
  );
}

export default function ParetoChart({ solutions, selected, onSelect, xAxis, yAxis }: Props) {
  const data: PointDatum[] = solutions.map((sol, index) => ({
    x: sol.axis_scores[xAxis] ?? 0,
    y: sol.axis_scores[yAxis] ?? 0,
    index,
    score: sol.axis_scores,
  }));

  return (
    <div className="pareto-chart" aria-label="Gráfico de dispersión de la frontera de Pareto">
      <ResponsiveContainer width="100%" height={340}>
        <ScatterChart margin={{ top: 16, right: 24, bottom: 36, left: 16 }}>
          <CartesianGrid stroke="var(--color-rule)" strokeDasharray="2 4" />
          <XAxis
            type="number"
            dataKey="x"
            name={AXIS_LABELS[xAxis]}
            tick={{ fill: "var(--color-ink-2)", fontSize: 12, fontFamily: "IBM Plex Mono" }}
            tickLine={{ stroke: "var(--color-rule)" }}
            axisLine={{ stroke: "var(--color-rule)" }}
            label={{
              value: AXIS_LABELS[xAxis],
              position: "insideBottom",
              offset: -18,
              fill: "var(--color-ink-2)",
              fontSize: 12,
            }}
          />
          <YAxis
            type="number"
            dataKey="y"
            name={AXIS_LABELS[yAxis]}
            width={72}
            tick={{ fill: "var(--color-ink-2)", fontSize: 12, fontFamily: "IBM Plex Mono" }}
            tickLine={{ stroke: "var(--color-rule)" }}
            axisLine={{ stroke: "var(--color-rule)" }}
            label={{
              value: AXIS_LABELS[yAxis],
              angle: -90,
              position: "insideLeft",
              offset: 8,
              fill: "var(--color-ink-2)",
              fontSize: 12,
            }}
          />
          <Tooltip
            cursor={{ strokeDasharray: "3 3", stroke: "var(--color-ink-2)" }}
            content={<ChartTooltip xAxis={xAxis} yAxis={yAxis} />}
          />
          <Scatter
            name="Frontera"
            data={data}
            isAnimationActive={false}
            shape={(props: ScatterShapeProps) => {
              const { cx, cy, payload } = props;
              if (cx === undefined || cy === undefined || !payload) return <g />;
              const isSelected = payload.index === selected;
              const r = isSelected ? 8 : 5;
              return (
                <g
                  className="pareto-point"
                  role="button"
                  tabIndex={-1}
                  aria-label={`Seleccionar punto ${payload.index + 1}`}
                  onClick={() => onSelect(payload.index)}
                  style={{ cursor: "pointer" }}
                >
                  {isSelected && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={13}
                      fill="none"
                      stroke="var(--color-accent)"
                      strokeWidth={1}
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill={isSelected ? "var(--color-accent)" : "var(--color-ink)"}
                    stroke="var(--color-surface)"
                    strokeWidth={1.5}
                  />
                </g>
              );
            }}
          />
        </ScatterChart>
      </ResponsiveContainer>
      <p className="muted chart-hint">
        Toca un punto para seleccionarlo o usa la lista accesible bajo el gráfico. Ejes:{" "}
        {AXIS_LABELS[xAxis]} (x) vs {AXIS_LABELS[yAxis]} (y).
      </p>
    </div>
  );
}
