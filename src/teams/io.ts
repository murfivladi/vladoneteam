import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import YAML from "yaml";
import { uid } from "../api";
import { extractJson, type ModelDefaults } from "./engine";
import { complete } from "./runtime";
import { AGENT_COLORS, type Agent, type AgentKind, type Scheme, type Team } from "./types";

/** Привести произвольный объект (из файла или от ИИ) к корректной команде */
export function normalizeTeam(raw: unknown, keepId = false): Team {
  const r = (raw ?? {}) as Record<string, unknown>;
  const kinds: AgentKind[] = ["manager", "worker", "critic"];
  const schemes: Scheme[] = ["manager", "pipeline", "discussion"];
  const agents: Agent[] = (Array.isArray(r.agents) ? r.agents : []).slice(0, 40).map((x: Record<string, unknown>, i: number) => ({
    id: uid(),
    name: String(x.name ?? `Агент ${i + 1}`).slice(0, 60),
    role: String(x.role ?? "").slice(0, 120),
    kind: kinds.includes(x.kind as AgentKind) ? (x.kind as AgentKind) : "worker",
    prompt: String(x.prompt ?? "").slice(0, 8000),
    model: typeof x.model === "string" && x.model ? x.model : "auto",
    providerId: typeof x.providerId === "string" ? x.providerId : undefined,
    color: typeof x.color === "string" && /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : AGENT_COLORS[i % AGENT_COLORS.length],
  }));
  if (!agents.length) throw new Error("В команде нет ни одного агента");
  const num = (v: unknown, d: number, min: number, max: number) => Math.min(max, Math.max(min, Number.isFinite(Number(v)) ? Number(v) : d));
  return {
    id: keepId && typeof r.id === "string" ? r.id : uid(),
    name: String(r.name ?? "Команда").slice(0, 80),
    description: String(r.description ?? "").slice(0, 300),
    scheme: schemes.includes(r.scheme as Scheme) ? (r.scheme as Scheme) : "manager",
    agents,
    quality: r.quality === "none" ? "none" : "critic",
    parallel: num(r.parallel, 5, 1, 20),
    rounds: num(r.rounds, 2, 1, 5),
    askClarify: r.askClarify !== false,
    planApproval: r.planApproval !== false,
    budgetRub: num(r.budgetRub, 0, 0, 1_000_000),
  };
}

function forFile(t: Team) {
  const { id: _id, builtin: _b, ...rest } = t;
  void _id; void _b;
  return { ...rest, agents: t.agents.map(({ id: _a, ...a }) => { void _a; return a; }) };
}

export async function exportTeam(t: Team) {
  const path = await save({
    defaultPath: `${t.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "team"}.yaml`,
    filters: [{ name: "YAML", extensions: ["yaml", "yml"] }, { name: "JSON", extensions: ["json"] }],
  });
  if (!path) return false;
  const data = forFile(t);
  const text = path.toLowerCase().endsWith(".json") ? JSON.stringify(data, null, 2) : YAML.stringify(data);
  await invoke("write_text_file", { path, contents: text });
  return true;
}

export async function importTeam(): Promise<Team | null> {
  const path = await open({ multiple: false, filters: [{ name: "Команда", extensions: ["yaml", "yml", "json"] }] });
  if (!path || Array.isArray(path)) return null;
  const text = await invoke<string>("read_text_file", { path });
  const raw = path.toLowerCase().endsWith(".json") ? JSON.parse(text) : YAML.parse(text);
  return normalizeTeam(raw);
}

/** ИИ собирает команду под описание задачи */
export async function aiBuildTeam(desc: string, models: ModelDefaults): Promise<Team> {
  const text = await complete(models.providerId, models.strongModel, [
    { role: "system", content: "Ты проектируешь команды ИИ-агентов. Отвечай только валидным JSON." },
    {
      role: "user",
      content:
        `Собери команду ИИ-агентов для таких задач:\n${desc}\n\n` +
        `Правила: 3–7 агентов; ровно один "manager" (для схемы discussion — модератор); по желанию один "critic"; остальные "worker". ` +
        `Схема: "manager" (параллельные подзадачи), "pipeline" (последовательная обработка) или "discussion" (обсуждение идей). ` +
        `Промпты агентов подробные (3–6 предложений), на языке описания.\n` +
        `Формат: {"name":"","description":"","scheme":"manager","quality":"critic","agents":[{"name":"","role":"","kind":"manager","prompt":""}]}`,
    },
  ]);
  const raw = extractJson(text);
  if (!raw) throw new Error("Модель не вернула описание команды. Попробуйте ещё раз или другую сильную модель.");
  return normalizeTeam(raw);
}
