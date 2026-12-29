import { useState } from "react";

import { apiRequest, errorMessage } from "../api/client";
import type { BenchmarkOut } from "../api/types";
import { formatNumber } from "../lib/format";

export default function BenchmarkPanel() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<BenchmarkOut | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const out = await apiRequest<BenchmarkOut>("/api/optimize/benchmark");
      setData(out);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !data && !loading) void load();
  };

  return (
    <div className="collapsible">
      <button
        type="button"
        className="collapsible__toggle"
        aria-expanded={open}
        aria-controls="benchmark-panel"
        onClick={toggle}
      >
        <span>
          <span className="collapsible__eyebrow">Comparativa de métodos</span>
          <span className="collapsible__title">
            Benchmark: ε-restricción vs suma ponderada vs NSGA-II
          </span>
        </span>
        <span className="collapsible__icon" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>
      {open && (
        <div id="benchmark-panel" className="collapsible__body">
          {loading && <p className="muted">Ejecutando benchmark (puede tardar unos segundos)…</p>}
          {error && (
            <div className="notice notice--error" role="alert">
              {error}
              <button type="button" className="btn btn--sm" style={{ marginLeft: 12 }} onClick={() => void load()}>
                Reintentar
              </button>
            </div>
          )}
          {data && !loading && (
            <>
              <div className="table-scroll" role="region" aria-label="Resultados del benchmark" tabIndex={0}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Método</th>
                      <th scope="col" className="num">
                        No dominados
                      </th>
                      <th scope="col" className="num">
                        HV 2D
                      </th>
                      <th scope="col" className="num">
                        HV 3D
                      </th>
                      <th scope="col" className="num">
                        Spacing
                      </th>
                      <th scope="col" className="num">
                        Factible
                      </th>
                      <th scope="col" className="num">
                        ms
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.methods.map((row) => (
                      <tr key={row.method}>
                        <th scope="row" className="mono">
                          {row.method}
                        </th>
                        <td className="num">{row.nondominated}</td>
                        <td className="num">{formatNumber(row.hypervolume_2D, 2)}</td>
                        <td className="num">{formatNumber(row.hypervolume_3D, 2)}</td>
                        <td className="num">{formatNumber(row.spacing, 2)}</td>
                        <td className="num">{formatNumber(row.feasible_pct * 100, 1)}%</td>
                        <td className="num">{formatNumber(row.runtime_ms, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted" style={{ fontSize: "var(--text-xs)", marginTop: "var(--space-2)" }}>
                Semilla {data.seed} · generado {new Date(data.generated_at).toLocaleString("es-ES")}.
                Misma frontera de referencia y mismo presupuesto de capacidad útil.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
