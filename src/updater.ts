import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "none" }
  | { kind: "available"; version: string; notes?: string; update: Update }
  | { kind: "downloading"; version: string; percent: number | null }
  | { kind: "error"; message: string };

export const appVersion = () => getVersion();

/** Проверка релизов на GitHub (latest.json). */
export async function checkForUpdate(): Promise<UpdateState> {
  try {
    const update = await check();
    if (!update) return { kind: "none" };
    return { kind: "available", version: update.version, notes: update.body ?? undefined, update };
  } catch (e) {
    return { kind: "error", message: String(e) };
  }
}

/** Скачать, установить (тихий установщик NSIS) и перезапустить приложение. */
export async function installUpdate(update: Update, onState: (s: UpdateState) => void) {
  let total = 0;
  let got = 0;
  onState({ kind: "downloading", version: update.version, percent: null });
  await update.downloadAndInstall((ev) => {
    if (ev.event === "Started") total = ev.data.contentLength ?? 0;
    if (ev.event === "Progress") {
      got += ev.data.chunkLength;
      onState({ kind: "downloading", version: update.version, percent: total ? Math.round((got / total) * 100) : null });
    }
  });
  await relaunch();
}
