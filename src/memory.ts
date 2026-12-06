/** Долгосрочная память, база знаний (полнотекстовый поиск SQLite FTS5) и общая доска команды. */
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import { uid } from "./api";

let dbp: Promise<Database> | null = null;
const db = () => (dbp ??= Database.load("sqlite:vladoneteam.db"));

export interface Memory { id: string; text: string; source: string | null; created_at: number }
export interface KbDoc { id: string; name: string; path: string | null; chars: number; chunks: number; created_at: number }

// ───── память ─────
let cache: Memory[] = [];
const listeners = new Set<() => void>();
export const onMemoryChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const changed = () => listeners.forEach((f) => f());

export const memory = {
  async list(): Promise<Memory[]> {
    cache = await (await db()).select<Memory[]>("SELECT * FROM memories ORDER BY created_at DESC");
    return cache;
  },
  async add(text: string, source: string | null = null) {
    const t = text.trim();
    if (!t) return "Пустой факт";
    if (cache.some((m) => m.text.toLowerCase() === t.toLowerCase())) return "Уже помню";
    await (await db()).execute("INSERT INTO memories (id, text, source, created_at) VALUES ($1,$2,$3,$4)", [uid(), t.slice(0, 1000), source, Date.now()]);
    await memory.list();
    changed();
    return "Запомнил: " + t;
  },
  async update(id: string, text: string) {
    await (await db()).execute("UPDATE memories SET text=$1 WHERE id=$2", [text, id]);
    await memory.list(); changed();
  },
  async remove(id: string) {
    await (await db()).execute("DELETE FROM memories WHERE id=$1", [id]);
    await memory.list(); changed();
  },
  /** Блок для системного промпта */
  prompt() {
    if (!cache.length) return "";
    return "Что ты знаешь о владельце и его проектах (долгосрочная память):\n" + cache.slice(0, 80).map((m) => `- ${m.text}`).join("\n");
  },
};

// ───── база знаний ─────
function chunk(text: string, size = 1400, overlap = 200) {
  const clean = text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  const out: string[] = [];
  let i = 0;
  while (i < clean.length) {
    let end = Math.min(clean.length, i + size);
    if (end < clean.length) {
      const para = clean.lastIndexOf("\n\n", end);
      const dot = clean.lastIndexOf(". ", end);
      const cut = Math.max(para, dot);
      if (cut > i + size / 2) end = cut + 1;
    }
    out.push(clean.slice(i, end).trim());
    if (end >= clean.length) break;
    i = Math.max(end - overlap, i + 1);
  }
  return out.filter(Boolean);
}

/** Запрос FTS5: каждое слово как префикс, через OR */
export function ftsQuery(q: string) {
  const words = q.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  // Простое отсечение окончаний: «таормина» найдёт «таормине», «рынки» — «рынок»
  const stem = (w: string) => (/^\p{N}+$/u.test(w) ? w : w.length >= 7 ? w.slice(0, -2) : w.length >= 5 ? w.slice(0, -1) : w);
  return [...new Set(words.map(stem))].slice(0, 12).map((w) => `"${w.replace(/"/g, "")}"*`).join(" OR ");
}

export const kb = {
  async docs(): Promise<KbDoc[]> {
    return (await db()).select<KbDoc[]>("SELECT * FROM kb_docs ORDER BY created_at DESC");
  },
  async addFile(path: string) {
    const text = await invoke<string>("extract_text", { path });
    const name = path.split(/[\\/]/).pop() ?? path;
    return kb.addText(name, text, path);
  },
  async addText(name: string, text: string, path: string | null = null) {
    if (!text.trim()) throw new Error(`В «${name}» не найден текст`);
    const d = await db();
    const id = uid();
    const parts = chunk(text);
    for (const p of parts) await d.execute("INSERT INTO kb_chunks (doc_id, name, content) VALUES ($1,$2,$3)", [id, name, p]);
    await d.execute("INSERT INTO kb_docs (id, name, path, chars, chunks, created_at) VALUES ($1,$2,$3,$4,$5,$6)", [id, name, path, text.length, parts.length, Date.now()]);
    return { id, chunks: parts.length };
  },
  async remove(id: string) {
    const d = await db();
    await d.execute("DELETE FROM kb_chunks WHERE doc_id=$1", [id]);
    await d.execute("DELETE FROM kb_docs WHERE id=$1", [id]);
  },
  async search(q: string, limit = 6): Promise<{ name: string; content: string }[]> {
    const fq = ftsQuery(q);
    if (!fq) return [];
    return (await db()).select<{ name: string; content: string }[]>(
      "SELECT name, content FROM kb_chunks WHERE kb_chunks MATCH $1 ORDER BY bm25(kb_chunks) LIMIT $2", [fq, limit]);
  },
  async count() {
    const r = await (await db()).select<{ n: number }[]>("SELECT COUNT(*) AS n FROM kb_docs");
    return r[0]?.n ?? 0;
  },
};

// ───── общая доска команды ─────
export const board = {
  async write(chatId: string, author: string, text: string) {
    await (await db()).execute("INSERT INTO board (id, chat_id, author, text, created_at) VALUES ($1,$2,$3,$4,$5)", [uid(), chatId, author, text, Date.now()]);
  },
  async read(chatId: string) {
    return (await db()).select<{ author: string; text: string; created_at: number }[]>(
      "SELECT author, text, created_at FROM board WHERE chat_id=$1 ORDER BY created_at", [chatId]);
  },
};
