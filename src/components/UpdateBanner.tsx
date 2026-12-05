import type { T } from "../i18n";
import { installUpdate, type UpdateState } from "../updater";

interface Props {
  t: T;
  state: UpdateState;
  onState: (s: UpdateState) => void;
  onDismiss: () => void;
}

export function UpdateBanner({ t, state, onState, onDismiss }: Props) {
  if (state.kind !== "available" && state.kind !== "downloading") return null;
  return (
    <div className="update-banner" role="status">
      <span className="dot" aria-hidden="true" />
      {state.kind === "available" ? (
        <>
          <span>{t("updAvailable", { v: state.version })}</span>
          <span className="spacer" />
          <button className="btn" style={{ minHeight: 34 }} onClick={onDismiss}>{t("updLater")}</button>
          <button
            className="btn accent"
            style={{ minHeight: 34 }}
            onClick={() =>
              installUpdate(state.update, onState).catch((e) => onState({ kind: "error", message: String(e) }))
            }
          >
            {t("updInstall")}
          </button>
        </>
      ) : (
        <span>{t("updDownloading", { v: state.version, p: state.percent != null ? `${state.percent}%` : "" })}</span>
      )}
    </div>
  );
}
