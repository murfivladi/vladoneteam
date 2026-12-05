import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, errText, type Provider } from "../api";
import type { Lang, T } from "../i18n";
import type { Prefs } from "../App";
import { loadModels, ModelPicker } from "./ModelPicker";
import { IconLogo } from "./Icons";

export const ACCENTS = ["#8b7cff", "#4fd1ff", "#ff7ab6", "#6ee7b7", "#ffb86b"];

export function guessDefaultModel(ids: string[]) {
  const by = (f: (s: string) => boolean) => ids.find(f);
  return (
    by((s) => s.includes("claude") && s.includes("sonnet")) ??
    by((s) => s.includes("claude")) ??
    by((s) => s.includes("deepseek")) ??
    ids[0] ??
    ""
  );
}

export function guessCheapModel(ids: string[]) {
  const by = (f: (s: string) => boolean) => ids.find(f);
  return (
    by((s) => s.includes("deepseek") && (s.includes("chat") || s.includes("v3"))) ??
    by((s) => s.includes("deepseek")) ??
    by((s) => s.includes("qwen")) ??
    by((s) => s.includes("haiku")) ??
    ""
  );
}

interface Props {
  t: T;
  prefs: Prefs;
  providers: Provider[];
  onPrefs: (p: Partial<Prefs>) => void;
  onProvidersChanged: () => Promise<Provider[]>;
  onDone: () => void;
}

export function Onboarding({ t, prefs, providers, onPrefs, onProvidersChanged, onDone }: Props) {
  const polza = providers.find((p) => p.id === "polza");
  const [step, setStep] = useState(1);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(
    polza?.hasKey ? { ok: true, text: "✓" } : null,
  );

  const check = async () => {
    setBusy(true);
    setMsg(null);
    try {
      if (key.trim()) await api.setKey("polza", key);
      const models = await loadModels("polza", true);
      await onProvidersChanged();
      const ids = models.map((m) => m.id);
      if (!prefs.model) {
        const strong = guessDefaultModel(ids);
        onPrefs({ providerId: "polza", model: strong, strongModel: strong, cheapModel: guessCheapModel(ids) || strong });
      }
      setMsg({ ok: true, text: t("keyOk", { n: models.length }) });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  const canNext = step !== 1 || msg?.ok;

  return (
    <div className="wizard-wrap">
      <div className="wizard">
        <div className="row">
          <span className="logo" style={{ width: 36, height: 36, borderRadius: 11 }}><IconLogo size={20} /></span>
          <strong style={{ fontFamily: "var(--font-display)", fontSize: 19 }}>VladoneTeam</strong>
          <span className="spacer" />
          <span className="small">{t("stepOf", { n: step })}</span>
        </div>
        <div className="steps" aria-hidden="true">
          {[1, 2, 3].map((n) => <span key={n} className={n <= step ? "on" : ""} />)}
        </div>

        {step === 1 && (
          <>
            <h1>{t("wzKeyTitle")}</h1>
            <p style={{ margin: 0, color: "var(--text-2)" }}>{t("wzKeyText")}</p>
            <div className="field">
              <label htmlFor="key">{t("apiKey")} polza.ai</label>
              <div className="row" style={{ flexWrap: "nowrap" }}>
                <input
                  id="key"
                  type="password"
                  className="input"
                  autoFocus
                  placeholder={t("keyPh")}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && check()}
                />
                <button className="btn" onClick={check} disabled={busy || (!key.trim() && !polza?.hasKey)}>
                  {busy ? t("checking") : t("check")}
                </button>
              </div>
              {msg && <span className={"small " + (msg.ok ? "ok" : "err")}>{msg.text}</span>}
            </div>
            <a href="#" onClick={(e) => { e.preventDefault(); openUrl("https://polza.ai/dashboard"); }}>
              {t("whereKey")} →
            </a>
          </>
        )}

        {step === 2 && (
          <>
            <h1>{t("wzLookTitle")}</h1>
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
              </div>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h1>{t("wzModelTitle")}</h1>
            <p style={{ margin: 0, color: "var(--text-2)" }}>{t("wzModelText")}</p>
            <ModelPicker t={t} providers={providers} providerId={prefs.providerId} model={prefs.model}
              onChange={(providerId, model) => onPrefs({ providerId, model, strongModel: model })} />
            <p style={{ margin: 0, color: "var(--text-2)" }}>{t("cheapModel")}</p>
            <ModelPicker t={t} providers={providers} providerId={prefs.providerId} model={prefs.cheapModel}
              onChange={(_p, model) => onPrefs({ cheapModel: model })} />
          </>
        )}

        <div className="row" style={{ justifyContent: "space-between" }}>
          <button className="btn" onClick={() => setStep((s) => Math.max(1, s - 1))} disabled={step === 1}>{t("back")}</button>
          {step < 3 ? (
            <button className="btn accent" onClick={() => setStep((s) => s + 1)} disabled={!canNext}>{t("next")}</button>
          ) : (
            <button className="btn accent" onClick={onDone} disabled={!prefs.model}>{t("begin")}</button>
          )}
        </div>
      </div>
    </div>
  );
}
