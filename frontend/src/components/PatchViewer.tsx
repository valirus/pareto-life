import type { ConstraintPatch, PatchOp } from "../api/types";

const OP_LABELS: Record<string, string> = {
  set_band: "Ajustar bandas",
  set_priority: "Cambiar prioridad",
  set_energy: "Cambiar energía",
  set_buffer: "Ajustar colchón",
  add_urgent_event: "Añadir evento urgente",
  disable_activity: "Desactivar actividad",
  add_activity: "Añadir actividad",
};

const ENERGY_LABELS: Record<string, string> = {
  high: "alta",
  medium: "media",
  low: "baja",
  rest: "descanso",
};

function fmtValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) return value.map(fmtValue).join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}=${fmtValue(v)}`)
      .join(" · ");
  }
  return String(value);
}

function describeOp(op: PatchOp): { subject: string; detail: string } {
  const v = op.value;
  switch (op.op) {
    case "set_band": {
      const parts: string[] = [];
      if (typeof v.min_min_week === "number") parts.push(`mín ${v.min_min_week}`);
      if (typeof v.target_min_week === "number") parts.push(`meta ${v.target_min_week}`);
      if (typeof v.max_min_week === "number") parts.push(`máx ${v.max_min_week}`);
      return { subject: op.activity || "—", detail: `${parts.join(" · ")} min/sem` };
    }
    case "set_priority":
      return { subject: op.activity || "—", detail: `prioridad ${fmtValue(v.priority)}` };
    case "set_energy": {
      const raw = String(v.energy ?? "");
      return {
        subject: op.activity || "—",
        detail: `energía ${ENERGY_LABELS[raw] || raw}`,
      };
    }
    case "set_buffer":
      return { subject: "Capacidad", detail: `colchón ${fmtValue(v.buffer_pct)}%` };
    case "add_urgent_event":
      return {
        subject: String(v.title ?? "Evento urgente"),
        detail: `${fmtValue(v.start)} → ${fmtValue(v.end)}`,
      };
    case "disable_activity":
      return { subject: op.activity || "—", detail: "se excluye de la planificación" };
    case "add_activity": {
      const bands = v.bands && typeof v.bands === "object" ? (v.bands as Record<string, unknown>) : {};
      const chunks = v.chunks && typeof v.chunks === "object" ? (v.chunks as Record<string, unknown>) : {};
      const bandText = ["min", "target", "max"]
        .map((k) => (bands[k] !== undefined ? `${k} ${bands[k]}` : null))
        .filter(Boolean)
        .join(" / ");
      return {
        subject: String(v.name ?? "Nueva actividad"),
        detail: `${fmtValue(v.pillar)} · ${bandText} min/sem · prioridad ${fmtValue(v.priority)} · ${fmtValue(v.kind)} · energía ${ENERGY_LABELS[String(v.energy)] || fmtValue(v.energy)} · bloques ${fmtValue(chunks.min)}–${fmtValue(chunks.max)}`,
      };
    }
    default:
      return { subject: op.activity || "—", detail: fmtValue(v) };
  }
}

interface Props {
  patch: ConstraintPatch;
}

export default function PatchViewer({ patch }: Props) {
  return (
    <div className="patch-viewer">
      <div className="patch-viewer__head">
        <span className="label">Propuesta de cambio</span>
        <span className="badge badge--accent">schema v{patch.schema_version}</span>
      </div>
      <p className="patch-viewer__intent">{patch.intent}</p>
      <div className="table-scroll" role="region" aria-label="Operaciones propuestas" tabIndex={0}>
        <table className="data-table patch-table">
          <thead>
            <tr>
              <th scope="col">Operación</th>
              <th scope="col">Actividad</th>
              <th scope="col">Valor</th>
              <th scope="col">Motivo</th>
            </tr>
          </thead>
          <tbody>
            {patch.ops.map((op, idx) => {
              const { subject, detail } = describeOp(op);
              return (
                <tr key={`${op.op}-${idx}`}>
                  <td>
                    <span className="patch-op">{OP_LABELS[op.op] || op.op}</span>
                    <span className="patch-op__raw mono">{op.op}</span>
                  </td>
                  <td className="patch-subject">{subject}</td>
                  <td className="patch-detail">{detail}</td>
                  <td className="muted">{op.reason}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {patch.notes && <p className="patch-notes muted">{patch.notes}</p>}
    </div>
  );
}
