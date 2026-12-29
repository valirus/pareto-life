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
import { formatHoursPerWeek, formatNumber } from "../lib/format";

export const AXIS_LABELS = [
  "Propósito y estudio",
  "Salud y descanso",
  "Hobbies, ocio y social",
] as const;

interface PointDatum {
  x: number;
  y: number;
  index: number;
  score: number[];
  hoursMin?: number[];
}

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
  axisMinutes?: number[][];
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

  const xMin = point.hoursMin?.[xAxis];
  const yMin = point.hoursMin?.[yAxis];

  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">Opción {point.index + 1}</div>
      <div className="chart-tooltip__row">
        <span>{AXIS_LABELS[xAxis]}</span>
        <strong className="num">
          {xMin !== undefined
            ? formatHoursPerWeek(xMin)
            : formatNumber(point.score[xAxis] ?? 0, 0)}
        </strong>
      </div>
      <div className="chart-tooltip__row">
        <span>{AXIS_LABELS[yAxis]}</span>
        <strong className="num">
          {yMin !== undefined
            ? formatHoursPerWeek(yMin)
            : formatNumber(point.score[yAxis] ?? 0, 0)}
        </strong>
      </div>
    </div>
  );
}

export default function ParetoChart({
  solutions,
  selected,
  onSelect,
  xAxis,
  yAxis,
  axisMinutes,
}: Props) {
  const data: PointDatum[] = solutions.map((sol, index) => ({
    x: sol.axis_scores[xAxis] ?? 0,
    y: sol.axis_scores[yAxis] ?? 0,
    index,
    score: sol.axis_scores,
    hoursMin: axisMinutes?.[index],
  }));

  return (
    <div className="pareto-chart" aria-label="Mapa de todas las opciones de plan">
      <ResponsiveContainer width="100%" height={340}>
        <ScatterChart margin={{ top: 18, right: 24, bottom: 40, left: 20 }}>
          <CartesianGrid stroke="var(--color-rule)" strokeDasharray="3 4" />
          <XAxis
            type="number"
            dataKey="x"
            name={AXIS_LABELS[xAxis]}
            domain={["dataMin - 100", "dataMax + 100"]}
            tickFormatter={(v: number) => formatNumber(Math.round(v))}
            tick={{ fill: "var(--color-ink-2)", fontSize: 12, fontFamily: "IBM Plex Mono" }}
            tickLine={{ stroke: "var(--color-rule-strong)" }}
            axisLine={{ stroke: "var(--color-rule-strong)" }}
            label={{
              value: AXIS_LABELS[xAxis],
              position: "insideBottom",
              offset: -22,
              fill: "var(--color-ink-2)",
              fontSize: 12,
            }}
          />
          <YAxis
            type="number"
            dataKey="y"
            name={AXIS_LABELS[yAxis]}
            domain={["dataMin - 100", "dataMax + 100"]}
            width={76}
            tickFormatter={(v: number) => formatNumber(Math.round(v))}
            tick={{ fill: "var(--color-ink-2)", fontSize: 12, fontFamily: "IBM Plex Mono" }}
            tickLine={{ stroke: "var(--color-rule-strong)" }}
            axisLine={{ stroke: "var(--color-rule-strong)" }}
            label={{
              value: AXIS_LABELS[yAxis],
              angle: -90,
              position: "insideLeft",
              offset: 4,
              fill: "var(--color-ink-2)",
              fontSize: 12,
            }}
          />
          <Tooltip
            cursor={{ strokeDasharray: "3 3", stroke: "var(--color-ink-3)" }}
            content={<ChartTooltip xAxis={xAxis} yAxis={yAxis} />}
          />
          <Scatter
            name="Opciones"
            data={data}
            isAnimationActive={false}
            shape={(props: ScatterShapeProps) => {
              const { cx, cy, payload } = props;
              if (cx === undefined || cy === undefined || !payload) return <g />;
              const isSelected = payload.index === selected;
              const r = isSelected ? 8 : 5;
              return (
                <g
                  role="button"
                  tabIndex={-1}
                  aria-label={`Seleccionar opción ${payload.index + 1}`}
                  onClick={() => onSelect(payload.index)}
                  style={{ cursor: "pointer" }}
                >
                  {isSelected && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={14}
                      fill="var(--color-accent-soft)"
                      stroke="var(--color-accent)"
                      strokeWidth={1.5}
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill={isSelected ? "var(--color-accent)" : "var(--color-ink)"}
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                </g>
              );
            }}
          />
        </ScatterChart>
      </ResponsiveContainer>
      <p className="muted chart-hint">
        Haz clic en cualquier punto para ver su reparto semanal en horas.
      </p>
    </div>
  );
}
