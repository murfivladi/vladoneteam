export type Scheme = "manager" | "pipeline" | "discussion";
export type AgentKind = "manager" | "worker" | "critic";
export type Quality = "none" | "critic";

export interface Agent {
  id: string;
  name: string;
  role: string;
  kind: AgentKind;
  prompt: string;
  /** "auto" или id модели */
  model: string;
  providerId?: string;
  color: string;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  scheme: Scheme;
  agents: Agent[];
  quality: Quality;
  /** Сколько агентов работают одновременно */
  parallel: number;
  /** Раунды дискуссии */
  rounds: number;
  askClarify: boolean;
  planApproval: boolean;
  /** Лимит на одну задачу, ₽; 0 — без лимита */
  budgetRub: number;
  builtin?: boolean;
}

export type SubtaskStatus = "queued" | "running" | "review" | "done" | "failed";

export interface Subtask {
  id: string;
  chat_id: string;
  idx: number;
  title: string;
  assignee: string | null;
  status: SubtaskStatus;
  result: string | null;
  cost_rub: number | null;
  updated_at: number;
}

export type MsgKind = "user" | "message" | "plan" | "question" | "answer" | "result" | "system" | "note" | "review";

export interface RunMsg {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  content: string;
  model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cost_rub: number | null;
  error: string | null;
  created_at: number;
  agent_id: string | null;
  kind: MsgKind | null;
  meta: string | null;
}

export interface Question {
  q: string;
  options: string[];
}

export interface PlanItem {
  title: string;
  assignee: string;
  instructions: string;
  dependsOn: number[];
}

export const AGENT_COLORS = ["#8b7cff", "#4fd1ff", "#ffb86b", "#6ee7b7", "#ff7ab6", "#f7e26b", "#9be15d", "#ff8f6b"];
