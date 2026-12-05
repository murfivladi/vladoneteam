import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, errText, rub, uid, type ChatMessage, type Provider } from "../api";
import { store, type Chat, type Msg } from "../db";
import type { T } from "../i18n";
import { ModelPicker } from "./ModelPicker";
import { IconArrow, IconStop } from "./Icons";

interface Props {
  t: T;
  chatId: string;
  autoSend?: string;
  providers: Provider[];
  onChanged: () => void;
}

interface Live {
  streamId: string;
  text: string;
}

const SYSTEM_PROMPT =
  "Ты — агент приложения VladoneTeam. Отвечай по делу, на языке пользователя, используй Markdown для структуры и кода.";

export function ChatView({ t, chatId, autoSend, providers, onChanged }: Props) {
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
        send(autoSend, m, c);
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [msgs.length, live?.text]);

  async function send(content: string, base: Msg[] = msgs, c: Chat | null = chat) {
    if (!c || live || !content.trim()) return;
    const userMsg: Msg = {
      id: uid(), chat_id: c.id, role: "user", content, model: null,
      prompt_tokens: null, completion_tokens: null, cost_rub: null, error: null, created_at: Date.now(),
    };
    await store.addMessage(userMsg);
    const list = [...base, userMsg];
    setMsgs(list);
    setText("");

    const history: ChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      ...list.filter((m) => !m.error && m.content).map((m) => ({ role: m.role, content: m.content })),
    ];
    const streamId = uid();
    let acc = "";
    let usage: { p: number; c: number; cost: number | null } | null = null;
    let error: string | null = null;
    stopped.current = false;
    setLive({ streamId, text: "" });

    try {
      await api.stream(streamId, c.provider_id, c.model, history, (e) => {
        if (e.type === "delta") {
          acc += e.text;
          setLive({ streamId, text: acc });
        } else if (e.type === "usage") {
          usage = { p: e.promptTokens, c: e.completionTokens, cost: e.costRub };
        } else if (e.type === "error") {
          error = e.message;
        }
      });
    } catch (e) {
      error = error ?? errText(e);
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
    api.cancel(live.streamId);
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
            <div className="msg user" key={m.id}><div className="bubble">{m.content}</div></div>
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
        <div className="composer">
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
            <button className="btn accent" aria-label={t("send")} onClick={() => send(text)} disabled={!text.trim()}><IconArrow /></button>
          )}
        </div>
      </div>
    </>
  );
}
