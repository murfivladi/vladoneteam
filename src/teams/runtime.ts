/** Связка движка с приложением: реальные вызовы LLM, база данных, реестр активных задач. */
import { uid } from "../api";
import { memory } from "../memory";
import { agentLoop, cancelLoop, type Attachment } from "../tools";
import { TeamRun, type EngineDeps, type ModelDefaults, type RunStatus } from "./engine";
import { runStore } from "./store";
import type { Team } from "./types";

const active = new Map<string, TeamRun>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

export function onRunsChanged(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function depsFor(chatId: string): EngineDeps {
  return {
    llm: (c) => agentLoop({ streamId: c.streamId, providerId: c.providerId, model: c.model, messages: c.messages, onDelta: c.onDelta, useTools: c.tools !== false, ctx: { runId: chatId || undefined, agentName: c.agentName },
      onActivity: (a) => c.onActivity?.(a.kind === "reasoning" ? { kind: a.kind, text: a.text } : a.kind === "tool" ? { kind: a.kind, name: a.name, arg: a.arg } : { kind: a.kind, name: a.name, output: a.output }) }),
    cancel: (id) => { cancelLoop(id); },
    saveMsg: (m) => runStore.addMessage(m),
    saveSubtask: (s) => runStore.upsertSubtask(s),
    setStatus: async (s) => { await runStore.setStatus(chatId, s); notify(); },
    uid,
    now: () => Date.now(),
    extraSystem: () => memory.prompt(),
  };
}

export async function startRun(task: string, team: Team, models: ModelDefaults, attachments: Attachment[] = []) {
  const id = uid();
  const title = task.replace(/\s+/g, " ").slice(0, 70);
  await runStore.createRun(id, title, team, models.providerId);
  const run = new TeamRun({ id, team, task, deps: depsFor(id), models, attachments });
  active.set(id, run);
  run.start();
  notify();
  return id;
}

/** Активная задача из памяти или восстановленная из базы (только для просмотра и продолжения). */
export async function getRun(id: string, models: ModelDefaults): Promise<TeamRun | null> {
  const live = active.get(id);
  if (live) return live;
  const row = await runStore.getRun(id);
  if (!row?.team_json) return null;
  const team = JSON.parse(row.team_json) as Team;
  const [messages, subtasks] = await Promise.all([runStore.messages(id), runStore.subtasks(id)]);
  let status = (row.status ?? "done") as RunStatus;
  if (status === "running" || status === "paused" || status === "waiting") {
    // Приложение закрыли посреди работы — задача прервана
    status = "stopped";
    await runStore.setStatus(id, status);
  }
  const task = messages.find((m) => m.kind === "user")?.content ?? row.title;
  const run = new TeamRun({ id, team, task, deps: depsFor(id), models, restored: { messages, subtasks, status } });
  active.set(id, run);
  return run;
}

export function forgetRun(id: string) {
  active.get(id)?.stop();
  active.delete(id);
}

export function runningCount() {
  let n = 0;
  for (const r of active.values()) if (r.status === "running" || r.status === "waiting" || r.status === "paused") n++;
  return n;
}

/** Одиночный скрытый вызов модели (например, для сборки команды ИИ). */
export async function complete(providerId: string, model: string, messages: { role: "system" | "user"; content: string }[]) {
  const r = await depsFor("").llm({ streamId: uid(), providerId, model, messages, onDelta: () => {}, tools: false });
  return r.text;
}
