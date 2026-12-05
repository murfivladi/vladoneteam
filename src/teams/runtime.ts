/** Связка движка с приложением: реальные вызовы LLM, база данных, реестр активных задач. */
import { api, uid } from "../api";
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
    llm: (c) =>
      new Promise((resolve, reject) => {
        let text = "";
        let usage = { p: null as number | null, c: null as number | null, cost: null as number | null };
        let err: string | null = null;
        api
          .stream(c.streamId, c.providerId, c.model, c.messages, (e) => {
            if (e.type === "delta") { text += e.text; c.onDelta(e.text); }
            else if (e.type === "usage") usage = { p: e.promptTokens, c: e.completionTokens, cost: e.costRub };
            else if (e.type === "error") err = e.message;
          })
          .then(() => (err ? reject(new Error(err)) : resolve({ text, promptTokens: usage.p, completionTokens: usage.c, cost: usage.cost })))
          .catch((e) => reject(new Error(err ?? String(e))));
      }),
    cancel: (id) => { api.cancel(id); },
    saveMsg: (m) => runStore.addMessage(m),
    saveSubtask: (s) => runStore.upsertSubtask(s),
    setStatus: async (s) => { await runStore.setStatus(chatId, s); notify(); },
    uid,
    now: () => Date.now(),
  };
}

export async function startRun(task: string, team: Team, models: ModelDefaults) {
  const id = uid();
  const title = task.replace(/\s+/g, " ").slice(0, 70);
  await runStore.createRun(id, title, team, models.providerId);
  const run = new TeamRun({ id, team, task, deps: depsFor(id), models });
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
  const r = await depsFor("").llm({ streamId: uid(), providerId, model, messages, onDelta: () => {} });
  return r.text;
}
