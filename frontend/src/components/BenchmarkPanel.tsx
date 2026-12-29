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
    <div className="accordion">
      <button
        type="button"
        className="accordion__trigger"
        aria-expanded={open}
        aria-controls="benchmark-panel"
        onClick={toggle}
      >
        <span className="accordion__trigger-text">
          <span className="accordion__eyebrow">Comparativa de métodos</span>
          <span className="accordion__title">
            Benchmark: ε-restricción vs. suma ponderada vs. NSGA-II
          </span>
        </span>
        <span className="accordion__chevron" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>

      {open && (
        <div id="benchmark-panel" className="accordion__body">
          {loading && (
            <p className="muted">Ejecutando comparativa (puede tardar unos segundos)…</p>
          )}
          {error && (
            <div className="notice notice--error" role="alert">
              <span>{error}</span>
              <button type="button" className="btn btn--sm" onClick={() => void load()}>
                Reintentar
              </button>
            </div>
          )}
          {data && !loading && (
            <>
              <div
                className="table-scroll"
                role="region"
                aria-label="Resultados de comparativa técnica"
                tabIndex={0}
              >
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
                        Tiempo (ms)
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
              <p className="muted" style={{ fontSize: "var(--text-xs)" }}>
                Semilla {data.seed} · generado {new Date(data.generated_at).toLocaleString("es-ES")}.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
