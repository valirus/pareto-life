import type { ConstraintPatch, PatchOp } from "../api/types";

const OP_LABELS: Record<string, string> = {
  set_band: "Ajustar horas",
  set_priority: "Cambiar prioridad",
  set_energy: "Cambiar momento",
  set_buffer: "Ajustar tu tiempo",
  shift_schedule: "Mover horario",
  add_urgent_event: "Evento urgente",
  disable_activity: "Pausar actividad",
  add_activity: "Nueva actividad",
};

const ENERGY_LABELS: Record<string, string> = {
  high: "Mañana (foco)",
  medium: "Día",
  low: "Tarde / noche",
  rest: "Descanso",
};

function fmtHours(min: unknown): string {
  const n = Number(min);
  if (!Number.isFinite(n)) return String(min ?? "—");
  const h = Math.round((n / 60) * 10) / 10;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h/sem`;
}

function fmtEventRange(startRaw: unknown, endRaw: unknown): string {
  const s = new Date(String(startRaw ?? ""));
  const e = new Date(String(endRaw ?? ""));
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
    return `${String(startRaw ?? "")} → ${String(endRaw ?? "")}`;
  }
  const dayStr = s.toLocaleDateString("es-ES", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const hm = (d: Date) =>
    `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${dayStr} · ${hm(s)}–${hm(e)}`;
}

function describeOp(op: PatchOp): { subject: string; detail: string } {
  const v = op.value;
  switch (op.op) {
    case "add_urgent_event":
      return {
        subject: String(v.title ?? "Evento urgente"),
        detail: fmtEventRange(v.start, v.end),
      };
    case "set_band": {
      const parts: string[] = [];
      if (typeof v.target_min_week === "number") parts.push(`meta ${fmtHours(v.target_min_week)}`);
      if (typeof v.min_min_week === "number") parts.push(`mín ${fmtHours(v.min_min_week)}`);
      if (typeof v.max_min_week === "number") parts.push(`máx ${fmtHours(v.max_min_week)}`);
      return { subject: op.activity || "Actividad", detail: parts.join(" · ") || "Ajuste de banda" };
    }
    case "set_priority":
      return { subject: op.activity || "Actividad", detail: `Prioridad ${String(v.priority ?? "—")} / 5` };
    case "set_energy":
      return {
        subject: op.activity || "Actividad",
        detail: ENERGY_LABELS[String(v.energy ?? "")] || String(v.energy ?? "—"),
      };
    case "set_buffer": {
      const parts: string[] = [];
      if (typeof v.buffer_pct === "number") parts.push(`Reserva libre: ${v.buffer_pct}% de la semana`);
      if (typeof v.fixed_overhead_min_week === "number")
        parts.push(`Ir y alistarte: ${Math.round(v.fixed_overhead_min_week / 7)} min al día`);
      return { subject: "Tu tiempo", detail: parts.join(". ") };
    }
    case "shift_schedule": {
      const m = Number(v.minutes);
      return { subject: "Todo tu horario", detail: `${Math.abs(m)} minutos ${m > 0 ? "más tarde" : "más temprano"}` };
    }
    case "disable_activity":
      return { subject: op.activity || "Actividad", detail: "Se pausa en este plan" };
    case "add_activity":
      return {
        subject: String(v.name ?? "Nueva actividad"),
        detail: `${String(v.pillar ?? "")} · prioridad ${String(v.priority ?? "—")}`,
      };
    default:
      return { subject: op.activity || "Cambio", detail: op.reason };
  }
}

export default function PatchViewer({ patch }: { patch: ConstraintPatch }) {
  return (
    <div className="patch-card">
      <div className="patch-card__title">{patch.intent}</div>
      <ul className="patch-card__list">
        {patch.ops.map((op, idx) => {
          const { subject, detail } = describeOp(op);
          return (
            <li key={`${op.op}-${idx}`} className="patch-card__item">
              <div className="patch-card__top">
                <span className="badge badge--accent">{OP_LABELS[op.op] || op.op}</span>
                <strong>{subject}</strong>
              </div>
              <div className="patch-card__detail">{detail}</div>
              {op.reason && <div className="patch-card__reason">{op.reason}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
