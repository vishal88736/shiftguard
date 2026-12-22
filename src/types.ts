import type { AgentWorkflowCheckpoint } from "@future-agi/omega-core";
export interface ShiftPolicy {
  files: number;
  lines: number;
  autoMerge: false;
  protected: string[];
}
export type Step =
  | "discover"
  | "classify"
  | "create_worktree"
  | "invoke_tirion"
  | "inspect_diff"
  | "verify_local"
  | "verify_sonar"
  | "finalize";
export interface Task {
  id: string;
  file: string;
  evidence: string;
  line?: number;
  rule?: string;
  priority?: number;
  status:
    | "PENDING"
    | "IN_PROGRESS"
    | "FIXED"
    | "VERIFIED"
    | "REVERTED"
    | "PENDING_APPROVAL";
  done: Step[];
  reason?: string;
  branch?: string;
  sha?: string;
  pr?: number;
  url?: string;
  pushed?: boolean;
  intent?: string;
  attempts?: number;
  gate?: string;
  since?: number;
}
export interface Checkpoint {
  shift: string;
  start: number;
  next: number;
  cycle: number;
  recoveryCount: number;
  processed?: number;
  step: Step;
  tasks: Task[];
  active?: string;
  base: string;
  baseline: string[];
  omega?: AgentWorkflowCheckpoint;
  finished?: boolean;
  target?: string;
  discovered?: boolean;
}
export interface JournalEvent {
  at: string;
  shift: string;
  cycle: number;
  event: string;
  step: Step;
  task?: string;
  detail: string;
  tokens?: number;
  cost?: number;
}
export interface ApprovalItem {
  at: string;
  shift: string;
  id: string;
  status: "PENDING_APPROVAL";
  reason: string;
  file: string;
}
export interface Settings {
  repo: string;
  slug: string;
  key: string;
  token: string;
  duration: number;
  interval: number;
  limit: number;
  policy: ShiftPolicy;
}
