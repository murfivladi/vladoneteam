import { useEffect, useState } from "react";
import type { T } from "../i18n";
import { confirmQueue, onConfirmChange, pickAttachments, type Attachment } from "../tools";

export function AttachButton({ t, onAdd }: { t: T; onAdd: (a: Attachment[]) => void }) {
  return (
    <button className="iconbtn" aria-label={t("attach")} title={t("attach")} onClick={async () => {
      try { const a = await pickAttachments(); if (a.length) onAdd(a); } catch (e) { window.alert(String(e)); }
    }}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M21 11.5l-8.5 8.5a5 5 0 01-7-7L14 4.5a3.3 3.3 0 014.7 4.7L10.2 17.7a1.7 1.7 0 01-2.4-2.4L15.5 7.6" />
      </svg>
    </button>
  );
}

export function Attachments({ list, onRemove }: { list: Attachment[]; onRemove?: (i: number) => void }) {
  return (
    <div className="atts">
      {list.map((a, i) => (
        <span key={i} className="att" title={a.path}>
          {a.kind === "image" && a.dataUrl ? <img src={a.dataUrl} alt={a.name} /> : <span className="att-ext">{a.name.split(".").pop()?.slice(0, 4)}</span>}
          <span className="att-name">{a.name}</span>
          {onRemove && <button className="linkbtn" aria-label={`✕ ${a.name}`} onClick={() => onRemove(i)}>✕</button>}
        </span>
      ))}
    </div>
  );
}

/** Окно подтверждения команд и записи файлов (режим «Осторожный») */
export function ConfirmDialog({ t }: { t: T }) {
  const [, setN] = useState(0);
  useEffect(() => onConfirmChange(() => setN((x) => x + 1)), []);
  const req = confirmQueue()[0];
  if (!req) return null;
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="cf-title">
      <div className="modal">
        <h2 id="cf-title">{req.title}</h2>
        <pre className="cf-detail">{req.detail}</pre>
        <div className="row">
          <span className="small">{t("confirmHint")}</span>
          <span className="spacer" />
          <button className="btn" onClick={() => req.resolve(false)}>{t("deny")}</button>
          <button className="btn accent" autoFocus onClick={() => req.resolve(true)}>{t("allow")}</button>
        </div>
      </div>
    </div>
  );
}
