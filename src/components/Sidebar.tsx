import type { Balance } from "../api";
import { rub } from "../api";
import type { Chat } from "../db";
import type { T } from "../i18n";
import type { View } from "../App";
import { IconChat, IconGear, IconPlus, IconTrash } from "./Icons";

interface Props {
  t: T;
  view: View;
  chats: Chat[];
  balance: Balance | null;
  spentToday: number;
  onNav: (v: View) => void;
  onDelete: (id: string) => void;
}

export function Sidebar({ t, view, chats, balance, spentToday, onNav, onDelete }: Props) {
  return (
    <nav className="sidebar" aria-label={t("chats")}>
      <button className={"navbtn primary"} onClick={() => onNav({ kind: "home" })}>
        <IconPlus /> {t("newTask")}
      </button>
      <div className="section-label">{t("chats")}</div>
      <div className="chatlist">
        {chats.length === 0 && <div className="small" style={{ padding: "4px 12px" }}>{t("noChats")}</div>}
        {chats.map((c) => (
          <div className="chatitem" key={c.id}>
            <button
              className={"navbtn" + (view.kind === "chat" && view.id === c.id ? " active" : "")}
              onClick={() => onNav({ kind: "chat", id: c.id })}
              title={c.title}
            >
              <IconChat /> <span className="title">{c.title}</span>
            </button>
            <button className="del" aria-label={`${t("delete")}: ${c.title}`} onClick={() => onDelete(c.id)}>
              <IconTrash />
            </button>
          </div>
        ))}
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
