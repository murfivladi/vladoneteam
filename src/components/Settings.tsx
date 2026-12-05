import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { appVersion, type UpdateState } from "../updater";
import { api, errText, type Provider } from "../api";
import type { Lang, T } from "../i18n";
import type { Prefs } from "../App";
import { ACCENTS } from "./Onboarding";
import { loadModels, ModelPicker } from "./ModelPicker";
import { IconTrash } from "./Icons";

interface Props {
  t: T;
  prefs: Prefs;
  providers: Provider[];
  onPrefs: (p: Partial<Prefs>) => void;
  onProvidersChanged: () => Promise<Provider[]>;
  update: UpdateState;
  onCheckUpdate: () => void;
}

export function Settings({ t, prefs, providers, onPrefs, onProvidersChanged, update, onCheckUpdate }: Props) {
  const [version, setVersion] = useState("");
  useEffect(() => { appVersion().then(setVersion).catch(() => {}); }, []);
  const [keyFor, setKeyFor] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [form, setForm] = useState({ name: "", baseUrl: "", key: "" });
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (fn: () => Promise<unknown>, okText = t("saved")) => {
    setNote(null);
    try {
      await fn();
      await onProvidersChanged();
      setNote({ ok: true, text: okText });
    } catch (e) {
      setNote({ ok: false, text: errText(e) });
    }
  };

  const saveKey = (id: string) =>
    run(async () => {
      await api.setKey(id, key);
      const m = await loadModels(id, true);
      setKey("");
      setKeyFor(null);
      return m;
    });

  const addProvider = () =>
    run(async () => {
      const id = form.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "provider";
      await api.saveProvider({ id, name: form.name.trim(), baseUrl: form.baseUrl.trim() });
      if (form.key.trim()) {
        await api.setKey(id, form.key);
        await loadModels(id, true);
      }
      setForm({ name: "", baseUrl: "", key: "" });
    });

  return (
    <div className="scroll">
      <div className="settings">
        <h1>{t("settings")}</h1>

        <div className="card">
          <h2>{t("updates")}</h2>
          <div className="row">
            <span>{t("version")}: <strong>{version || "—"}</strong></span>
            <span className="spacer" />
            <button className="btn" onClick={onCheckUpdate} disabled={update.kind === "checking" || update.kind === "downloading"}>
              {update.kind === "checking" ? t("checking") : t("checkUpdates")}
            </button>
          </div>
          {update.kind === "none" && <span className="small ok">{t("upToDate")}</span>}
          {update.kind === "available" && <span className="small ok">{t("updAvailable", { v: update.version })}</span>}
          {update.kind === "error" && <span className="small err">{update.message}</span>}
          <span className="small">{t("updAuto")}</span>
        </div>

        <div className="card">
          <h2>{t("providers")}</h2>
          {providers.map((p) => (
            <div key={p.id} className="provider">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{p.name}</div>
                <div className="small">{p.baseUrl} · <span className={p.hasKey ? "ok" : "err"}>{p.hasKey ? t("hasKey") : t("noKey")}</span></div>
              </div>
              {keyFor === p.id ? (
                <>
                  <label className="visually-hidden" htmlFor={"k" + p.id}>{t("apiKey")}</label>
                  <input id={"k" + p.id} type="password" className="input" style={{ width: 260 }} value={key} autoFocus
                    onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveKey(p.id)} />
                  <button className="btn accent" onClick={() => saveKey(p.id)} disabled={!key.trim()}>{t("save")}</button>
                </>
              ) : (
                <button className="btn" onClick={() => { setKeyFor(p.id); setKey(""); }}>{t("changeKey")}</button>
              )}
              {p.id !== "polza" && (
                <button className="iconbtn" aria-label={`${t("delete")}: ${p.name}`} onClick={() => run(() => api.deleteProvider(p.id))}><IconTrash /></button>
              )}
            </div>
          ))}
          <div className="label" style={{ marginTop: 6 }}>{t("addProvider")}</div>
          <div className="grid" style={{ gridTemplateColumns: "1fr 2fr 1.5fr auto", alignItems: "end", gap: 8 }}>
            <div className="field"><label htmlFor="pn">{t("name")}</label>
              <input id="pn" className="input" placeholder="OpenRouter" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="pu">{t("baseUrl")}</label>
              <input id="pu" className="input" placeholder="https://openrouter.ai/api/v1" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} /></div>
            <div className="field"><label htmlFor="pk">{t("apiKey")}</label>
              <input id="pk" type="password" className="input" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} /></div>
            <button className="btn" onClick={addProvider} disabled={!form.name.trim() || !form.baseUrl.trim()}>{t("save")}</button>
          </div>
          {note && <span className={"small " + (note.ok ? "ok" : "err")}>{note.text}</span>}
        </div>

        <div className="card">
          <h2>{t("tools")}</h2>
          <span className="small">{t("toolsList")}</span>
          <div className="field">
            <label htmlFor="wd">{t("workdir")}</label>
            <input id="wd" className="input" value={prefs.workdir} onChange={(e) => onPrefs({ workdir: e.target.value })} />
          </div>
          <div className="field">
            <span className="label">{t("modeLabel")}</span>
            <div className="row">
              {(["ask", "auto"] as const).map((m) => (
                <button key={m} className={"chip" + (prefs.toolsMode === m ? " on" : "")} aria-pressed={prefs.toolsMode === m} onClick={() => onPrefs({ toolsMode: m })}>{t(`mode_${m}`)}</button>
              ))}
            </div>
            <span className="small">{t("modeHint")}</span>
          </div>
        </div>

        <SearchKeys t={t} />

        <div className="card">
          <h2>{t("models")}</h2>
          <span className="label">{t("singleAgent")}</span>
          <ModelPicker t={t} providers={providers} providerId={prefs.providerId} model={prefs.model}
            onChange={(providerId, model) => onPrefs({ providerId, model })} />
          <span className="label">{t("strongModel")}</span>
          <ModelPicker t={t} providers={providers} providerId={prefs.providerId} model={prefs.strongModel}
            onChange={(_p, model) => onPrefs({ strongModel: model })} />
          <span className="label">{t("cheapModel")}</span>
          <ModelPicker t={t} providers={providers} providerId={prefs.providerId} model={prefs.cheapModel}
            onChange={(_p, model) => onPrefs({ cheapModel: model })} />
          <span className="small">{t("autoHint")}</span>
        </div>

        <div className="card">
          <h2>{t("appearance")}</h2>
          <div className="field">
            <span className="label">{t("language")}</span>
            <div className="row">
              {([["ru", "Русский"], ["en", "English"], ["it", "Italiano"]] as [Lang, string][]).map(([l, label]) => (
                <button key={l} className={"chip" + (prefs.lang === l ? " on" : "")} aria-pressed={prefs.lang === l} onClick={() => onPrefs({ lang: l })}>{label}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label">{t("theme")}</span>
            <div className="row">
              {(["dark", "light"] as const).map((th) => (
                <button key={th} className={"chip" + (prefs.theme === th ? " on" : "")} aria-pressed={prefs.theme === th} onClick={() => onPrefs({ theme: th })}>{t(th)}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label">{t("accent")}</span>
            <div className="row">
              {ACCENTS.map((c) => (
                <button key={c} aria-label={c} aria-pressed={prefs.accent === c} className={"swatch" + (prefs.accent === c ? " on" : "")} style={{ background: c, color: c }} onClick={() => onPrefs({ accent: c })} />
              ))}
              <label className="visually-hidden" htmlFor="ac">{t("accent")}</label>
              <input id="ac" type="color" value={prefs.accent} onChange={(e) => onPrefs({ accent: e.target.value })}
                style={{ width: 44, height: 36, border: 0, background: "transparent", padding: 0 }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SearchKeys({ t }: { t: T }) {
  const [has, setHas] = useState<Record<string, boolean>>({});
  const [val, setVal] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const ids = [["tavily", "Tavily", "https://app.tavily.com"], ["firecrawl", "Firecrawl", "https://www.firecrawl.dev/app/api-keys"]] as const;
  const refresh = async () => {
    const r: Record<string, boolean> = {};
    for (const [id] of ids) r[id] = await invoke<boolean>("key_exists", { id });
    setHas(r);
  };
  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card">
      <h2>{t("searchKeys")}</h2>
      <span className="small">{t("searchHint")}</span>
      {ids.map(([id, name, url]) => (
        <div key={id} className="provider">
          <div style={{ width: 110 }}><strong>{name}</strong><div className={"small " + (has[id] ? "ok" : "")}>{has[id] ? t("hasKey") : t("noKey")}</div></div>
          <label className="visually-hidden" htmlFor={"sk" + id}>{name} {t("apiKey")}</label>
          <input id={"sk" + id} type="password" className="input" placeholder={url} value={val[id] ?? ""} onChange={(e) => setVal({ ...val, [id]: e.target.value })} />
          <button className="btn" disabled={!val[id]?.trim()} onClick={async () => {
            try { await api.setKey(id, val[id]); setVal({ ...val, [id]: "" }); setMsg(t("saved")); await refresh(); } catch (e) { setMsg(errText(e)); }
          }}>{t("save")}</button>
          {has[id] && <button className="iconbtn" aria-label={`${t("delete")}: ${name}`} onClick={async () => { await api.deleteKey(id); await refresh(); }}><IconTrash /></button>}
        </div>
      ))}
      {msg && <span className="small">{msg}</span>}
    </div>
  );
}
