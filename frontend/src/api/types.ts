export interface User {
  id: number;
  email: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export interface Pillar {
  id: number;
  name: string;
  color: string;
  position: number;
}

export type ActivityKind =
  | "anchor_daily"
  | "fixed_preferred"
  | "flexible_deliverable"
  | "flexible_bucket";

export type EnergyLevel = "high" | "medium" | "low" | "rest";

export interface Activity {
  id: number;
  pillar_id: number;
  name: string;
  min_min_week: number;
  target_min_week: number;
  max_min_week: number;
  priority: number;
  kind: ActivityKind;
  energy: EnergyLevel;
  chunk_min: number;
  chunk_max: number;
  fixed_slots: Record<string, unknown>[] | null;
  position: number;
  active: boolean;
  pillar_name?: string | null;
  pillar_color?: string | null;
}

export interface ActivityPayload {
  name: string;
  pillar_id: number;
  min_min_week: number;
  target_min_week: number;
  max_min_week: number;
  priority: number;
  kind: ActivityKind;
  energy: EnergyLevel;
  chunk_min: number;
  chunk_max: number;
  active?: boolean;
}

export interface Overhead {
  buffer_pct: number;
  fixed_overhead_min_week: number;
}

export interface ParetoSolution {
  allocations: Record<string, number>;
  axis_scores: number[];
  solver: string;
  feasible: boolean;
  energy_relaxed?: boolean;
}

export interface InfeasibleEpsDetail {
  axis?: number;
  deficit_utility?: number;
  message?: string;
}

export interface InfeasibleEpsItem {
  eps?: Record<string, number>;
  details?: InfeasibleEpsDetail[];
}

export interface ParetoOut {
  solutions: ParetoSolution[];
  metrics: Record<string, unknown>;
  runtime_ms: number;
  infeasible_eps: InfeasibleEpsItem[];
}

export interface DiffRow {
  activity: string;
  plan_a_min: number;
  plan_b_min: number;
  delta_min: number;
  pct_target: number;
  utility_loss: number;
}

export interface BenchmarkRow {
  method: string;
  nondominated: number;
  hypervolume_2D: number;
  hypervolume_3D: number;
  spacing: number;
  feasible_pct: number;
  runtime_ms: number;
}

export interface BenchmarkOut {
  methods: BenchmarkRow[];
  seed: number;
  generated_at: string;
}

export interface Deliverable {
  activity: string;
  activity_id?: number | null;
  week?: number | null;
  quota_min: number;
  target_days?: number | null;
  done_min: number;
}

export interface SprintBlock {
  activity_id: number;
  name: string;
  day: number;
  start_min: number;
  end_min: number;
  energy: string;
  deliverable_week?: number | null;
  is_urgent?: boolean;
  kind?: string | null;
  done?: boolean;
}

export interface Sprint {
  id: number;
  start_date: string;
  timezone: string;
  status: string;
  pareto_choice_json: Record<string, unknown> | null;
  blocks_json: SprintBlock[] | null;
  deliverables_json: Deliverable[] | null;
  parent_sprint_id: number | null;
  label: string | null;
  created_at: string;
}

export interface CrisisInput {
  lost_windows?: { start: string; end: string }[];
  urgent_event?: { title: string; start: string; end: string } | null;
  lost_minutes?: number | null;
}

export interface ReoptimizeOut {
  plan_b: Sprint;
  diff: DiffRow[];
  utility_loss_total: number;
  warnings: Record<string, unknown>[];
  delta_weekly_min: number;
  new_capacity_min: number;
}

export type PatchOpName =
  | "set_band"
  | "set_priority"
  | "set_energy"
  | "set_buffer"
  | "add_urgent_event"
  | "disable_activity"
  | "add_activity"
  | "shift_schedule";

export interface PatchOp {
  op: PatchOpName;
  activity?: string | null;
  value: Record<string, unknown>;
  reason: string;
}

export interface ConstraintPatch {
  schema_version: "1";
  intent: string;
  ops: PatchOp[];
  notes?: string | null;
}

export interface ChatResponse {
  reply: string;
  patch: ConstraintPatch | null;
  patch_id: number | null;
  provider: string;
}

export interface SimulateResponse {
  diff_preview: DiffRow[];
  plan_b_summary: Record<string, unknown>;
  feasible: boolean;
}

export interface ProviderOut {
  active: string;
}

export interface ApplyResponse {
  sprint_id: number;
}
