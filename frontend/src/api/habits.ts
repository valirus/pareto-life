export type HabitSlot = "morning" | "midday" | "afternoon" | "evening";

export interface HabitLog {
  id: number;
  activity_id: number | null;
  activity_name: string | null;
  slot: HabitSlot;
  energy_level: number;
  focus_level: number;
  completed: boolean;
  note: string | null;
  logged_at: string;
}

export interface ActivityPattern {
  activity: string;
  entries: number;
  completion_pct: number;
  avg_score: number;
  best_slot: HabitSlot;
  best_slot_label: string;
}

export interface HabitInsights {
  scores: Record<HabitSlot, number>;
  counts: Record<HabitSlot, number>;
  peak_slot: HabitSlot;
  peak_label: string;
  valley_slot: HabitSlot;
  valley_label: string;
  total_logs: number;
  completion_rate: number;
  is_personalized: boolean;
  activity_patterns: ActivityPattern[];
  summary: string;
  tips: string[];
  coach_source: string;
}

export const SLOT_OPTIONS: { value: HabitSlot; label: string; range: string }[] = [
  { value: "morning", label: "Mañana", range: "06:30–11:30" },
  { value: "midday", label: "Mediodía", range: "11:30–14:30" },
  { value: "afternoon", label: "Tarde", range: "14:30–18:30" },
  { value: "evening", label: "Noche", range: "18:30–22:30" },
];

export function slotFromMinuteOfDay(minOfDay: number): HabitSlot {
  const m = ((minOfDay % 1440) + 1440) % 1440;
  if (m < 690) return "morning";
  if (m < 870) return "midday";
  if (m < 1110) return "afternoon";
  return "evening";
}
