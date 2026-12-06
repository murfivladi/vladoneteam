import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { errText } from "../api";
import type { T } from "../i18n";
import { kb, memory, onMemoryChange, type KbDoc, type Memory } from "../memory";
import { IconPlus, IconTrash } from "./Icons";

export function MemoryView({ t }: { t: T }) {
  const [mems, setMems] = useState<Memory[]>([]);
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [fact, setFact] = useState("");
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ name: string; content: string }[] | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => { setMems(await memory.list()); setDocs(await kb.docs()); };
  useEffect(() => { load(); return onMemoryChange(() => { memory.list().then(setMems); }); }, []);

  const addDocs = async () => {
    const sel = await open({ multiple: true, filters: [{ name: "Документы", extensions: ["txt", "md", "csv", "json", "html", "htm", "docx", "pdf", "xml", "yaml", "yml", "log", "ts", "js", "py", "rs"] }] });
    if (!sel) return;
    const list = Array.isArray(sel) ? sel : [sel];
    setMsg(null);
    let added = 0;
    for (const p of list) {
      setBusy(p.split(/[\\/]/).pop() ?? p);
      try { await kb.addFile(p); added++; } catch (e) { setMsg({ ok: false, text: errText(e) }); }
    }
    setBusy("");
    if (added) setMsg({ ok: true, text: t("kbAdded", { n: added }) });
    setDocs(await kb.docs());
  };

  return (
    <div className="scroll">
      <div className="settings">
        <h1>{t("memory")}</h1>

        <div className="card">
          <h2>{t("memFacts")}</h2>
          <span className="small">{t("memHint")}</span>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <label className="visually-hidden" htmlFor="fact">{t("memAddPh")}</label>
            <input id="fact" className="input" placeholder={t("memAddPh")} value={fact} onChange={(e) => setFact(e.target.value)}
              onKeyDown={async (e) => { if (e.key === "Enter" && fact.trim()) { await memory.add(fact, "владелец"); setFact(""); } }} />
            <button className="btn" disabled={!fact.trim()} onClick={async () => { await memory.add(fact, "владелец"); setFact(""); }}><IconPlus /> {t("save")}</button>
          </div>
          {mems.length === 0 && <span className="small">{t("memEmpty")}</span>}
          {mems.map((m) => (
            <div key={m.id} className="provider">
              {edit?.id === m.id ? (
                <>
                  <label className="visually-hidden" htmlFor={"e" + m.id}>{t("memFacts")}</label>
                  <input id={"e" + m.id} className="input" autoFocus value={edit.text} onChange={(e) => setEdit({ id: m.id, text: e.target.value })}
                    onKeyDown={async (e) => { if (e.key === "Enter") { await memory.update(m.id, edit.text); setEdit(null); } }} />
                  <button className="btn accent" onClick={async () => { await memory.update(m.id, edit.text); setEdit(null); }}>{t("save")}</button>
                </>
              ) : (
                <>
                  <button className="linkbtn" style={{ flex: 1, textAlign: "left", color: "var(--text)", fontSize: 14, padding: 0 }} onClick={() => setEdit({ id: m.id, text: m.text })}>{m.text}</button>
                  <span className="small">{m.source ?? ""}</span>
                </>
              )}
              <button className="iconbtn" aria-label={`${t("delete")}: ${m.text}`} onClick={() => memory.remove(m.id)}><IconTrash /></button>
            </div>
          ))}
        </div>

        <div className="card">
          <h2>{t("kb")}</h2>
          <span className="small">{t("kbHint")}</span>
          <div className="row">
            <button className="btn accent" onClick={addDocs} disabled={!!busy}><IconPlus /> {t("kbAdd")}</button>
            {busy && <span className="small">{t("kbIndexing")} {busy}…</span>}
            {msg && <span className={"small " + (msg.ok ? "ok" : "err")}>{msg.text}</span>}
          </div>
          {docs.map((d) => (
            <div key={d.id} className="provider">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</div>
                <div className="small">{d.chars.toLocaleString("ru-RU")} {t("chars")} · {d.chunks} {t("chunks")}{d.path ? ` · ${d.path}` : ""}</div>
              </div>
              <button className="iconbtn" aria-label={`${t("delete")}: ${d.name}`} onClick={async () => { await kb.remove(d.id); setDocs(await kb.docs()); }}><IconTrash /></button>
            </div>
          ))}
          <div className="row" style={{ flexWrap: "nowrap", marginTop: 6 }}>
            <label className="visually-hidden" htmlFor="kbq">{t("kbTest")}</label>
            <input id="kbq" className="input" placeholder={t("kbTest")} value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={async (e) => { if (e.key === "Enter") setHits(await kb.search(q)); }} />
            <button className="btn" onClick={async () => setHits(await kb.search(q))} disabled={!q.trim()}>{t("kbFind")}</button>
          </div>
          {hits && (hits.length === 0 ? <span className="small">{t("kbNone")}</span> : hits.map((h, i) => (
            <div key={i} className="kcard"><strong>{h.name}</strong><span className="small" style={{ whiteSpace: "pre-wrap" }}>{h.content.slice(0, 500)}</span></div>
          )))}
        </div>
      </div>
    </div>
  );
}
