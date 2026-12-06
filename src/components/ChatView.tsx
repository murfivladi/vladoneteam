import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { errText, rub, uid, type ChatMessage, type Provider } from "../api";
import { activityText, agentLoop, cancelLoop, userContent, type Attachment } from "../tools";
import { LiveActivity } from "./LiveActivity";
import { memory } from "../memory";
import { Attachments, AttachButton } from "./Attachments";
import { store, type Chat, type Msg } from "../db";
import type { T } from "../i18n";
import { ModelPicker } from "./ModelPicker";
import { IconArrow, IconStop } from "./Icons";

interface Props {
  t: T;
  chatId: string;
  autoSend?: string;
  autoAtts?: Attachment[];
  providers: Provider[];
  onChanged: () => void;
}

interface Live {
  streamId: string;
  text: string;
  activity?: string;
}

const SYSTEM_PROMPT =
  "Ты — агент приложения VladoneTeam на Windows. Отвечай по делу, на языке пользователя, используй Markdown. " +
  "У тебя есть инструменты: интернет (web_search, web_fetch), run_command (PowerShell) и полный набор для файлов: чтение, запись, правка, поиск, дерево, перемещение, копирование, удаление. " +
  "Используй их, когда это нужно: ищи актуальные данные в интернете, создавай и правь файлы, запускай команды. Относительные пути — от рабочей папки. " +
  "Есть база знаний владельца (kb_search) — ищи в ней, когда вопрос может касаться его документов. Новые важные факты о владельце сохраняй через remember.";

export function ChatView({ t, chatId, autoSend, autoAtts, providers, onChanged }: Props) {
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [chat, setChat] = useState<Chat | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [text, setText] = useState("");
  const sentAuto = useRef<string | null>(null);
  const stopped = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [c, m] = await Promise.all([store.getChat(chatId), store.messages(chatId)]);
      if (!alive) return;
      setChat(c);
      setMsgs(m);
      if (autoSend && c && sentAuto.current !== chatId) {
        sentAuto.current = chatId;
        send(autoSend, m, c, autoAtts ?? []);
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [msgs.length, live?.text]);

  async function send(content: string, base: Msg[] = msgs, c: Chat | null = chat, files: Attachment[] = atts) {
    if (!c || live || (!content.trim() && !files.length)) return;
    const userMsg: Msg = {
      id: uid(), chat_id: c.id, role: "user", content, model: null,
      prompt_tokens: null, completion_tokens: null, cost_rub: null, error: null, created_at: Date.now(),
      meta: files.length ? JSON.stringify(files) : null,
    };
    setAtts([]);
    await store.addMessage(userMsg);
    const list = [...base, userMsg];
    setMsgs(list);
    setText("");

    const history: ChatMessage[] = [
      { role: "system", content: [SYSTEM_PROMPT, memory.prompt()].filter(Boolean).join("\n\n") },
      ...list.filter((m) => !m.error && (m.content || m.meta)).map((m) => ({
        role: m.role,
        content: m.role === "user" && m.meta ? userContent(m.content, JSON.parse(m.meta) as Attachment[]) : m.content,
      })),
    ];
    const streamId = uid();
    let acc = "";
    let usage: { p: number; c: number; cost: number | null } | null = null;
    let error: string | null = null;
    stopped.current = false;
    setLive({ streamId, text: "" });

    try {
      const r = await agentLoop({
        streamId, providerId: c.provider_id, model: c.model, messages: history,
        onDelta: (d) => { acc += d; setLive((l) => ({ streamId, text: acc, activity: l?.activity })); },
        onActivity: (a) => setLive((l) => ({ streamId, text: acc, activity: activityText(l?.activity ?? "", a) })),
      });
      usage = { p: r.promptTokens ?? 0, c: r.completionTokens ?? 0, cost: r.cost };
      if (r.promptTokens == null) usage = null;
    } catch (e) {
      error = errText(e);
    }

    const u = usage as { p: number; c: number; cost: number | null } | null;
    const reply: Msg = {
      id: uid(), chat_id: c.id, role: "assistant", content: acc, model: c.model,
      prompt_tokens: u?.p ?? null, completion_tokens: u?.c ?? null, cost_rub: u?.cost ?? null,
      error: error ?? (stopped.current ? "stopped" : null), created_at: Date.now(),
    };
    await store.addMessage(reply);
    await store.touchChat(c.id);
    setMsgs((prev) => [...prev, reply]);
    setLive(null);
    onChanged();
  }

  const stop = () => {
    if (!live) return;
    stopped.current = true;
    cancelLoop(live.streamId);
  };

  const changeModel = async (providerId: string, model: string) => {
    if (!chat || !model) return;
    await store.updateChatModel(chat.id, providerId, model);
    setChat({ ...chat, provider_id: providerId, model });
  };

  const total = msgs.reduce((s, m) => s + (m.cost_rub ?? 0), 0);

  if (!chat) return <div className="main" />;

  return (
    <>
      <div className="chathead">
        <h1 title={chat.title}>{chat.title}</h1>
        <span className="spacer" />
        <ModelPicker compact t={t} providers={providers} providerId={chat.provider_id} model={chat.model} onChange={changeModel} />
        <span className="pill">{t("total")}: {rub(total)}</span>
      </div>

      <div className="scroll">
        <div className="messages">
          {msgs.map((m) => (m.role === "user" ? (
            <div className="msg user" key={m.id}><div className="bubble">{m.content}{m.meta && <Attachments list={JSON.parse(m.meta)} />}</div></div>
          ) : (
            <div className="msg" key={m.id}>
              <span className="orb" aria-hidden="true" />
              <div className="body">
                <span className="who">{t("assistant")} · {m.model?.split("/").pop()}</span>
                {m.content && <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown></div>}
                {m.error && m.error !== "stopped" && <div className="err">{t("errorWord")}: {m.error}</div>}
                <span className="meta">
                  {m.error === "stopped" && <>{t("stopped")} · </>}
                  {m.prompt_tokens != null && <>{m.prompt_tokens} → {m.completion_tokens} {t("tokens")} · </>}
                  {rub(m.cost_rub)}
                </span>
              </div>
            </div>
          )))}
          {live && (
            <div className="msg">
              <span className="orb thinking" aria-hidden="true" />
              <div className="body">
                <span className="who">{t("assistant")} · {chat.model.split("/").pop()}</span>
                {live.activity && <LiveActivity text={live.activity} />}
                <div className="md" aria-live="polite">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{live.text}</ReactMarkdown>
                  <span className="caret" aria-hidden="true" />
                </div>
              </div>
            </div>
          )}
          <div ref={bottom} />
        </div>
      </div>

      <div className="footer">
        {atts.length > 0 && <div style={{ maxWidth: 900, margin: "0 auto 8px" }}><Attachments list={atts} onRemove={(i) => setAtts(atts.filter((_, j) => j !== i))} /></div>}
        <div className="composer">
          <AttachButton t={t} onAdd={(a) => setAtts([...atts, ...a])} />
          <label htmlFor="msg" className="visually-hidden">{t("messagePh")}</label>
          <textarea
            id="msg"
            rows={1}
            placeholder={t("messagePh")}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); }
            }}
          />
          {live ? (
            <button className="btn danger" onClick={stop}><IconStop /> {t("stop")}</button>
          ) : (
            <button className="btn accent" aria-label={t("send")} onClick={() => send(text)} disabled={!text.trim() && !atts.length}><IconArrow /></button>
          )}
        </div>
      </div>
    </>
  );
}
