import { useEffect, useMemo, useRef, useState } from "react";
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";

import type { Activity, ParetoSolution } from "../api/types";

interface Props {
  solution: ParetoSolution | null | undefined;
  activities: Activity[];
}

interface RadarDatum {
  subject: string;
  fullLabel: string;
  minutes: number;
  hours: number;
  pct: number;
  color: string;
}

interface AngleTickProps {
  x?: number | string;
  y?: number | string;
  cx?: number | string;
  cy?: number | string;
  payload?: { value?: string | number };
  maxChars: number;
}

const PILLAR_TOKEN_MAP: Record<string, string> = {
  proposito: "--pillar-proposito",
  propósito: "--pillar-proposito",
  formacion: "--pillar-formacion",
  formación: "--pillar-formacion",
  salud: "--pillar-salud",
  hobbies: "--pillar-hobbies",
  descanso: "--pillar-descanso",
  social: "--pillar-social",
};

function pillarTokenColor(pillarName: string): string {
  const token = PILLAR_TOKEN_MAP[pillarName.trim().toLowerCase()];
  return token ? `var(${token})` : "var(--color-ink-2)";
}

function truncateLabel(label: string, maxChars: number): string {
  if (label.length <= maxChars) return label;
  return `${label.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function AngleTick({ x, y, cx, payload, maxChars }: AngleTickProps) {
  const tx = Number(x ?? 0);
  const ty = Number(y ?? 0);
  const tcx = Number(cx ?? 0);
  const raw = String(payload?.value ?? "");
  const text = truncateLabel(raw, maxChars);
  const anchor = Math.abs(tx - tcx) < 12 ? "middle" : tx > tcx ? "start" : "end";

  return (
    <text
      x={tx}
      y={ty}
      textAnchor={anchor}
      dominantBaseline="central"
      fill="var(--color-ink-2)"
      fontSize={12}
      fontFamily="IBM Plex Sans, system-ui, sans-serif"
    >
      {text}
    </text>
  );
}

function RadarTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: RadarDatum }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0]?.payload;
  if (!datum) return null;

  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">{datum.fullLabel}</div>
      <div className="chart-tooltip__row">
        <span>Horas / semana</span>
        <strong className="num">{datum.hours.toFixed(1)} h</strong>
      </div>
      <div className="chart-tooltip__row">
        <span>Del total</span>
        <strong className="num">{datum.pct.toFixed(1)}%</strong>
      </div>
    </div>
  );
}

export default function HoursRadarChart({ solution, activities }: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const update = (nextWidth: number) => {
      setWidth((prev) => (Math.abs(prev - nextWidth) > 1 ? nextWidth : prev));
    };

    update(el.clientWidth);
    if (typeof ResizeObserver === "undefined") {
      const onResize = () => update(el.clientWidth);
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) update(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const data = useMemo<RadarDatum[]>(() => {
    if (!solution) return [];

    const byPillar = new Map<
      string,
      { minutes: number; color: string }
    >();

    for (const activity of activities) {
      const minutes = solution.allocations[String(activity.id)] ?? 0;
      if (minutes <= 0) continue;
      const label = activity.pillar_name?.trim() || activity.name;
      const color = activity.pillar_color?.trim() || pillarTokenColor(label);
      const current = byPillar.get(label);
      if (current) {
        current.minutes += minutes;
      } else {
        byPillar.set(label, { minutes, color });
      }
    }

    const totalMinutes = [...byPillar.values()].reduce((sum, item) => sum + item.minutes, 0);
    if (totalMinutes <= 0) return [];

    return [...byPillar.entries()]
      .sort((a, b) => b[1].minutes - a[1].minutes || a[0].localeCompare(b[0]))
      .map(([label, item]) => {
        const hours = item.minutes / 60;
        return {
          subject: label,
          fullLabel: label,
          minutes: item.minutes,
          hours,
          pct: (item.minutes / totalMinutes) * 100,
          color: item.color,
        };
      });
  }, [solution, activities]);

  const compact = width > 0 && width < 460;
  const chartHeight = compact ? 280 : 320;
  const outerRadius = width > 0 ? Math.max(46, Math.min(112, width / 2 - 82)) : 96;
  const maxChars = width > 0 && width < 420 ? 9 : 16;

  return (
    <section className="radar-panel" aria-label="Distribución de horas por pilar">
      <div className="radar-panel__head">
        <div>
          <h2 className="radar-panel__title">Horas por pilar</h2>
          <p className="radar-panel__sub">
            Distribución semanal del plan seleccionado
          </p>
        </div>
      </div>

      {!solution || data.length === 0 ? (
        <div className="radar-panel__empty muted">
          {solution
            ? "Este plan no tiene horas asignadas para mostrar."
            : "Elige un plan para ver su distribución de horas."}
        </div>
      ) : (
        <div
          ref={wrapRef}
          className="radar-panel__chart"
          style={{ height: chartHeight }}
        >
          <ResponsiveContainer width="100%" height="100%">
            <RadarChart
              data={data}
              outerRadius={outerRadius}
              margin={{ top: 12, right: 12, bottom: 12, left: 12 }}
            >
              <PolarGrid stroke="var(--color-rule)" />
              <PolarAngleAxis
                dataKey="subject"
                tick={(props: AngleTickProps) => (
                  <AngleTick {...props} maxChars={maxChars} />
                )}
              />
              <PolarRadiusAxis
                angle={90}
                tickCount={4}
                tickFormatter={(value: number) => `${Math.round(value)}h`}
                tick={{
                  fill: "var(--color-ink-3)",
                  fontSize: 11,
                  fontFamily: "IBM Plex Mono, ui-monospace, monospace",
                }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<RadarTooltip />} />
              <Radar
                name="Horas"
                dataKey="hours"
                stroke="var(--color-accent)"
                strokeWidth={2}
                fill="var(--color-accent)"
                fillOpacity={0.18}
                isAnimationActive={false}
              />
            </RadarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
