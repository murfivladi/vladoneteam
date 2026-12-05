import { useCallback, useEffect, useMemo, useState } from "react";
import { api, uid, type Balance, type Provider } from "./api";
import { store, type Chat } from "./db";
import { makeT, type Lang } from "./i18n";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { Home } from "./components/Home";
import { ChatView } from "./components/ChatView";
import { Settings } from "./components/Settings";
import { Onboarding } from "./components/Onboarding";
import { UpdateBanner } from "./components/UpdateBanner";
import { checkForUpdate, type UpdateState } from "./updater";

const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;

export interface Prefs {
  lang: Lang;
  theme: "dark" | "light";
  accent: string;
  providerId: string;
  model: string;
  onboarded: boolean;
}

export type View =
  | { kind: "home" }
  | { kind: "chat"; id: string; autoSend?: string }
  | { kind: "settings" };

const DEFAULT_PREFS: Prefs = { lang: "ru", theme: "dark", accent: "#8b7cff", providerId: "polza", model: "", onboarded: false };

function startOfDay() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [view, setView] = useState<View>({ kind: "home" });
  const [balance, setBalance] = useState<Balance | null>(null);
  const [spentToday, setSpentToday] = useState(0);
  const [upd, setUpd] = useState<UpdateState>({ kind: "idle" });
  const [updHidden, setUpdHidden] = useState(false);
  const t = useMemo(() => makeT(prefs.lang), [prefs.lang]);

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

  const refreshData = useCallback(async () => {
    setChats(await store.listChats());
    setSpentToday(await store.spentSince(startOfDay()));
    api.balance("polza").then(setBalance).catch(() => setBalance(null));
  }, []);

  useEffect(() => {
    (async () => {
      const s = await store.getSettings();
      setPrefs({
        lang: (s.lang as Lang) ?? DEFAULT_PREFS.lang,
        theme: (s.theme as Prefs["theme"]) ?? DEFAULT_PREFS.theme,
        accent: s.accent ?? DEFAULT_PREFS.accent,
        providerId: s.providerId ?? DEFAULT_PREFS.providerId,
        model: s.model ?? "",
        onboarded: s.onboarded === "1",
      });
      await refreshProviders();
      await refreshData();
      setLoaded(true);
    })();
  }, [refreshProviders, refreshData]);

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    document.documentElement.lang = prefs.lang;
    document.documentElement.style.setProperty("--accent", prefs.accent);
  }, [prefs.theme, prefs.lang, prefs.accent]);

  const updatePrefs = useCallback((p: Partial<Prefs>) => {
    setPrefs((prev) => ({ ...prev, ...p }));
    for (const [k, v] of Object.entries(p)) {
      store.setSetting(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
    }
  }, []);

  const startTask = async (text: string) => {
    const now = Date.now();
    const chat: Chat = {
      id: uid(),
      title: text.replace(/\s+/g, " ").slice(0, 70),
      provider_id: prefs.providerId,
      model: prefs.model,
      created_at: now,
      updated_at: now,
    };
    await store.createChat(chat);
    setChats((c) => [chat, ...c]);
    setView({ kind: "chat", id: chat.id, autoSend: text });
  };

  const deleteChat = async (id: string) => {
    if (!window.confirm(t("confirmDelete"))) return;
    await store.deleteChat(id);
    if (view.kind === "chat" && view.id === id) setView({ kind: "home" });
    refreshData();
  };

  const needsOnboarding = loaded && (!prefs.onboarded || !providers.find((p) => p.id === "polza")?.hasKey);

  return (
    <div className="app">
      <div className="glow a" aria-hidden="true" />
      <div className="glow b" aria-hidden="true" />
      <TitleBar t={t} />
      {!updHidden && <UpdateBanner t={t} state={upd} onState={setUpd} onDismiss={() => setUpdHidden(true)} />}
      {!loaded ? null : needsOnboarding ? (
        <Onboarding
          t={t}
          prefs={prefs}
          providers={providers}
          onPrefs={updatePrefs}
          onProvidersChanged={refreshProviders}
          onDone={() => { updatePrefs({ onboarded: true }); refreshData(); }}
        />
      ) : (
        <div className="layout">
          <Sidebar t={t} view={view} chats={chats} balance={balance} spentToday={spentToday} onNav={setView} onDelete={deleteChat} />
          <main className="main">
            {view.kind === "home" && (
              <Home t={t} prefs={prefs} providers={providers} chats={chats} onPrefs={updatePrefs} onStart={startTask} onNav={setView} />
            )}
            {view.kind === "chat" && (
              <ChatView key={view.id} t={t} chatId={view.id} autoSend={view.autoSend} providers={providers} onChanged={refreshData} />
            )}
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
