import { getCurrentWindow } from "@tauri-apps/api/window";
import type { T } from "../i18n";
import { IconClose, IconLogo, IconMax, IconMin } from "./Icons";

export function TitleBar({ t }: { t: T }) {
  const win = getCurrentWindow();
  return (
    <div className="titlebar">
      <div className="brand" data-tauri-drag-region>
        <span className="logo"><IconLogo /></span>
        VladoneTeam
      </div>
      <div className="drag" data-tauri-drag-region onDoubleClick={() => win.toggleMaximize()} />
      <button className="winbtn" aria-label={t("minimize")} onClick={() => win.minimize()}><IconMin /></button>
      <button className="winbtn" aria-label={t("maximize")} onClick={() => win.toggleMaximize()}><IconMax /></button>
      <button className="winbtn close" aria-label={t("close")} onClick={() => win.close()}><IconClose /></button>
    </div>
  );
}
