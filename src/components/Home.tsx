import { useState } from "react";
import { rub, type Provider } from "../api";
import type { Chat } from "../db";
import type { T } from "../i18n";
import { isTeamChat, type Prefs } from "../App";
import type { Team } from "../teams/types";
import { ModelPicker } from "./ModelPicker";
import { IconArrow, IconTeam } from "./Icons";
import { Orb } from "./Orb";

interface Props {
  t: T;
  prefs: Prefs;
  providers: Provider[];
  chats: Chat[];
  teams: Team[];
  onPrefs: (p: Partial<Prefs>) => void;
  onStart: (text: string) => void;
  onOpen: (id: string) => void;
}

export function Home({ t, prefs, providers, chats, teams, onPrefs, onStart, onOpen }: Props) {
  const [text, setText] = useState("");
  const team = teams.find((x) => x.id === prefs.teamId);
  const ready = team ? true : !!prefs.model;
  const go = () => {
    if (!text.trim() || !ready) return;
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
            id="task" rows={3} autoFocus placeholder={t("placeholder")} value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); } }}
          />
          <div className="row">
            <label className="visually-hidden" htmlFor="team-pick">{t("team")}</label>
            <span className="chip" style={{ paddingRight: 4 }}>
              <IconTeam />
              <select id="team-pick" className="bare" value={prefs.teamId} onChange={(e) => onPrefs({ teamId: e.target.value })}>
                <option value="">{t("singleAgent")}</option>
                {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </span>
            {!team && (
              <ModelPicker compact t={t} providers={providers} providerId={prefs.providerId} model={prefs.model}
                onChange={(providerId, model) => onPrefs({ providerId, model })} />
            )}
            {team && (
              <span className="row" style={{ gap: 4 }} aria-label={team.agents.map((a) => a.name).join(", ")}>
                {team.agents.map((a) => <span key={a.id} title={`${a.name} — ${a.role}`}><Orb color={a.color} size={18} /></span>)}
                <span className="small" style={{ marginLeft: 6 }}>{t(`scheme_${team.scheme}`)}</span>
              </span>
            )}
            <span className="spacer" />
            <button className="btn accent" onClick={go} disabled={!text.trim() || !ready}>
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
                <button key={c.id} className="navbtn" onClick={() => onOpen(c.id)}>
                  {isTeamChat(c) ? <IconTeam /> : null}
                  <span className="title" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</span>
                  <span className="small">
                    {isTeamChat(c) ? c.model.slice(5) : c.model.split("/").pop()} · {rub(c.cost ?? 0)}
                    {c.status && isTeamChat(c) ? ` · ${t(`status_${c.status as "done"}`)}` : ""}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
