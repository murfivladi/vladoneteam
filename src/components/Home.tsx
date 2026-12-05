import { useState } from "react";
import { rub, type Provider } from "../api";
import type { Chat } from "../db";
import type { T } from "../i18n";
import type { Prefs, View } from "../App";
import { ModelPicker } from "./ModelPicker";
import { IconArrow } from "./Icons";

interface Props {
  t: T;
  prefs: Prefs;
  providers: Provider[];
  chats: Chat[];
  onPrefs: (p: Partial<Prefs>) => void;
  onStart: (text: string) => void;
  onNav: (v: View) => void;
}

export function Home({ t, prefs, providers, chats, onPrefs, onStart, onNav }: Props) {
  const [text, setText] = useState("");
  const go = () => {
    if (!text.trim()) return;
    onStart(text.trim());
    setText("");
  };
  return (
    <div className="scroll">
      <div className="home">
        <h1>{t("hello")}</h1>
        <div className="composer">
          <label htmlFor="task" className="visually-hidden">{t("placeholder")}</label>
          <textarea
            id="task"
            rows={3}
            autoFocus
            placeholder={t("placeholder")}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); }
            }}
          />
          <div className="row">
            <ModelPicker compact t={t} providers={providers} providerId={prefs.providerId} model={prefs.model}
              onChange={(providerId, model) => onPrefs({ providerId, model })} />
            <span className="spacer" />
            <button className="btn accent" onClick={go} disabled={!text.trim() || !prefs.model}>
              {t("start")} <IconArrow />
            </button>
          </div>
        </div>
        <p className="small" style={{ textAlign: "center", margin: 0 }}>{t("comingSoon")}</p>

        {chats.length > 0 && (
          <div className="grid" style={{ marginTop: 18 }}>
            <div className="card" style={{ gridColumn: "1 / -1" }}>
              <h2>{t("recent")}</h2>
              {chats.slice(0, 6).map((c) => (
                <button key={c.id} className="navbtn" onClick={() => onNav({ kind: "chat", id: c.id })}>
                  <span className="title" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</span>
                  <span className="small">{c.model.split("/").pop()} · {rub(c.cost ?? 0)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
