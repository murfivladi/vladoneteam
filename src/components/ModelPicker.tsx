import { useEffect, useId, useState } from "react";
import { api, errText, type ModelInfo, type Provider } from "../api";
import type { T } from "../i18n";

const cache = new Map<string, ModelInfo[]>();

export async function loadModels(providerId: string, force = false) {
  if (!force && cache.has(providerId)) return cache.get(providerId)!;
  const list = await api.models(providerId);
  list.sort((a, b) => a.id.localeCompare(b.id));
  cache.set(providerId, list);
  return list;
}

interface Props {
  t: T;
  providers: Provider[];
  providerId: string;
  model: string;
  onChange: (providerId: string, model: string) => void;
  compact?: boolean;
}

export function ModelPicker({ t, providers, providerId, model, onChange, compact }: Props) {
  const listId = useId();
  const [models, setModels] = useState<ModelInfo[]>(cache.get(providerId) ?? []);
  const [err, setErr] = useState("");
  const [text, setText] = useState(model);
  const usable = providers.filter((p) => p.hasKey);

  useEffect(() => setText(model), [model]);
  useEffect(() => {
    let alive = true;
    setErr("");
    loadModels(providerId)
      .then((m) => alive && setModels(m))
      .catch((e) => alive && setErr(errText(e)));
    return () => { alive = false; };
  }, [providerId]);

  const commit = (v: string) => {
    const val = v.trim();
    if (val && val !== model) onChange(providerId, val);
  };

  return (
    <div className="row" style={{ gap: 6 }}>
      {usable.length > 1 && (
        <>
          <label className="visually-hidden" htmlFor={listId + "p"}>{t("provider")}</label>
          <select
            id={listId + "p"}
            className="input"
            style={{ width: "auto", minHeight: 36 }}
            value={providerId}
            onChange={(e) => onChange(e.target.value, "")}
          >
            {usable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </>
      )}
      <label className="visually-hidden" htmlFor={listId + "m"}>{t("model")}</label>
      <input
        id={listId + "m"}
        className="input"
        list={listId}
        style={{ width: compact ? 260 : "100%", minHeight: 36 }}
        placeholder={t("searchModel")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") commit((e.target as HTMLInputElement).value); }}
      />
      <datalist id={listId}>
        {models.map((m) => <option key={m.id} value={m.id}>{m.name && m.name !== m.id ? m.name : undefined}</option>)}
      </datalist>
      {err && <span className="small err">{err}</span>}
    </div>
  );
}
