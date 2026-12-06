/** Инструменты агентов и цикл «модель → вызов инструмента → модель». */
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { api, uid, type StreamEvent } from "./api";
import { board, kb, memory } from "./memory";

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
  fn("list_files", "Список файлов и папок (один уровень).", { path: "папка; пусто — рабочая папка" }, []),
  fn("read_lines", "Прочитать часть файла по номерам строк (с нумерацией). Для больших файлов.", { path: "путь", from: "первая строка, с 1", to: "последняя строка" }, ["path"]),
  fn("edit_file", "Точечная правка: заменить фрагмент текста в файле на новый. Фрагмент old должен совпадать точно.", { path: "путь", old: "точный фрагмент, который заменить", new: "новый текст", all: "\"true\" — заменить все вхождения" }, ["path", "old", "new"]),
  fn("append_file", "Дописать текст в конец файла (создаст файл, если его нет).", { path: "путь", content: "текст" }),
  fn("make_dir", "Создать папку (с вложенными).", { path: "путь к папке" }),
  fn("move_path", "Переместить или переименовать файл или папку.", { path: "откуда", to: "куда" }),
  fn("copy_path", "Скопировать файл или папку.", { path: "откуда", to: "куда" }),
  fn("delete_path", "Удалить файл или папку целиком. Необратимо.", { path: "путь" }),
  fn("file_info", "Сведения о файле или папке: тип, размер, дата изменения.", { path: "путь" }),
  fn("tree", "Дерево папки с вложенными папками.", { path: "папка; пусто — рабочая", depth: "глубина, по умолчанию 3" }, []),
  fn("find_files", "Найти файлы по имени с шаблоном (* и ?), рекурсивно.", { pattern: "например *.docx или отчёт*", path: "где искать; пусто — рабочая папка" }, ["pattern"]),
  fn("grep_files", "Найти текст внутри файлов рекурсивно; показывает файл, строку и фрагмент.", { query: "что искать", pattern: "фильтр имён, например *.md", path: "где искать" }, ["query"]),
  fn("open_in_explorer", "Открыть файл или папку у пользователя (Проводник или программа по умолчанию).", { path: "путь" }),
];

const MEMORY_DEFS = [
  fn("remember", "Запомнить надолго важный факт о владельце, его предпочтениях или проектах (одно короткое утверждение). Используй, когда владелец сообщает что-то, что пригодится в будущих задачах.", { fact: "факт одним предложением" }),
  fn("kb_search", "Поиск по базе знаний владельца (загруженные им документы). Возвращает подходящие фрагменты с названием документа.", { query: "ключевые слова" }),
];
const BOARD_DEFS = [
  fn("board_write", "Записать заметку на общую доску команды: важные находки, решения, договорённости, которые должны видеть другие агенты.", { text: "заметка" }),
  fn("board_read", "Прочитать общую доску команды.", {}, []),
];

export interface ToolRunCtx { runId?: string; agentName?: string }

const DANGER = new Set(["run_command", "write_file", "edit_file", "append_file", "move_path", "delete_path"]);
const FS_OPS: Record<string, string> = {
  read_lines: "read_lines", edit_file: "edit", append_file: "append", make_dir: "mkdir", move_path: "move", copy_path: "copy",
  delete_path: "delete", file_info: "info", tree: "tree", find_files: "find", grep_files: "grep", open_in_explorer: "open",
};

async function execTool(name: string, rawArgs: string, ctx: ToolRunCtx = {}): Promise<string> {
  let a: Record<string, string> = {};
  try { a = rawArgs ? JSON.parse(rawArgs) : {}; } catch { return "Ошибка: аргументы не являются JSON"; }
  const wd = toolCtx.workdir;
  if (toolCtx.mode === "ask" && DANGER.has(name)) {
    const titles: Record<string, string> = {
      run_command: "Выполнить команду?", write_file: "Записать файл?", edit_file: "Изменить файл?", append_file: "Дописать в файл?",
      move_path: "Переместить?", delete_path: "Удалить безвозвратно?",
    };
    const detail = name === "run_command" ? a.command
      : name === "edit_file" ? `${a.path}\n\n− ${(a.old ?? "").slice(0, 700)}\n+ ${(a.new ?? "").slice(0, 700)}`
      : name === "move_path" ? `${a.path}\n→ ${a.to}`
      : `${a.path}\n\n${(a.content ?? "").slice(0, 1500)}`;
    const ok = await askUser(titles[name] ?? name, detail ?? "");
    if (!ok) return "Пользователь запретил это действие. Предложи другой путь или спроси его.";
  }
  try {
    switch (name) {
      case "remember": return await memory.add(a.fact ?? "", ctx.agentName ?? "агент");
      case "kb_search": {
        const hits = await kb.search(a.query ?? "");
        return hits.length ? hits.map((h) => `### ${h.name}\n${h.content}`).join("\n\n") : "В базе знаний ничего не найдено";
      }
      case "board_write":
        if (!ctx.runId) return "Доска есть только у команды";
        await board.write(ctx.runId, ctx.agentName ?? "агент", a.text ?? "");
        return "Записано на доску";
      case "board_read": {
        if (!ctx.runId) return "Доска есть только у команды";
        const notes = await board.read(ctx.runId);
        return notes.length ? notes.map((n) => `- ${n.author}: ${n.text}`).join("\n") : "Доска пуста";
      }
      case "web_search": return await invoke<string>("web_search", { query: a.query ?? "" });
      case "web_fetch": return await invoke<string>("web_fetch", { url: a.url ?? "" });
      case "run_command": return await invoke<string>("run_command", { command: a.command ?? "", workdir: wd });
      case "read_file": return await invoke<string>("fs_read", { path: a.path ?? "", workdir: wd });
      case "write_file": return await invoke<string>("fs_write", { path: a.path ?? "", content: a.content ?? "", workdir: wd });
      case "list_files": return await invoke<string>("fs_list", { path: a.path ?? "", workdir: wd });
      default:
        if (FS_OPS[name]) {
          const args: Record<string, unknown> = { ...a };
          if (name === "edit_file") args.all = a.all === "true" || (a.all as unknown) === true;
          if (!args.path) args.path = "";
          return await invoke<string>("fs_op", { op: FS_OPS[name], args, workdir: wd });
        }
        return `Неизвестный инструмент ${name}`;
    }
  } catch (e) {
    return `Ошибка: ${String(e)}`;
  }
}

function toolLine(name: string, rawArgs: string) {
  let a: Record<string, string> = {};
  try { a = JSON.parse(rawArgs || "{}"); } catch { /* */ }
  const arg = a.query ?? a.url ?? a.command ?? a.pattern ?? a.path ?? a.fact ?? a.text ?? "";
  const label: Record<string, string> = {
    web_search: "Поиск", web_fetch: "Читаю", run_command: "Команда", read_file: "Читаю файл", write_file: "Записываю файл", list_files: "Смотрю папку",
    read_lines: "Читаю строки", edit_file: "Правлю файл", append_file: "Дописываю", make_dir: "Создаю папку", move_path: "Перемещаю",
    remember: "Запоминаю", kb_search: "Ищу в базе знаний", board_write: "Пишу на доску", board_read: "Читаю доску",
    copy_path: "Копирую", delete_path: "Удаляю", file_info: "Сведения", tree: "Дерево папки", find_files: "Ищу файлы", grep_files: "Ищу в файлах", open_in_explorer: "Открываю",
  };
  return `\n\n> ⚙ **${label[name] ?? name}:** \`${String(arg).replace(/`/g, "'").slice(0, 160)}\`\n\n`;
}

// ───── цикл агента ─────
const current = new Map<string, { step: string; cancelled: boolean }>();
export function cancelLoop(baseId: string) {
  const c = current.get(baseId);
  if (c) { c.cancelled = true; api.cancel(c.step); }
}

export type Activity = { kind: "reasoning"; text: string } | { kind: "tool"; name: string; arg: string } | { kind: "toolResult"; name: string; output: string };

export interface LoopResult { text: string; promptTokens: number | null; completionTokens: number | null; cost: number | null }

export async function agentLoop(o: {
  streamId: string; providerId: string; model: string; messages: unknown[]; onDelta: (t: string) => void; useTools?: boolean; maxSteps?: number;
  /** Живой поток работы: размышления модели и вывод инструментов (не попадает в ответ) */
  onActivity?: (a: Activity) => void;
  ctx?: ToolRunCtx;
}): Promise<LoopResult> {
  const msgs = [...o.messages];
  const state = { step: "", cancelled: false };
  current.set(o.streamId, state);
  let text = "";
  const total = { p: 0, c: 0, cost: 0, any: false };
  let tools: unknown[] | null = o.useTools === false ? null : [...TOOL_DEFS, ...MEMORY_DEFS, ...(o.ctx?.runId ? BOARD_DEFS : [])];
  try {
    for (let step = 0; step < (o.maxSteps ?? 12); step++) {
      state.step = `${o.streamId}:${step}`;
      let stepText = "";
      let calls: { id: string; function: { name: string; arguments: string } }[] = [];
      let err: string | null = null;
      const onEv = (e: StreamEvent) => {
        if (e.type === "delta") { stepText += e.text; text += e.text; o.onDelta(e.text); }
        else if (e.type === "reasoning") o.onActivity?.({ kind: "reasoning", text: e.text });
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
        o.onActivity?.({ kind: "tool", name: c.function.name, arg: c.function.arguments });
        const out = await execTool(c.function.name, c.function.arguments, o.ctx);
        o.onActivity?.({ kind: "toolResult", name: c.function.name, output: out });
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

/** Накопитель живого потока для отображения */
export function activityText(prev: string, a: Activity) {
  if (a.kind === "reasoning") return prev + a.text;
  if (a.kind === "tool") return prev + `\n\n⚙ ${a.name} ${a.arg.slice(0, 200)}\n`;
  const out = a.output.length > 1200 ? a.output.slice(0, 1200) + "\n…" : a.output;
  return prev + out + "\n";
}
