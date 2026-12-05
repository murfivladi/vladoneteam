/** Инструменты агентов и цикл «модель → вызов инструмента → модель». */
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { api, uid, type StreamEvent } from "./api";

export type ToolsMode = "ask" | "auto";

export interface Attachment {
  kind: "image" | "text" | "file";
  name: string;
  path: string;
  dataUrl?: string;
  text?: string;
  size?: number;
}

/** Общие настройки инструментов (заполняет App) */
export const toolCtx = {
  workdir: "",
  mode: "ask" as ToolsMode,
};

// ───── подтверждения опасных действий ─────
export interface ConfirmReq { id: string; title: string; detail: string; resolve: (ok: boolean) => void }
let queue: ConfirmReq[] = [];
const confirmListeners = new Set<() => void>();
export const confirmQueue = () => queue;
export function onConfirmChange(fn: () => void) { confirmListeners.add(fn); return () => { confirmListeners.delete(fn); }; }
function askUser(title: string, detail: string) {
  return new Promise<boolean>((resolve) => {
    const req: ConfirmReq = {
      id: uid(), title, detail,
      resolve: (ok) => { queue = queue.filter((q) => q !== req); confirmListeners.forEach((f) => f()); resolve(ok); },
    };
    queue = [...queue, req];
    confirmListeners.forEach((f) => f());
  });
}

// ───── описание инструментов для модели ─────
const fn = (name: string, description: string, props: Record<string, string>, required = Object.keys(props)) => ({
  type: "function",
  function: {
    name, description,
    parameters: { type: "object", properties: Object.fromEntries(Object.entries(props).map(([k, d]) => [k, { type: "string", description: d }])), required },
  },
});

export const TOOL_DEFS = [
  fn("web_search", "Поиск в интернете. Возвращает список результатов: заголовок, ссылка, фрагмент.", { query: "поисковый запрос" }),
  fn("web_fetch", "Загрузить страницу по ссылке и получить её текст.", { url: "адрес http(s)" }),
  fn("run_command", "Выполнить команду PowerShell на компьютере пользователя в рабочей папке. Для скриптов, программ, git, установки пакетов.", { command: "команда PowerShell" }),
  fn("read_file", "Прочитать текстовый файл. Путь относительный (от рабочей папки) или абсолютный.", { path: "путь к файлу" }),
  fn("write_file", "Создать или перезаписать текстовый файл целиком.", { path: "путь к файлу", content: "полное содержимое" }),
  fn("list_files", "Список файлов и папок.", { path: "папка; пусто — рабочая папка" }, []),
];

const DANGER = new Set(["run_command", "write_file"]);

async function execTool(name: string, rawArgs: string): Promise<string> {
  let a: Record<string, string> = {};
  try { a = rawArgs ? JSON.parse(rawArgs) : {}; } catch { return "Ошибка: аргументы не являются JSON"; }
  const wd = toolCtx.workdir;
  if (toolCtx.mode === "ask" && DANGER.has(name)) {
    const detail = name === "run_command" ? a.command : `${a.path}\n\n${(a.content ?? "").slice(0, 1500)}`;
    const ok = await askUser(name === "run_command" ? "Выполнить команду?" : "Записать файл?", detail ?? "");
    if (!ok) return "Пользователь запретил это действие. Предложи другой путь или спроси его.";
  }
  try {
    switch (name) {
      case "web_search": return await invoke<string>("web_search", { query: a.query ?? "" });
      case "web_fetch": return await invoke<string>("web_fetch", { url: a.url ?? "" });
      case "run_command": return await invoke<string>("run_command", { command: a.command ?? "", workdir: wd });
      case "read_file": return await invoke<string>("fs_read", { path: a.path ?? "", workdir: wd });
      case "write_file": return await invoke<string>("fs_write", { path: a.path ?? "", content: a.content ?? "", workdir: wd });
      case "list_files": return await invoke<string>("fs_list", { path: a.path ?? "", workdir: wd });
      default: return `Неизвестный инструмент ${name}`;
    }
  } catch (e) {
    return `Ошибка: ${String(e)}`;
  }
}

function toolLine(name: string, rawArgs: string) {
  let a: Record<string, string> = {};
  try { a = JSON.parse(rawArgs || "{}"); } catch { /* */ }
  const arg = a.query ?? a.url ?? a.command ?? a.path ?? "";
  const label: Record<string, string> = { web_search: "Поиск", web_fetch: "Читаю", run_command: "Команда", read_file: "Читаю файл", write_file: "Записываю файл", list_files: "Смотрю папку" };
  return `\n\n> ⚙ **${label[name] ?? name}:** \`${String(arg).replace(/`/g, "'").slice(0, 160)}\`\n\n`;
}

// ───── цикл агента ─────
const current = new Map<string, { step: string; cancelled: boolean }>();
export function cancelLoop(baseId: string) {
  const c = current.get(baseId);
  if (c) { c.cancelled = true; api.cancel(c.step); }
}

export interface LoopResult { text: string; promptTokens: number | null; completionTokens: number | null; cost: number | null }

export async function agentLoop(o: {
  streamId: string; providerId: string; model: string; messages: unknown[]; onDelta: (t: string) => void; useTools?: boolean; maxSteps?: number;
}): Promise<LoopResult> {
  const msgs = [...o.messages];
  const state = { step: "", cancelled: false };
  current.set(o.streamId, state);
  let text = "";
  const total = { p: 0, c: 0, cost: 0, any: false };
  let tools: unknown[] | null = o.useTools === false ? null : TOOL_DEFS;
  try {
    for (let step = 0; step < (o.maxSteps ?? 12); step++) {
      state.step = `${o.streamId}:${step}`;
      let stepText = "";
      let calls: { id: string; function: { name: string; arguments: string } }[] = [];
      let err: string | null = null;
      const onEv = (e: StreamEvent) => {
        if (e.type === "delta") { stepText += e.text; text += e.text; o.onDelta(e.text); }
        else if (e.type === "usage") { total.any = true; total.p += e.promptTokens; total.c += e.completionTokens; total.cost += e.costRub ?? 0; }
        else if (e.type === "toolCalls") calls = e.calls as typeof calls;
        else if (e.type === "error") err = e.message;
      };
      try {
        await api.stream(state.step, o.providerId, o.model, msgs, onEv, tools);
      } catch (e) {
        err = err ?? String(e);
      }
      if (err) {
        // Модель не умеет вызывать инструменты — повторяем без них
        if (tools && step === 0 && !stepText && /tool|function/i.test(err)) { tools = null; step--; continue; }
        throw new Error(err);
      }
      if (state.cancelled || !calls.length) break;
      msgs.push({ role: "assistant", content: stepText || null, tool_calls: calls.map((c) => ({ id: c.id || uid(), type: "function", function: c.function })) });
      const sent = msgs[msgs.length - 1] as { tool_calls: { id: string }[] };
      for (let i = 0; i < calls.length; i++) {
        const c = calls[i];
        const line = toolLine(c.function.name, c.function.arguments);
        text += line; o.onDelta(line);
        const out = await execTool(c.function.name, c.function.arguments);
        if (state.cancelled) break;
        msgs.push({ role: "tool", tool_call_id: sent.tool_calls[i].id, content: out });
      }
      if (state.cancelled) break;
    }
  } finally {
    current.delete(o.streamId);
  }
  return { text, promptTokens: total.any ? total.p : null, completionTokens: total.any ? total.c : null, cost: total.any ? total.cost : null };
}

// ───── вложения ─────
export async function pickAttachments(): Promise<Attachment[]> {
  const paths = await open({ multiple: true });
  if (!paths) return [];
  const list = Array.isArray(paths) ? paths : [paths];
  const out: Attachment[] = [];
  for (const p of list) out.push(await invoke<Attachment>("read_attachment", { path: p }));
  return out;
}

export async function readDropped(paths: string[]) {
  const out: Attachment[] = [];
  for (const p of paths) { try { out.push(await invoke<Attachment>("read_attachment", { path: p })); } catch { /* пропускаем папки */ } }
  return out;
}

/** Текстовая часть вложений (вставляется в задачу) */
export function attachmentsText(atts: Attachment[]) {
  return atts.filter((a) => a.kind !== "image").map((a) =>
    a.kind === "text"
      ? `\n\nФайл «${a.name}» (${a.path}):\n\`\`\`\n${(a.text ?? "").slice(0, 60000)}\n\`\`\``
      : `\n\nПрикреплён файл «${a.name}»: ${a.path} (${a.size ?? 0} байт). Его можно обработать инструментами run_command / read_file.`,
  ).join("");
}

export function imageParts(atts: Attachment[]) {
  return atts.filter((a) => a.kind === "image" && a.dataUrl).map((a) => ({ type: "image_url", image_url: { url: a.dataUrl } }));
}

/** Содержимое пользовательского сообщения: строка или части с картинками */
export function userContent(text: string, atts: Attachment[]): string | unknown[] {
  const full = text + attachmentsText(atts);
  const imgs = imageParts(atts);
  return imgs.length ? [{ type: "text", text: full }, ...imgs] : full;
}
