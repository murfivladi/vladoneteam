import { describe, expect, it } from "vitest";
import { extractJson, TeamRun, type EngineDeps, type LlmCall } from "../src/teams/engine";
import { builtinTeams } from "../src/teams/templates";
import type { Team } from "../src/teams/types";

function makeDeps(reply: (c: LlmCall) => string, opts: { delay?: number; cost?: number } = {}) {
  let n = 0;
  let active = 0;
  const stats = { calls: [] as LlmCall[], maxParallel: 0, cancelled: [] as string[], statuses: [] as string[] };
  const deps: EngineDeps = {
    async llm(c) {
      stats.calls.push(c);
      active++;
      stats.maxParallel = Math.max(stats.maxParallel, active);
      await new Promise((r) => setTimeout(r, opts.delay ?? 5));
      const text = reply(c);
      c.onDelta(text);
      active--;
      return { text, promptTokens: 10, completionTokens: 20, cost: opts.cost ?? 0.01 };
    },
    cancel: (id) => { stats.cancelled.push(id); },
    saveMsg: async () => {},
    saveSubtask: async () => {},
    setStatus: async (s) => { stats.statuses.push(s); },
    uid: () => `id${n++}`,
    now: () => Date.now(),
  };
  return { deps, stats };
}

const models = { providerId: "polza", strongModel: "strong", cheapModel: "cheap" };
const userText = (c: LlmCall) => c.messages[1].content;

function smartReply(c: LlmCall) {
  const u = userText(c);
  if (u.includes("задай до 3")) return '{"questions":[{"q":"Какой тон?","options":["Лёгкий","Строгий"]}]}';
  if (u.includes("Составь план")) {
    return "```json\n" + JSON.stringify({
      subtasks: [
        { title: "Статья А", assignee: "Автор", instructions: "пиши А", dependsOn: [] },
        { title: "Перевод", assignee: "Переводчик", instructions: "переведи", dependsOn: [] },
        { title: "Редактура", assignee: "Редактор", instructions: "отредактируй", dependsOn: [0, 1] },
      ],
    }) + "\n```";
  }
  if (u.includes("Проверь качество")) return '{"approved":false,"summary":"Почти","issues":[{"subtask":0,"comment":"короче"}]}';
  return `ответ модели ${c.model}`;
}

function waitFor(run: TeamRun, cond: () => boolean) {
  return new Promise<void>((res) => {
    if (cond()) return res();
    const off = run.subscribe(() => { if (cond()) { off(); res(); } });
  });
}

const editorial = (): Team => structuredClone(builtinTeams().find((t) => t.id === "tpl-editorial")!);

describe("extractJson", () => {
  it("достаёт JSON из текста и блока кода", () => {
    expect(extractJson<{ a: number }>('Вот: {"a":1} готово')).toEqual({ a: 1 });
    expect(extractJson<{ a: number }>('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson("нет json")).toBeNull();
  });
});

describe("менеджер + исполнители", () => {
  it("вопросы → план → параллельно с зависимостями → критик → итог", async () => {
    const { deps, stats } = makeDeps(smartReply);
    const run = new TeamRun({ id: "r1", team: editorial(), task: "Номер газеты", deps, models });
    const p = run.start();

    await waitFor(run, () => !!run.pendingQuestions);
    expect(run.status).toBe("waiting");
    run.answerQuestions(["Лёгкий"]);

    await waitFor(run, () => !!run.pendingPlan);
    expect(run.pendingPlan).toHaveLength(3);
    run.approvePlan(run.pendingPlan);

    await p;
    expect(run.status).toBe("done");
    expect(run.subtasks.map((s) => s.status)).toEqual(["done", "done", "done"]);
    // Статья и перевод шли параллельно
    expect(stats.maxParallel).toBeGreaterThanOrEqual(2);
    // Редактура видела результаты обеих зависимостей
    const edit = stats.calls.find((c) => userText(c).includes("Твоя подзадача: Редактура"))!;
    expect(userText(edit)).toContain("Статья А");
    expect(userText(edit)).toContain("Перевод");
    // Критик вернул подзадачу 0 на доработку
    expect(stats.calls.some((c) => userText(c).includes("Критик вернул работу"))).toBe(true);
    // Уточнения попали в системный промпт исполнителей
    expect(edit.messages[0].content).toContain("Какой тон? → Лёгкий");
    // Автовыбор моделей: менеджер — сильная, исполнители — дешёвая
    expect(stats.calls.find((c) => userText(c).includes("Составь план"))!.model).toBe("strong");
    expect(edit.model).toBe("cheap");
    const result = run.messages.find((m) => m.kind === "result")!;
    expect(result.content).toBe("ответ модели strong");
    expect(run.totalCost).toBeGreaterThan(0);
  });

  it("лимит параллельности соблюдается", async () => {
    const t = editorial();
    t.parallel = 1; t.askClarify = false; t.planApproval = false; t.quality = "none";
    const { deps, stats } = makeDeps(smartReply);
    const run = new TeamRun({ id: "r2", team: t, task: "x", deps, models });
    await run.start();
    expect(run.status).toBe("done");
    expect(stats.maxParallel).toBe(1);
  });

  it("отказ от плана останавливает задачу", async () => {
    const t = editorial(); t.askClarify = false;
    const { deps } = makeDeps(smartReply);
    const run = new TeamRun({ id: "r3", team: t, task: "x", deps, models });
    const p = run.start();
    await waitFor(run, () => !!run.pendingPlan);
    run.approvePlan(null);
    await p;
    expect(run.status).toBe("stopped");
  });

  it("лимит бюджета останавливает работу с ошибкой", async () => {
    const t = editorial(); t.askClarify = false; t.planApproval = false; t.budgetRub = 0.025;
    const { deps } = makeDeps(smartReply, { cost: 0.01 });
    const run = new TeamRun({ id: "r4", team: t, task: "x", deps, models });
    await run.start();
    expect(run.status).toBe("error");
    expect(run.error).toContain("лимит бюджета");
  });

  it("пауза задерживает следующие вызовы, стоп отменяет", async () => {
    const t = editorial(); t.askClarify = false; t.planApproval = false; t.quality = "none";
    const { deps, stats } = makeDeps(smartReply, { delay: 20 });
    const run = new TeamRun({ id: "r5", team: t, task: "x", deps, models });
    const p = run.start();
    await waitFor(run, () => run.subtasks.length === 3);
    run.pause();
    const callsAtPause = stats.calls.length;
    await new Promise((r) => setTimeout(r, 80));
    expect(stats.calls.length).toBeLessThanOrEqual(callsAtPause + 2);
    run.stop();
    await p;
    expect(run.status).toBe("stopped");
  });

  it("указание по ходу работы доходит до агентов", async () => {
    const t = editorial(); t.askClarify = false; t.quality = "none";
    const { deps, stats } = makeDeps(smartReply);
    const run = new TeamRun({ id: "r6", team: t, task: "x", deps, models });
    const p = run.start();
    await waitFor(run, () => !!run.pendingPlan);
    await run.sendNote("Добавьте анонс концерта");
    const translator = t.agents.find((a) => a.name === "Переводчик")!;
    await run.sendNote("Только на русский", translator.id);
    run.approvePlan(run.pendingPlan);
    await p;
    const tr = stats.calls.find((c) => userText(c).includes("Твоя подзадача: Перевод"))!;
    expect(tr.messages[0].content).toContain("Добавьте анонс концерта");
    expect(tr.messages[0].content).toContain("Только на русский");
    const author = stats.calls.find((c) => userText(c).includes("Твоя подзадача: Статья А"))!;
    expect(author.messages[0].content).not.toContain("Только на русский");
  });

  it("после завершения сообщение продолжает диалог", async () => {
    const t = editorial(); t.askClarify = false; t.planApproval = false; t.quality = "none";
    const { deps } = makeDeps(smartReply);
    const run = new TeamRun({ id: "r7", team: t, task: "x", deps, models });
    await run.start();
    const before = run.messages.filter((m) => m.kind === "result").length;
    await run.sendNote("Сделай короче");
    expect(run.status).toBe("done");
    expect(run.messages.filter((m) => m.kind === "result").length).toBe(before + 1);
  });
});

describe("конвейер и дискуссия", () => {
  it("конвейер передаёт результат по цепочке", async () => {
    const t = editorial(); t.scheme = "pipeline"; t.askClarify = false; t.quality = "none";
    const { deps, stats } = makeDeps((c) => `этап ${c.messages[0].content.match(/Ты — «(.+?)»/)?.[1]}`);
    const run = new TeamRun({ id: "p1", team: t, task: "x", deps, models });
    await run.start();
    expect(run.status).toBe("done");
    expect(stats.calls).toHaveLength(4);
    expect(userText(stats.calls[1])).toContain("этап Главред");
    expect(run.messages.filter((m) => m.kind === "result")).toHaveLength(1);
  });

  it("дискуссия: раунды и итог модератора", async () => {
    const t = structuredClone(builtinTeams().find((x) => x.id === "tpl-debate")!);
    const { deps, stats } = makeDeps(() => "мнение");
    const run = new TeamRun({ id: "d1", team: t, task: "Тема", deps, models });
    await run.start();
    expect(run.status).toBe("done");
    expect(stats.calls).toHaveLength(3 * t.rounds + 1);
    expect(run.messages.at(-1)!.kind).toBe("result");
  });
});
