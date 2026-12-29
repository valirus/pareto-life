import type { ConstraintPatch, PatchOp } from "../api/types";
import {
  energyLabel,
  formatHours,
  formatHoursPerWeek,
  kindLabel,
  priorityLabel,
} from "../lib/format";

const OP_LABELS: Record<string, string> = {
  set_band: "Ajustar horas",
  set_priority: "Cambiar prioridad",
  set_energy: "Cambiar franja ideal",
  set_buffer: "Ajustar margen semanal",
  add_urgent_event: "Añadir compromiso urgente",
  disable_activity: "Pausar actividad",
  add_activity: "Nueva actividad",
};

function formatIsoDate(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "—";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString("es-ES", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function readNum(obj: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return undefined;
}

function describeOp(op: PatchOp): { subject: string; detail: string } {
  const v = op.value;

  switch (op.op) {
    case "set_band": {
      const parts: string[] = [];
      const min = readNum(v, "min_min_week");
      const target = readNum(v, "target_min_week");
      const max = readNum(v, "max_min_week");
      if (min !== undefined) parts.push(`Mínimo ${formatHours(min)}`);
      if (target !== undefined) parts.push(`Meta ${formatHours(target)}`);
      if (max !== undefined) parts.push(`Máximo ${formatHours(max)}`);
      return {
        subject: op.activity || "Actividad",
        detail: parts.length > 0 ? `${parts.join(" · ")} por semana` : "Banda horaria actualizada",
      };
    }

    case "set_priority": {
      const pr = readNum(v, "priority");
      return {
        subject: op.activity || "Actividad",
        detail: pr !== undefined ? `Prioridad ${priorityLabel(pr)}` : "Prioridad actualizada",
      };
    }

    case "set_energy": {
      const rawEnergy = typeof v.energy === "string" ? v.energy : "";
      return {
        subject: op.activity || "Actividad",
        detail: rawEnergy ? `Momento ideal: ${energyLabel(rawEnergy)}` : "Franja actualizada",
      };
    }

    case "set_buffer": {
      const pct = readNum(v, "buffer_pct");
      return {
        subject: "Margen para imprevistos",
        detail: pct !== undefined ? `${pct}% de reserva semanal` : "Margen actualizado",
      };
    }

    case "add_urgent_event": {
      const title = typeof v.title === "string" && v.title.trim() ? v.title.trim() : "Compromiso urgente";
      return {
        subject: title,
        detail: `${formatIsoDate(v.start)} → ${formatIsoDate(v.end)}`,
      };
    }

    case "disable_activity":
      return {
        subject: op.activity || "Actividad",
        detail: "Se pausará temporalmente en el horario",
      };

    case "add_activity": {
      const name = typeof v.name === "string" && v.name.trim() ? v.name.trim() : "Nueva actividad";
      const pillar = typeof v.pillar === "string" && v.pillar.trim() ? v.pillar.trim() : "";
      const bands =
        v.bands && typeof v.bands === "object" ? (v.bands as Record<string, unknown>) : {};
      const chunks =
        v.chunks && typeof v.chunks === "object" ? (v.chunks as Record<string, unknown>) : {};

      const target = readNum(bands, "target", "target_min_week");
      const min = readNum(bands, "min", "min_min_week");
      const max = readNum(bands, "max", "max_min_week");
      const pr = readNum(v, "priority");
      const energy = typeof v.energy === "string" ? v.energy : "";
      const kind = typeof v.kind === "string" ? v.kind : "";
      const cMin = readNum(chunks, "min", "chunk_min");
      const cMax = readNum(chunks, "max", "chunk_max");

      const parts: string[] = [];
      if (pillar) parts.push(pillar);
      if (target !== undefined) parts.push(`Meta ${formatHoursPerWeek(target)}`);
      else if (min !== undefined && max !== undefined) {
        parts.push(`${formatHours(min)}–${formatHours(max)}/sem`);
      }
      if (pr !== undefined) parts.push(`Prioridad ${priorityLabel(pr)}`);
      if (kind) parts.push(kindLabel(kind));
      if (energy) parts.push(energyLabel(energy));
      if (cMin !== undefined && cMax !== undefined) {
        parts.push(`sesiones de ${formatHours(cMin)} a ${formatHours(cMax)}`);
      }

      return {
        subject: name,
        detail: parts.join(" · ") || "Se añadirá a tu plan semanal",
      };
    }

    default:
      return {
        subject: op.activity || "Cambio propuesto",
        detail: "Se ajustará al aplicar esta propuesta",
      };
  }
}

interface Props {
  patch: ConstraintPatch;
}

export default function PatchViewer({ patch }: Props) {
  return (
    <div className="patch-card" aria-label="Resumen de cambios propuestos">
      <div>
        <span className="label">Cambios propuestos</span>
        <p style={{ fontSize: "var(--text-sm)", fontWeight: 500, marginTop: 4 }}>
          {patch.intent}
        </p>
      </div>

      <ul className="patch-list">
        {patch.ops.map((op, idx) => {
          const { subject, detail } = describeOp(op);
          return (
            <li key={`${op.op}-${idx}`} className="patch-item">
              <div className="patch-item__top">
                <span className="patch-item__title">
                  {OP_LABELS[op.op] ?? "Ajuste"} · {subject}
                </span>
                <span className="patch-item__detail">{detail}</span>
              </div>
              {op.reason && <p className="patch-item__reason">{op.reason}</p>}
            </li>
          );
        })}
      </ul>

      {patch.notes && (
        <p className="muted" style={{ fontSize: "var(--text-xs)" }}>
          {patch.notes}
        </p>
      )}
    </div>
  );
}
