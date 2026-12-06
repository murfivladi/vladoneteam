import type { Balance } from "../api";
import { rub } from "../api";
import type { Chat } from "../db";
import type { T } from "../i18n";
import { isTeamChat, type View } from "../App";
import { IconChat, IconGear, IconPlus, IconTeam, IconTrash, IconBrain } from "./Icons";

interface Props {
  t: T;
  view: View;
  chats: Chat[];
  balance: Balance | null;
  spentToday: number;
  onNav: (v: View) => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

const ACTIVE = new Set(["running", "waiting", "paused"]);

export function Sidebar({ t, view, chats, balance, spentToday, onNav, onOpen, onDelete }: Props) {
  const current = view.kind === "chat" || view.kind === "run" ? view.id : null;
  return (
    <nav className="sidebar" aria-label={t("chats")}>
      <button className="navbtn primary" onClick={() => onNav({ kind: "home" })}>
        <IconPlus /> {t("newTask")}
      </button>
      <button className={"navbtn" + (view.kind === "teams" ? " active" : "")} onClick={() => onNav({ kind: "teams" })}>
        <IconTeam /> {t("teams")}
      </button>
      <button className={"navbtn" + (view.kind === "memory" ? " active" : "")} onClick={() => onNav({ kind: "memory" })}>
        <IconBrain /> {t("memory")}
      </button>
      <div className="section-label">{t("chats")}</div>
      <div className="chatlist">
        {chats.length === 0 && <div className="small" style={{ padding: "4px 12px" }}>{t("noChats")}</div>}
        {chats.map((c) => {
          const team = isTeamChat(c);
          const busy = c.status != null && ACTIVE.has(c.status);
          return (
            <div className="chatitem" key={c.id}>
              <button className={"navbtn" + (current === c.id ? " active" : "")} onClick={() => onOpen(c.id)} title={c.title}>
                {team ? <IconTeam /> : <IconChat />}
                <span className="title">{c.title}</span>
                {busy && <span className={"live-dot" + (c.status === "waiting" ? " warn" : "")} aria-label={t(`status_${c.status as "running"}`)} />}
              </button>
              <button className="del" aria-label={`${t("delete")}: ${c.title}`} onClick={() => onDelete(c.id)}>
                <IconTrash />
              </button>
            </div>
          );
        })}
      </div>
      <button className={"navbtn" + (view.kind === "settings" ? " active" : "")} onClick={() => onNav({ kind: "settings" })}>
        <IconGear /> {t("settings")}
      </button>
      <div className="balance">
        <span className="small">{t("balance")}</span>
        <span className="sum">{balance ? rub(Number(balance.amount)) : "—"}</span>
        <span className="small">
          {balance && <>{t("available")}: {rub(Number(balance.available))} · </>}
          {t("spent")}: {rub(spentToday)}
        </span>
      </div>
    </nav>
  );
}
