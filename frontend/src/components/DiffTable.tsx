import type { DiffRow } from "../api/types";
import { formatHours, formatPercent, formatSignedHours } from "../lib/format";

interface Props {
  rows: DiffRow[];
  planALabel?: string;
  planBLabel?: string;
  caption?: string;
  emptyLabel?: string;
}

export default function DiffTable({
  rows,
  planALabel = "Plan actual",
  planBLabel = "Plan B",
  caption,
  emptyLabel = "No hay cambios en tus horas semanales.",
}: Props) {
  if (rows.length === 0) {
    return <p className="muted">{emptyLabel}</p>;
  }

  const ordered = [...rows].sort(
    (a, b) => Math.abs(b.delta_min) - Math.abs(a.delta_min) || a.activity.localeCompare(b.activity),
  );

  return (
    <div
      className="table-scroll"
      role="region"
      aria-label={caption || "Diferencias entre planes"}
      tabIndex={0}
    >
      <table className="data-table">
        {caption && <caption>{caption}</caption>}
        <thead>
          <tr>
            <th scope="col">Actividad</th>
            <th scope="col" className="num">
              {planALabel}
            </th>
            <th scope="col" className="num">
              {planBLabel}
            </th>
            <th scope="col" className="num">
              Diferencia
            </th>
            <th scope="col" className="num">
              % de tu meta
            </th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((row) => {
            const deltaClass =
              row.delta_min < 0 ? "delta-neg" : row.delta_min > 0 ? "delta-pos" : "delta-zero";
            return (
              <tr key={row.activity}>
                <th scope="row">{row.activity}</th>
                <td className="num">{formatHours(row.plan_a_min)}</td>
                <td className="num">{formatHours(row.plan_b_min)}</td>
                <td className={`num ${deltaClass}`}>{formatSignedHours(row.delta_min)}</td>
                <td className="num">{formatPercent(row.pct_target)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
