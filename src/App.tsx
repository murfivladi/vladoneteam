import { useCallback, useEffect, useMemo, useState } from "react";
import { api, uid, type Balance, type Provider } from "./api";
import { store, type Chat } from "./db";
import { makeT, type Lang } from "./i18n";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { Home } from "./components/Home";
import { ChatView } from "./components/ChatView";
import { Settings } from "./components/Settings";
import { Onboarding, guessCheapModel } from "./components/Onboarding";
import { UpdateBanner } from "./components/UpdateBanner";
import { TeamsView } from "./components/TeamsView";
import { MemoryView } from "./components/MemoryView";
import { memory } from "./memory";
import { RunView } from "./components/RunView";
import { loadModels } from "./components/ModelPicker";
import { invoke } from "@tauri-apps/api/core";
import { toolCtx, type Attachment, type ToolsMode } from "./tools";
import { ConfirmDialog } from "./components/Attachments";
import { checkForUpdate, type UpdateState } from "./updater";
import { teamStore } from "./teams/store";
import { getRun, onRunsChanged, startRun, forgetRun } from "./teams/runtime";
import type { TeamRun } from "./teams/engine";
import type { Team } from "./teams/types";

const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;

export interface Prefs {
  lang: Lang;
  theme: "dark" | "light";
  accent: string;
  providerId: string;
  /** Модель для одиночного агента */
  model: string;
  strongModel: string;
  cheapModel: string;
  /** Команда для новых задач; пусто — один агент */
  teamId: string;
  toolsMode: ToolsMode;
  workdir: string;
  onboarded: boolean;
}

export type View =
  | { kind: "home" }
  | { kind: "chat"; id: string; autoSend?: string; autoAtts?: Attachment[] }
  | { kind: "run"; id: string }
  | { kind: "teams" }
  | { kind: "memory" }
  | { kind: "settings" };

const DEFAULT_PREFS: Prefs = {
  lang: "ru", theme: "dark", accent: "#8b7cff", providerId: "polza", model: "",
  strongModel: "", cheapModel: "", teamId: "", toolsMode: "ask", workdir: "", onboarded: false,
};

function startOfDay() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export const isTeamChat = (c: Pick<Chat, "model">) => c.model.startsWith("team:");

export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [view, setView] = useState<View>({ kind: "home" });
  const [balance, setBalance] = useState<Balance | null>(null);
  const [spentToday, setSpentToday] = useState(0);
  const [upd, setUpd] = useState<UpdateState>({ kind: "idle" });
  const [updHidden, setUpdHidden] = useState(false);
  const t = useMemo(() => makeT(prefs.lang), [prefs.lang]);
  const models = useMemo(
    () => ({ providerId: prefs.providerId, strongModel: prefs.strongModel || prefs.model, cheapModel: prefs.cheapModel || prefs.model }),
    [prefs.providerId, prefs.strongModel, prefs.cheapModel, prefs.model],
  );

  const runUpdateCheck = useCallback(async () => {
    setUpd((s) => (s.kind === "downloading" ? s : { kind: "checking" }));
    const res = await checkForUpdate();
    setUpd((s) => (s.kind === "downloading" ? s : res));
    if (res.kind === "available") setUpdHidden(false);
    return res;
  }, []);

  useEffect(() => {
    const first = setTimeout(runUpdateCheck, 4000);
    const timer = setInterval(runUpdateCheck, UPDATE_EVERY_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [runUpdateCheck]);

  const refreshProviders = useCallback(async () => {
    const p = await api.providers();
    setProviders(p);
    return p;
  }, []);

  const refreshTeams = useCallback(async () => setTeams(await teamStore.list()), []);

  const refreshData = useCallback(async () => {
    setChats(await store.listChats());
    setSpentToday(await store.spentSince(startOfDay()));
    api.balance("polza").then(setBalance).catch(() => setBalance(null));
  }, []);

  useEffect(() => onRunsChanged(() => { refreshData(); }), [refreshData]);

  const updatePrefs = useCallback((p: Partial<Prefs>) => {
    setPrefs((prev) => ({ ...prev, ...p }));
    for (const [k, v] of Object.entries(p)) {
      store.setSetting(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
    }
  }, []);

  useEffect(() => {
    (async () => {
      const s = await store.getSettings();
      const loadedPrefs: Prefs = {
        lang: (s.lang as Lang) ?? DEFAULT_PREFS.lang,
        theme: (s.theme as Prefs["theme"]) ?? DEFAULT_PREFS.theme,
        accent: s.accent ?? DEFAULT_PREFS.accent,
        providerId: s.providerId ?? DEFAULT_PREFS.providerId,
        model: s.model ?? "",
        strongModel: s.strongModel ?? s.model ?? "",
        cheapModel: s.cheapModel ?? "",
        teamId: s.teamId ?? "",
        toolsMode: (s.toolsMode as ToolsMode) ?? "ask",
        workdir: s.workdir || (await invoke<string>("default_workdir")),
        onboarded: s.onboarded === "1",
      };
      setPrefs(loadedPrefs);
      const prov = await refreshProviders();
      await Promise.all([refreshData(), refreshTeams(), memory.list()]);
      setLoaded(true);
      // Переход с 0.1: подобрать экономную модель для исполнителей
      if (loadedPrefs.onboarded && !loadedPrefs.cheapModel && prov.find((p) => p.id === "polza")?.hasKey) {
        loadModels(loadedPrefs.providerId).then((m) => {
          const ids = m.map((x) => x.id);
          updatePrefs({ strongModel: loadedPrefs.strongModel || loadedPrefs.model, cheapModel: guessCheapModel(ids) || loadedPrefs.model });
        }).catch(() => {});
      }
    })();
  }, [refreshProviders, refreshData, refreshTeams, updatePrefs]);

  useEffect(() => { toolCtx.workdir = prefs.workdir; toolCtx.mode = prefs.toolsMode; }, [prefs.workdir, prefs.toolsMode]);

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    document.documentElement.lang = prefs.lang;
    document.documentElement.style.setProperty("--accent", prefs.accent);
  }, [prefs.theme, prefs.lang, prefs.accent]);

  const startTask = async (text: string, atts: Attachment[] = []) => {
    const team = teams.find((x) => x.id === prefs.teamId);
    if (!text) text = atts.map((a) => a.name).join(", ");
    if (team) {
      const id = await startRun(text, team, models, atts);
      await refreshData();
      setView({ kind: "run", id });
      return;
    }
    const now = Date.now();
    const chat: Chat = {
      id: uid(), title: text.replace(/\s+/g, " ").slice(0, 70), provider_id: prefs.providerId, model: prefs.model,
      created_at: now, updated_at: now,
    };
    await store.createChat(chat);
    setChats((c) => [chat, ...c]);
    setView({ kind: "chat", id: chat.id, autoSend: text, autoAtts: atts });
  };

  const openChat = (id: string) => {
    const c = chats.find((x) => x.id === id);
    setView(c && isTeamChat(c) ? { kind: "run", id } : { kind: "chat", id });
  };

  const deleteChat = async (id: string) => {
    if (!window.confirm(t("confirmDelete"))) return;
    forgetRun(id);
    await store.deleteChat(id);
    await store.deleteSubtasks(id);
    if ((view.kind === "chat" || view.kind === "run") && view.id === id) setView({ kind: "home" });
    refreshData();
  };

  const needsOnboarding = loaded && (!prefs.onboarded || !providers.find((p) => p.id === "polza")?.hasKey);

  return (
    <div className="app">
      <div className="glow a" aria-hidden="true" />
      <div className="glow b" aria-hidden="true" />
      <TitleBar t={t} />
      <ConfirmDialog t={t} />
      {!updHidden && <UpdateBanner t={t} state={upd} onState={setUpd} onDismiss={() => setUpdHidden(true)} />}
      {!loaded ? null : needsOnboarding ? (
        <Onboarding
          t={t} prefs={prefs} providers={providers} onPrefs={updatePrefs} onProvidersChanged={refreshProviders}
          onDone={() => { updatePrefs({ onboarded: true }); refreshData(); }}
        />
      ) : (
        <div className="layout">
          <Sidebar t={t} view={view} chats={chats} balance={balance} spentToday={spentToday} onNav={setView} onOpen={openChat} onDelete={deleteChat} />
          <main className="main">
            {view.kind === "home" && (
              <Home t={t} prefs={prefs} providers={providers} chats={chats} teams={teams} onPrefs={updatePrefs} onStart={startTask} onOpen={openChat} />
            )}
            {view.kind === "chat" && (
              <ChatView key={view.id} t={t} chatId={view.id} autoSend={view.autoSend} autoAtts={view.autoAtts} providers={providers} onChanged={refreshData} />
            )}
            {view.kind === "run" && <RunHost key={view.id} t={t} id={view.id} models={models} chats={chats} />}
            {view.kind === "teams" && (
              <TeamsView t={t} prefs={{ ...prefs, strongModel: models.strongModel, cheapModel: models.cheapModel }} providers={providers} onTeamsChanged={refreshTeams} />
            )}
            {view.kind === "memory" && <MemoryView t={t} />}
            {view.kind === "settings" && (
              <Settings
                t={t} prefs={prefs} providers={providers} onPrefs={updatePrefs} onProvidersChanged={refreshProviders}
                update={upd} onCheckUpdate={() => { setUpdHidden(false); runUpdateCheck(); }}
              />
            )}
          </main>
        </div>
      )}
    </div>
  );
}

function RunHost({ t, id, models, chats }: { t: ReturnType<typeof makeT>; id: string; models: Parameters<typeof getRun>[1]; chats: Chat[] }) {
  const [run, setRun] = useState<TeamRun | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let alive = true;
    getRun(id, models).then((r) => { if (!alive) return; if (r) setRun(r); else setMissing(true); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (missing) return <div className="home"><p className="err">{t("errorWord")}</p></div>;
  if (!run) return null;
  return <RunView t={t} run={run} title={chats.find((c) => c.id === id)?.title ?? run.task.slice(0, 70)} />;
}
