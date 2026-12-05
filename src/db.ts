import Database from "@tauri-apps/plugin-sql";

let dbp: Promise<Database> | null = null;
function db() {
  if (!dbp) dbp = Database.load("sqlite:vladoneteam.db");
  return dbp;
}

export interface Chat {
  id: string;
  title: string;
  provider_id: string;
  model: string;
  created_at: number;
  updated_at: number;
  cost?: number | null;
  status?: string | null;
  team_json?: string | null;
}

export interface Msg {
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
  meta?: string | null;
}

export const store = {
  async listChats(): Promise<Chat[]> {
    return (await db()).select<Chat[]>(
      `SELECT c.*, (SELECT SUM(cost_rub) FROM messages m WHERE m.chat_id = c.id) AS cost
       FROM chats c ORDER BY updated_at DESC LIMIT 300`,
    );
  },
  async getChat(id: string): Promise<Chat | null> {
    const rows = await (await db()).select<Chat[]>("SELECT * FROM chats WHERE id = $1", [id]);
    return rows[0] ?? null;
  },
  async createChat(c: Chat) {
    await (await db()).execute(
      "INSERT INTO chats (id, title, provider_id, model, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6)",
      [c.id, c.title, c.provider_id, c.model, c.created_at, c.updated_at],
    );
  },
  async updateChatModel(id: string, providerId: string, model: string) {
    await (await db()).execute("UPDATE chats SET provider_id=$1, model=$2 WHERE id=$3", [providerId, model, id]);
  },
  async touchChat(id: string) {
    await (await db()).execute("UPDATE chats SET updated_at=$1 WHERE id=$2", [Date.now(), id]);
  },
  async deleteChat(id: string) {
    const d = await db();
    await d.execute("DELETE FROM messages WHERE chat_id=$1", [id]);
    await d.execute("DELETE FROM chats WHERE id=$1", [id]);
  },
  async deleteSubtasks(chatId: string) {
    await (await db()).execute("DELETE FROM subtasks WHERE chat_id=$1", [chatId]);
  },
  async messages(chatId: string): Promise<Msg[]> {
    return (await db()).select<Msg[]>("SELECT * FROM messages WHERE chat_id=$1 ORDER BY created_at ASC", [chatId]);
  },
  async addMessage(m: Msg) {
    await (await db()).execute(
      `INSERT INTO messages (id, chat_id, role, content, model, prompt_tokens, completion_tokens, cost_rub, error, created_at, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [m.id, m.chat_id, m.role, m.content, m.model, m.prompt_tokens, m.completion_tokens, m.cost_rub, m.error, m.created_at, m.meta ?? null],
    );
  },
  async spentSince(ts: number): Promise<number> {
    const rows = await (await db()).select<{ s: number | null }[]>(
      "SELECT SUM(cost_rub) AS s FROM messages WHERE created_at >= $1",
      [ts],
    );
    return rows[0]?.s ?? 0;
  },
  async getSettings(): Promise<Record<string, string>> {
    const rows = await (await db()).select<{ key: string; value: string }[]>("SELECT key, value FROM settings");
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  },
  async setSetting(key: string, value: string) {
    await (await db()).execute(
      "INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      [key, value],
    );
  },
};
