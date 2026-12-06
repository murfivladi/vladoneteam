/**
 * Движок команды агентов. Работает в интерфейсе, а в сеть ходит через Rust-ядро (chat_stream).
 * Схемы: менеджер + исполнители (подзадачи с зависимостями, параллельно), конвейер, дискуссия.
 * Перед стартом бывают уточняющие вопросы, есть план с одобрением, проверка критиком,
 * пауза и стоп, заметки по ходу работы (всем или одному агенту), лимит бюджета.
 */
import type { Agent, PlanItem, Question, RunMsg, Subtask, SubtaskStatus, Team } from "./types";

export interface LlmMessage { role: "system" | "user" | "assistant"; content: string | unknown[] }
export interface LlmResult { text: string; promptTokens: number | null; completionTokens: number | null; cost: number | null }
export interface LlmCall {
  streamId: string;
  providerId: string;
  model: string;
  messages: LlmMessage[];
  onDelta: (text: string) => void;
  onActivity?: (a: { kind: string; text?: string; name?: string; arg?: string; output?: string }) => void;
  /** false — без инструментов (служебные JSON-вызовы) */
  tools?: boolean;
  agentName?: string;
}

export interface EngineDeps {
  llm(call: LlmCall): Promise<LlmResult>;
  cancel(streamId: string): void;
  saveMsg(m: RunMsg): Promise<void>;
  saveSubtask(s: Subtask): Promise<void>;
  setStatus(status: RunStatus): Promise<void>;
  uid(): string;
  now(): number;
  /** Доп. контекст в системный промпт (долгосрочная память) */
  extraSystem?(): string;
}

export interface ModelDefaults { providerId: string; strongModel: string; cheapModel: string }

export type RunStatus = "running" | "paused" | "waiting" | "done" | "stopped" | "error";
export type AgentState = "idle" | "thinking" | "writing" | "done";

export interface Note { to: string; text: string }

class StopError extends Error {}

const CTX_LIMIT = 6000;
const clip = (s: string, n = CTX_LIMIT) => (s.length > n ? s.slice(0, n) + "\n…[обрезано]" : s);

export function extractJson<T>(text: string): T | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const src = fenced ? fenced[1] : text;
  const start = src.indexOf("{");
  const end = src.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(src.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export class TeamRun {
  readonly id: string;
  readonly team: Team;
  readonly task: string;
  status: RunStatus = "running";
  messages: RunMsg[] = [];
  subtasks: Subtask[] = [];
  agentState: Record<string, AgentState> = {};
  live: Record<string, string> = {};
  /** Живой поток работы агентов: размышления, инструменты, служебные шаги */
  activity: Record<string, string> = {};
  /** Кто кому сейчас передаёт работу — для анимации на карте */
  flows: { from: string; to: string; at: number }[] = [];
  totalCost = 0;
  costByAgent: Record<string, number> = {};
  pendingQuestions: Question[] | null = null;
  pendingPlan: PlanItem[] | null = null;
  error: string | null = null;

  private deps: EngineDeps;
  private models: ModelDefaults;
  private notes: Note[] = [];
  private clarifications = "";
  finalText = "";
  private streams = new Set<string>();
  private listeners = new Set<() => void>();
  private pauseWaiters: (() => void)[] = [];
  private answerResolve: ((a: string[] | null) => void) | null = null;
  private planResolve: ((p: PlanItem[] | null) => void) | null = null;
  private stopped = false;

  private attachments: { text: string; images: unknown[] } = { text: "", images: [] };

  constructor(opts: { id: string; team: Team; task: string; deps: EngineDeps; models: ModelDefaults; attachments?: { kind: string; dataUrl?: string; text?: string; name: string; path: string; size?: number }[]; restored?: { messages: RunMsg[]; subtasks: Subtask[]; status: RunStatus } }) {
    this.id = opts.id;
    this.team = opts.team;
    this.task = opts.task;
    this.deps = opts.deps;
    this.models = opts.models;
    for (const a of opts.attachments ?? []) {
      if (a.kind === "image" && a.dataUrl) this.attachments.images.push({ type: "image_url", image_url: { url: a.dataUrl } });
      else if (a.kind === "text") this.attachments.text += `\n\nФайл «${a.name}» (${a.path}):\n\`\`\`\n${(a.text ?? "").slice(0, 60000)}\n\`\`\``;
      else this.attachments.text += `\n\nПрикреплён файл «${a.name}»: ${a.path}. Его можно обработать инструментами.`;
    }
    for (const a of this.team.agents) this.agentState[a.id] = "idle";
    if (opts.restored) {
      this.messages = opts.restored.messages;
      this.subtasks = opts.restored.subtasks;
      this.status = opts.restored.status;
      for (const m of this.messages) {
        if (m.cost_rub) {
          this.totalCost += m.cost_rub;
          if (m.agent_id) this.costByAgent[m.agent_id] = (this.costByAgent[m.agent_id] ?? 0) + m.cost_rub;
        }
        if (m.kind === "result") this.finalText = m.content;
      }
    }
  }

  // ───── подписка для интерфейса ─────
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private emit() { for (const fn of this.listeners) fn(); }

  // ───── управление ─────
  pause() {
    if (this.status !== "running") return;
    this.setStatus("paused");
  }
  resume() {
    if (this.status !== "paused") return;
    this.setStatus("running");
    const w = this.pauseWaiters; this.pauseWaiters = [];
    w.forEach((f) => f());
  }
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    for (const s of this.streams) this.deps.cancel(s);
    this.answerResolve?.(null);
    this.planResolve?.(null);
    const w = this.pauseWaiters; this.pauseWaiters = [];
    w.forEach((f) => f());
  }
  answerQuestions(answers: string[]) { this.answerResolve?.(answers); }
  approvePlan(plan: PlanItem[] | null) { this.planResolve?.(plan); }

  /** Сообщение от владельца: во время работы — указание, после — продолжение диалога */
  async sendNote(text: string, to = "all") {
    const note: Note = { to, text };
    const toName = to === "all" ? null : this.agent(to)?.name;
    await this.push({ role: "user", content: text, kind: "note", agent_id: null, meta: JSON.stringify({ to, toName }) });
    if (this.status === "done" || this.status === "stopped" || this.status === "error") {
      await this.followUp(note);
    } else {
      this.notes.push(note);
    }
  }

  // ───── запуск ─────
  async start() {
    try {
      await this.push({ role: "user", content: this.task, kind: "user", agent_id: null, meta: null });
      await this.clarify();
      if (this.team.scheme === "manager") await this.runManager();
      else if (this.team.scheme === "pipeline") await this.runPipeline();
      else await this.runDiscussion();
      this.setStatus("done");
    } catch (e) {
      this.finish(e);
    }
  }

  private finish(e: unknown) {
    for (const a of this.team.agents) this.agentState[a.id] = "idle";
    this.live = {};
    this.activity = {};
    if (e instanceof StopError || this.stopped) {
      this.setStatus("stopped");
    } else {
      this.error = e instanceof Error ? e.message : String(e);
      this.push({ role: "assistant", content: this.error, kind: "system", agent_id: null, meta: null, error: this.error });
      this.setStatus("error");
    }
  }

  // ───── вспомогательное ─────
  agent(id: string) { return this.team.agents.find((a) => a.id === id); }
  get lead(): Agent {
    return this.team.agents.find((a) => a.kind === "manager") ?? this.team.agents[0];
  }
  get critic(): Agent | undefined { return this.team.agents.find((a) => a.kind === "critic"); }
  get workers(): Agent[] {
    const w = this.team.agents.filter((a) => a.kind === "worker");
    return w.length ? w : this.team.agents.filter((a) => a.kind !== "critic");
  }

  modelFor(a: Agent) {
    const providerId = a.providerId || this.models.providerId;
    if (a.model && a.model !== "auto") return { providerId, model: a.model };
    const strong = a.kind === "manager" || a.kind === "critic";
    return { providerId, model: strong ? this.models.strongModel : this.models.cheapModel || this.models.strongModel };
  }

  private setStatus(s: RunStatus) {
    this.status = s;
    this.deps.setStatus(s);
    this.emit();
  }

  private async gate() {
    if (this.stopped) throw new StopError();
    while (this.status === "paused") {
      await new Promise<void>((r) => this.pauseWaiters.push(r));
      if (this.stopped) throw new StopError();
    }
    if (this.team.budgetRub > 0 && this.totalCost >= this.team.budgetRub) {
      throw new Error(`Достигнут лимит бюджета ${this.team.budgetRub} ₽ на задачу`);
    }
  }

  private async push(p: Partial<RunMsg> & Pick<RunMsg, "role" | "content" | "kind" | "agent_id" | "meta">) {
    const m: RunMsg = {
      id: this.deps.uid(), chat_id: this.id, model: null, prompt_tokens: null, completion_tokens: null,
      cost_rub: null, error: null, created_at: this.deps.now(), ...p,
    };
    this.messages = [...this.messages, m];
    this.emit();
    await this.deps.saveMsg(m);
    return m;
  }

  private systemFor(a: Agent) {
    const team = this.team.agents.map((x) => `- ${x.name}: ${x.role}`).join("\n");
    const myNotes = this.notes.filter((n) => n.to === "all" || n.to === a.id).map((n) => `- ${n.text}`).join("\n");
    return [
      a.prompt,
      `Ты — «${a.name}» (${a.role}) в команде «${this.team.name}». Состав команды:\n${team}`,
      "Отвечай на языке задачи владельца. Используй Markdown. Не выдумывай факты.",
      "У тебя есть инструменты: интернет (web_search, web_fetch), run_command (PowerShell на компьютере владельца) и полный набор для файлов (чтение, запись, правка, поиск по имени и тексту, дерево, перемещение, копирование, удаление). Используй их, когда это нужно для задачи: проверяй факты в интернете, сохраняй результаты в файлы, если просят.",
      this.deps.extraSystem?.(),
      "Общая доска команды: board_write — записать важное для других, board_read — прочитать. База знаний владельца: kb_search. Новые важные факты о владельце сохраняй через remember.",
      this.clarifications && `Уточнения владельца:\n${this.clarifications}`,
      myNotes && `Указания владельца, данные по ходу работы (они важнее исходного плана):\n${myNotes}`,
    ].filter(Boolean).join("\n\n");
  }

  /** Один вызов агента. visible — показать ответ в ленте как сообщение. */
  private async ask(a: Agent, user: string, opts: { visible: boolean; kind?: RunMsg["kind"]; from?: string; meta?: string | null; noTools?: boolean }) {
    await this.gate();
    const { providerId, model } = this.modelFor(a);
    if (!model) throw new Error(`Не выбрана модель для «${a.name}». Укажите модели в Настройках.`);
    if (opts.from) { this.flows = [...this.flows.slice(-20), { from: opts.from, to: a.id, at: this.deps.now() }]; }
    this.agentState[a.id] = "thinking";
    this.emit();
    const streamId = this.deps.uid();
    this.streams.add(streamId);
    let text = "";
    let res: LlmResult;
    try {
      res = await this.deps.llm({
        streamId, providerId, model,
        tools: !opts.noTools,
        agentName: a.name,
        messages: [
          { role: "system", content: this.systemFor(a) },
          { role: "user", content: this.withAttachments(user) },
        ],
        onDelta: (d) => {
          text += d;
          this.agentState[a.id] = "writing";
          if (opts.visible) this.live = { ...this.live, [a.id]: text };
          else this.activity = { ...this.activity, [a.id]: "Служебный шаг (план, вопросы, проверка):\n" + text.slice(-1500) };
          this.emit();
        },
        onActivity: (x) => {
          const prev = this.activity[a.id] ?? "";
          const add = x.kind === "reasoning" ? x.text ?? ""
            : x.kind === "tool" ? `\n\n⚙ ${x.name} ${(x.arg ?? "").slice(0, 200)}\n`
            : (x.output ?? "").slice(0, 1200) + "\n";
          this.activity = { ...this.activity, [a.id]: (prev + add).slice(-6000) };
          this.emit();
        },
      });
    } finally {
      this.streams.delete(streamId);
      const rest = { ...this.live };
      delete rest[a.id];
      this.live = rest;
      const act = { ...this.activity };
      delete act[a.id];
      this.activity = act;
      this.agentState[a.id] = "done";
    }
    if (this.stopped) throw new StopError();
    const cost = res.cost ?? 0;
    this.totalCost += cost;
    this.costByAgent[a.id] = (this.costByAgent[a.id] ?? 0) + cost;
    if (opts.visible) {
      await this.push({
        role: "assistant", content: res.text, kind: opts.kind ?? "message", agent_id: a.id, meta: opts.meta ?? null,
        model, prompt_tokens: res.promptTokens, completion_tokens: res.completionTokens, cost_rub: res.cost,
      });
    } else {
      // Скрытый служебный вызов (план, JSON): стоимость всё равно учитываем
      await this.push({
        role: "assistant", content: "", kind: "system", agent_id: a.id, meta: JSON.stringify({ hidden: true }),
        model, prompt_tokens: res.promptTokens, completion_tokens: res.completionTokens, cost_rub: res.cost,
      });
    }
    this.emit();
    return { text: res.text, cost };
  }

  private withAttachments(user: string): string | unknown[] {
    const text = this.attachments.text ? `${user}\n\nВложения владельца:${this.attachments.text}` : user;
    return this.attachments.images.length ? [{ type: "text", text }, ...this.attachments.images] : text;
  }

  private async askJson<T>(a: Agent, user: string): Promise<T | null> {
    const first = await this.ask(a, user + "\n\nОтветь ТОЛЬКО валидным JSON без пояснений.", { visible: false, noTools: true });
    const parsed = extractJson<T>(first.text);
    if (parsed) return parsed;
    const second = await this.ask(a, `${user}\n\nПредыдущий ответ не был валидным JSON:\n${clip(first.text, 1500)}\n\nВерни ТОЛЬКО валидный JSON.`, { visible: false, noTools: true });
    return extractJson<T>(second.text);
  }

  private async setSub(s: Subtask, patch: Partial<Subtask>) {
    Object.assign(s, patch, { updated_at: this.deps.now() });
    this.subtasks = this.subtasks.map((x) => (x.id === s.id ? { ...s } : x));
    this.emit();
    await this.deps.saveSubtask({ ...s });
  }

  private async newSub(idx: number, title: string, assignee: string | null): Promise<Subtask> {
    const s: Subtask = { id: this.deps.uid(), chat_id: this.id, idx, title, assignee, status: "queued", result: null, cost_rub: null, updated_at: this.deps.now() };
    this.subtasks = [...this.subtasks, s];
    this.emit();
    await this.deps.saveSubtask(s);
    return s;
  }

  // ───── уточняющие вопросы ─────
  private async clarify() {
    if (!this.team.askClarify) return;
    const lead = this.lead;
    const r = await this.askJson<{ questions?: Question[] }>(lead,
      `Задача владельца:\n${this.task}\n\nЕсли для качественного результата не хватает важной информации, задай до 3 коротких вопросов ` +
      `с 2–4 вариантами ответа. Если всё ясно — верни пустой список.\nФормат: {"questions":[{"q":"вопрос","options":["вариант 1","вариант 2"]}]}`);
    const qs = (r?.questions ?? []).filter((q) => q?.q).slice(0, 3).map((q) => ({ q: String(q.q), options: (q.options ?? []).map(String).slice(0, 4) }));
    if (!qs.length) return;
    await this.push({ role: "assistant", content: qs.map((q) => q.q).join("\n"), kind: "question", agent_id: lead.id, meta: JSON.stringify(qs) });
    this.pendingQuestions = qs;
    this.setStatus("waiting");
    const answers = await new Promise<string[] | null>((res) => (this.answerResolve = res));
    this.answerResolve = null;
    this.pendingQuestions = null;
    if (!answers || this.stopped) throw new StopError();
    this.clarifications = qs.map((q, i) => `- ${q.q} → ${answers[i] || "(без ответа)"}`).join("\n");
    await this.push({ role: "user", content: this.clarifications, kind: "answer", agent_id: null, meta: null });
    this.setStatus("running");
  }

  // ───── менеджер + исполнители ─────
  private async runManager() {
    const lead = this.lead;
    const workers = this.workers.filter((w) => w.id !== lead.id);
    const pool = workers.length ? workers : [lead];
    const roster = pool.map((w) => `- ${w.name}: ${w.role}`).join("\n");

    const r = await this.askJson<{ subtasks?: Partial<PlanItem>[] }>(lead,
      `Задача владельца:\n${this.task}\n\nИсполнители:\n${roster}\n\nСоставь план: от 2 до 8 подзадач. Для каждой укажи исполнителя (точное имя из списка), ` +
      `подробную инструкцию и номера подзадач (с 0), результаты которых ей нужны. Независимые подзадачи пойдут параллельно.\n` +
      `Формат: {"subtasks":[{"title":"кратко","assignee":"Имя","instructions":"что именно сделать","dependsOn":[]}]}`);
    let plan: PlanItem[] = (r?.subtasks ?? []).filter((s) => s?.title).slice(0, 12).map((s, i) => ({
      title: String(s.title),
      assignee: pool.find((w) => w.name.toLowerCase() === String(s.assignee ?? "").toLowerCase())?.name ?? pool[i % pool.length].name,
      instructions: String(s.instructions ?? s.title),
      dependsOn: (s.dependsOn ?? []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d < i),
    }));
    if (!plan.length) plan = [{ title: "Выполнить задачу", assignee: pool[0].name, instructions: this.task, dependsOn: [] }];

    plan = await this.confirmPlan(lead, plan);

    const subs: Subtask[] = [];
    for (let i = 0; i < plan.length; i++) {
      subs.push(await this.newSub(i, plan[i].title, pool.find((w) => w.name === plan[i].assignee)?.id ?? pool[0].id));
    }

    await this.executePlan(lead, plan, subs, pool);
    await this.review(plan, subs, pool);

    const results = subs.map((s, i) => `### ${i + 1}. ${s.title} (${this.agent(s.assignee ?? "")?.name})\n${clip(s.result ?? "", 8000)}`).join("\n\n");
    const final = await this.ask(lead,
      `Задача владельца:\n${this.task}\n\nРезультаты команды:\n${results}\n\nСобери из этого цельный итоговый результат для владельца. ` +
      `Это финальный ответ: полный, без отсылок «см. выше».`, { visible: true, kind: "result", from: subs[subs.length - 1]?.assignee ?? undefined });
    this.finalText = final.text;
  }

  private async confirmPlan(lead: Agent, plan: PlanItem[]) {
    await this.push({ role: "assistant", content: plan.map((p, i) => `${i + 1}. ${p.title} — ${p.assignee}`).join("\n"), kind: "plan", agent_id: lead.id, meta: JSON.stringify(plan) });
    if (!this.team.planApproval) return plan;
    this.pendingPlan = plan;
    this.setStatus("waiting");
    const approved = await new Promise<PlanItem[] | null>((res) => (this.planResolve = res));
    this.planResolve = null;
    this.pendingPlan = null;
    if (!approved || this.stopped) throw new StopError();
    this.setStatus("running");
    return approved;
  }

  private async runSub(plan: PlanItem[], subs: Subtask[], i: number, pool: Agent[], fix?: string) {
    const s = subs[i];
    const w = this.agent(s.assignee ?? "") ?? pool[0];
    const deps = plan[i].dependsOn.map((d) => `### ${subs[d].title} (${this.agent(subs[d].assignee ?? "")?.name})\n${clip(subs[d].result ?? "")}`).join("\n\n");
    await this.setSub(s, { status: "running" });
    const prompt = [
      `Общая задача владельца:\n${this.task}`,
      `Твоя подзадача: ${plan[i].title}\n${plan[i].instructions}`,
      deps && `Результаты, на которые ты опираешься:\n${deps}`,
      fix && `Критик вернул работу на доработку:\n${fix}\n\nТвой прошлый вариант:\n${clip(s.result ?? "")}\n\nИсправь и верни полный новый вариант.`,
    ].filter(Boolean).join("\n\n");
    const before = this.costByAgent[w.id] ?? 0;
    try {
      const res = await this.ask(w, prompt, { visible: true, kind: "message", from: this.lead.id, meta: JSON.stringify({ subtask: s.id, title: plan[i].title }) });
      await this.setSub(s, { status: "done", result: res.text, cost_rub: (s.cost_rub ?? 0) + ((this.costByAgent[w.id] ?? 0) - before) });
    } catch (e) {
      await this.setSub(s, { status: "failed" });
      throw e;
    }
  }

  /** Подзадачи с учётом зависимостей, не больше team.parallel одновременно */
  private async executePlan(_lead: Agent, plan: PlanItem[], subs: Subtask[], pool: Agent[]) {
    const limit = Math.max(1, this.team.parallel || 1);
    const done = new Set<number>();
    const started = new Set<number>();
    const running = new Map<number, Promise<number>>();
    while (done.size < plan.length) {
      for (let i = 0; i < plan.length && running.size < limit; i++) {
        if (started.has(i) || !plan[i].dependsOn.every((d) => done.has(d))) continue;
        started.add(i);
        running.set(i, this.runSub(plan, subs, i, pool).then(() => i));
      }
      if (!running.size) throw new Error("План содержит циклические зависимости");
      const finished = await Promise.race(running.values());
      running.delete(finished);
      done.add(finished);
    }
  }

  private async review(plan: PlanItem[], subs: Subtask[], pool: Agent[]) {
    const critic = this.critic;
    if (this.team.quality !== "critic" || !critic) return;
    const results = subs.map((s, i) => `[${i}] ${s.title}\n${clip(s.result ?? "", 4000)}`).join("\n\n");
    for (const s of subs) await this.setSub(s, { status: "review" });
    const r = await this.askJson<{ approved?: boolean; summary?: string; issues?: { subtask: number; comment: string }[] }>(critic,
      `Задача владельца:\n${this.task}\n\nРезультаты подзадач:\n${results}\n\nПроверь качество. Верни подзадачи, которые надо исправить, с конкретным комментарием.\n` +
      `Формат: {"approved":true|false,"summary":"общий вывод","issues":[{"subtask":0,"comment":"что исправить"}]}`);
    const issues = (r?.issues ?? []).filter((x) => Number.isInteger(x?.subtask) && subs[x.subtask]);
    await this.push({
      role: "assistant", kind: "review", agent_id: critic.id, meta: JSON.stringify(issues),
      content: (r?.summary ?? (issues.length ? "Есть замечания" : "Замечаний нет")) +
        (issues.length ? "\n\n" + issues.map((x) => `- **${subs[x.subtask].title}:** ${x.comment}`).join("\n") : ""),
    });
    for (const s of subs) if (s.status === "review") await this.setSub(s, { status: "done" });
    for (const x of issues) await this.runSub(plan, subs, x.subtask, pool, x.comment);
  }

  // ───── конвейер ─────
  private async runPipeline() {
    const chain = this.team.agents.filter((a) => a.kind !== "critic");
    const subs: Subtask[] = [];
    for (let i = 0; i < chain.length; i++) subs.push(await this.newSub(i, `${chain[i].name}: ${chain[i].role}`, chain[i].id));
    let prev = "";
    const critic = this.team.quality === "critic" ? this.critic : undefined;
    for (let i = 0; i < chain.length; i++) {
      const a = chain[i];
      await this.setSub(subs[i], { status: "running" });
      const res = await this.ask(a,
        `Задача владельца:\n${this.task}\n\n` +
        (prev ? `Результат предыдущего этапа (${chain[i - 1].name}):\n${clip(prev, 10000)}\n\nСделай свою часть работы и верни полный обновлённый результат.` : "Ты первый в цепочке. Сделай свою часть работы."),
        { visible: true, from: i ? chain[i - 1].id : undefined, kind: i === chain.length - 1 && !critic ? "result" : "message" });
      await this.setSub(subs[i], { status: "done", result: res.text, cost_rub: res.cost });
      prev = res.text;
    }
    if (critic) {
      const r = await this.askJson<{ approved?: boolean; comment?: string }>(critic,
        `Задача владельца:\n${this.task}\n\nИтог конвейера:\n${clip(prev, 10000)}\n\nПроверь. Формат: {"approved":true|false,"comment":"что исправить"}`);
      await this.push({ role: "assistant", kind: "review", agent_id: critic.id, meta: null, content: r?.approved === false ? r.comment ?? "Нужна доработка" : "Замечаний нет" });
      const last = chain[chain.length - 1];
      if (r?.approved === false) {
        const fix = await this.ask(last, `Задача:\n${this.task}\n\nТвой результат:\n${clip(prev, 10000)}\n\nЗамечания критика:\n${r.comment}\n\nИсправь и верни полный финальный вариант.`,
          { visible: true, kind: "result", from: critic.id });
        prev = fix.text;
      } else {
        await this.push({ role: "assistant", kind: "result", agent_id: last.id, meta: null, content: prev });
      }
    }
    this.finalText = prev;
  }

  // ───── дискуссия ─────
  private async runDiscussion() {
    const lead = this.lead;
    const speakers = this.team.agents.filter((a) => a.kind === "worker");
    const people = speakers.length ? speakers : this.team.agents.filter((a) => a.id !== lead.id);
    const transcript: string[] = [];
    const rounds = Math.max(1, Math.min(5, this.team.rounds || 2));
    for (let r = 0; r < rounds; r++) {
      const sub = await this.newSub(r, `Раунд ${r + 1}`, null);
      await this.setSub(sub, { status: "running" });
      for (const a of people) {
        const res = await this.ask(a,
          `Тема обсуждения от владельца:\n${this.task}\n\n` +
          (transcript.length ? `Обсуждение до тебя:\n${clip(transcript.join("\n\n"), 12000)}\n\n` : "") +
          `Раунд ${r + 1} из ${rounds}. Выскажись по существу (до 200 слов), отвечай на аргументы других.`,
          { visible: true, from: transcript.length ? people[(people.indexOf(a) + people.length - 1) % people.length].id : lead.id });
        transcript.push(`**${a.name}:** ${res.text}`);
      }
      await this.setSub(sub, { status: "done" });
    }
    const fin = await this.ask(lead,
      `Тема:\n${this.task}\n\nПолная дискуссия:\n${clip(transcript.join("\n\n"), 20000)}\n\nПодведи итог: ключевые позиции, где согласие, где спор, и твоя рекомендация.`,
      { visible: true, kind: "result", from: people[people.length - 1]?.id });
    this.finalText = fin.text;
  }

  // ───── продолжение после завершения ─────
  private async followUp(note: Note) {
    this.stopped = false;
    this.error = null;
    this.setStatus("running");
    try {
      const a = note.to !== "all" ? this.agent(note.to) ?? this.lead : this.lead;
      const history = this.messages.filter((m) => m.content && (m.kind === "result" || m.kind === "note" || m.kind === "user"))
        .slice(-10).map((m) => `${m.role === "user" ? "Владелец" : this.agent(m.agent_id ?? "")?.name ?? "Команда"}: ${clip(m.content, 6000)}`).join("\n\n");
      await this.ask(a, `Исходная задача:\n${this.task}\n\nХод работы и итоги:\n${history}\n\nНовое сообщение владельца:\n${note.text}\n\nОтветь или доработай результат. Если меняешь результат — верни его полностью.`,
        { visible: true, kind: "result" });
      this.setStatus("done");
    } catch (e) {
      this.finish(e);
    }
  }
}

export type SubtaskStatusLabel = Record<SubtaskStatus, string>;
