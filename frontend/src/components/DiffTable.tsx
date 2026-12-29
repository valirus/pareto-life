import type { DiffRow } from "../api/types";
import { formatNumber, formatPercent, formatSigned } from "../lib/format";

interface Props {
  rows: DiffRow[];
  planALabel?: string;
  planBLabel?: string;
  caption?: string;
  emptyLabel?: string;
}

export default function DiffTable({
  rows,
  planALabel = "Plan A",
  planBLabel = "Plan B",
  caption,
  emptyLabel = "Sin diferencias registradas.",
}: Props) {
  if (rows.length === 0) {
    return <p className="muted diff-empty">{emptyLabel}</p>;
  }

  return (
    <div className="table-scroll" role="region" aria-label={caption || "Diferencias entre planes"} tabIndex={0}>
      <table className="data-table diff-table">
        {caption && <caption className="table-caption">{caption}</caption>}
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
              Δ min
            </th>
            <th scope="col" className="num">
              % meta
            </th>
            <th scope="col" className="num">
              Pérdida util.
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.activity}>
              <th scope="row">{row.activity}</th>
              <td className="num">{formatNumber(row.plan_a_min)}</td>
              <td className="num">{formatNumber(row.plan_b_min)}</td>
              <td
                className={`num ${row.delta_min < 0 ? "delta-neg" : row.delta_min > 0 ? "delta-pos" : ""}`}
              >
                {formatSigned(row.delta_min)}
              </td>
              <td className="num">{formatPercent(row.pct_target)}</td>
              <td className="num">{formatNumber(row.utility_loss, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
