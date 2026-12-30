/** Días entre la fecha de inicio (YYYY-MM-DD) y hoy, en hora local. */
export function dayOffsetFromToday(startDate: string): number {
  const start = new Date(`${startDate}T12:00:00`);
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((today.getTime() - start.getTime()) / 86_400_000);
}

export function formatNumber(value: number, digits = 0): string {
  return value.toLocaleString("es-ES", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatSigned(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${formatNumber(Math.abs(value))}`;
}

export function formatPercent(value: number, digits = 0): string {
  return `${formatNumber(value, digits)}%`;
}

/**
 * Convierte minutos a formato humano legible:
 * 450 -> "7h 30m", 120 -> "2h", 45 -> "45m", 0 -> "0m".
 */
export function formatHours(minutes: number): string {
  if (!Number.isFinite(minutes)) return "0m";
  const rounded = Math.round(minutes);
  const abs = Math.abs(rounded);
  const sign = rounded < 0 ? "−" : "";
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${sign}${m}m`;
  if (m === 0) return `${sign}${h}h`;
  return `${sign}${h}h ${m}m`;
}

export function formatHoursPerWeek(minWeek: number): string {
  return `${formatHours(minWeek)}/sem`;
}

export function formatHoursPerDay(minWeek: number): string {
  return `${formatHours(Math.round(minWeek / 7))}/día`;
}

export function formatSignedHours(deltaMin: number): string {
  const rounded = Math.round(deltaMin);
  if (rounded === 0) return "Sin cambios";
  const prefix = rounded > 0 ? "+" : "−";
  return `${prefix}${formatHours(Math.abs(rounded))}`;
}

export function formatClock(minOfDay: number): string {
  const normalized = ((Math.round(minOfDay) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function priorityLabel(priority: number): "Alta" | "Media" | "Baja" {
  if (priority >= 4) return "Alta";
  if (priority === 3) return "Media";
  return "Baja";
}

export function priorityTone(priority: number): "high" | "medium" | "low" {
  if (priority >= 4) return "high";
  if (priority === 3) return "medium";
  return "low";
}

export function priorityFromLabel(level: "high" | "medium" | "low"): number {
  if (level === "high") return 5;
  if (level === "medium") return 3;
  return 2;
}

export function energyLabel(energy: string): string {
  const map: Record<string, string> = {
    high: "Mañana (alta energía)",
    medium: "Energía media",
    low: "Tarde / noche",
    rest: "Descanso",
  };
  return map[energy] ?? energy;
}

export function energyShortLabel(energy: string): string {
  const map: Record<string, string> = {
    high: "Mañana",
    medium: "Media",
    low: "Tarde/noche",
    rest: "Descanso",
  };
  return map[energy] ?? energy;
}

export function kindLabel(kind: string): string {
  const map: Record<string, string> = {
    anchor_daily: "Diaria fija",
    fixed_preferred: "Horario preferido",
    flexible_deliverable: "Meta semanal flexible",
    flexible_bucket: "Tiempo libre / flexible",
  };
  return map[kind] ?? kind;
}

export function softTint(hex?: string | null, alpha = 0.12): string {
  if (!hex || !/^#([0-9a-fA-F]{6})$/.test(hex)) {
    return `rgba(82, 82, 91, ${alpha})`;
  }
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function errorDetail(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Error inesperado";
}
