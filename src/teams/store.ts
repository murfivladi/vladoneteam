import Database from "@tauri-apps/plugin-sql";
import { builtinTeams } from "./templates";
import type { RunMsg, Subtask, Team } from "./types";

let dbp: Promise<Database> | null = null;
const db = () => (dbp ??= Database.load("sqlite:vladoneteam.db"));

export const teamStore = {
  /** Свои команды + шаблоны, которые пользователь ещё не переопределил */
  async list(): Promise<Team[]> {
    const rows = await (await db()).select<{ data: string }[]>("SELECT data FROM teams ORDER BY updated_at DESC");
    const own = rows.map((r) => JSON.parse(r.data) as Team);
    const ids = new Set(own.map((t) => t.id));
    return [...own, ...builtinTeams().filter((t) => !ids.has(t.id))];
  },
  async save(t: Team) {
    await (await db()).execute(
      "INSERT INTO teams (id, data, updated_at) VALUES ($1,$2,$3) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
      [t.id, JSON.stringify({ ...t, builtin: false }), Date.now()],
    );
  },
  async remove(id: string) {
    await (await db()).execute("DELETE FROM teams WHERE id=$1", [id]);
  },
};

export const runStore = {
  async createRun(id: string, title: string, team: Team, providerId: string) {
    const now = Date.now();
    await (await db()).execute(
      "INSERT INTO chats (id, title, provider_id, model, created_at, updated_at, team_json, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [id, title, providerId, "team:" + team.name, now, now, JSON.stringify(team), "running"],
    );
  },
  async setStatus(id: string, status: string) {
    await (await db()).execute("UPDATE chats SET status=$1, updated_at=$2 WHERE id=$3", [status, Date.now(), id]);
  },
  async getRun(id: string) {
    const rows = await (await db()).select<{ id: string; title: string; team_json: string | null; status: string | null; provider_id: string }[]>(
      "SELECT id, title, team_json, status, provider_id FROM chats WHERE id=$1", [id]);
    return rows[0] ?? null;
  },
  async messages(chatId: string): Promise<RunMsg[]> {
    return (await db()).select<RunMsg[]>("SELECT * FROM messages WHERE chat_id=$1 ORDER BY created_at ASC", [chatId]);
  },
  async addMessage(m: RunMsg) {
    await (await db()).execute(
      `INSERT INTO messages (id, chat_id, role, content, model, prompt_tokens, completion_tokens, cost_rub, error, created_at, agent_id, kind, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [m.id, m.chat_id, m.role, m.content, m.model, m.prompt_tokens, m.completion_tokens, m.cost_rub, m.error, m.created_at, m.agent_id, m.kind, m.meta],
    );
  },
  async subtasks(chatId: string): Promise<Subtask[]> {
    return (await db()).select<Subtask[]>("SELECT * FROM subtasks WHERE chat_id=$1 ORDER BY idx", [chatId]);
  },
  async upsertSubtask(s: Subtask) {
    await (await db()).execute(
      `INSERT INTO subtasks (id, chat_id, idx, title, assignee, status, result, cost_rub, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT(id) DO UPDATE SET status=excluded.status, result=excluded.result, cost_rub=excluded.cost_rub, assignee=excluded.assignee, updated_at=excluded.updated_at`,
      [s.id, s.chat_id, s.idx, s.title, s.assignee, s.status, s.result, s.cost_rub, s.updated_at],
    );
  },
  async deleteRunData(chatId: string) {
    await (await db()).execute("DELETE FROM subtasks WHERE chat_id=$1", [chatId]);
  },
};
