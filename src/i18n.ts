export type Lang = "ru" | "en" | "it";

const dict = {
  newTask: { ru: "Новая задача", en: "New task", it: "Nuova attività" },
  chats: { ru: "Задачи", en: "Tasks", it: "Attività" },
  sections: { ru: "Разделы", en: "Sections", it: "Sezioni" },
  settings: { ru: "Настройки", en: "Settings", it: "Impostazioni" },
  balance: { ru: "Баланс polza.ai", en: "polza.ai balance", it: "Saldo polza.ai" },
  available: { ru: "Доступно", en: "Available", it: "Disponibile" },
  hello: { ru: "Что сделаем, Влад?", en: "What shall we do, Vlad?", it: "Cosa facciamo, Vlad?" },
  placeholder: {
    ru: "Опишите задачу. Enter — отправить, Shift+Enter — новая строка",
    en: "Describe the task. Enter to send, Shift+Enter for a new line",
    it: "Descrivi l'attività. Invio per inviare, Maiusc+Invio per andare a capo",
  },
  start: { ru: "Запустить", en: "Start", it: "Avvia" },
  send: { ru: "Отправить", en: "Send", it: "Invia" },
  stop: { ru: "Стоп", en: "Stop", it: "Stop" },
  model: { ru: "Модель", en: "Model", it: "Modello" },
  provider: { ru: "Провайдер", en: "Provider", it: "Provider" },
  recent: { ru: "Последние задачи", en: "Recent tasks", it: "Attività recenti" },
  spent: { ru: "Потрачено", en: "Spent", it: "Spesi" },
  noChats: { ru: "Пока нет задач", en: "No tasks yet", it: "Ancora nessuna attività" },
  assistant: { ru: "Агент", en: "Agent", it: "Agente" },
  you: { ru: "Вы", en: "You", it: "Tu" },
  tokens: { ru: "токенов", en: "tokens", it: "token" },
  total: { ru: "Итого", en: "Total", it: "Totale" },
  messagePh: { ru: "Написать агенту…", en: "Message the agent…", it: "Scrivi all'agente…" },
  delete: { ru: "Удалить", en: "Delete", it: "Elimina" },
  confirmDelete: { ru: "Удалить задачу без возможности восстановления?", en: "Delete this task permanently?", it: "Eliminare definitivamente l'attività?" },
  minimize: { ru: "Свернуть", en: "Minimize", it: "Riduci" },
  maximize: { ru: "Развернуть", en: "Maximize", it: "Ingrandisci" },
  close: { ru: "Закрыть", en: "Close", it: "Chiudi" },
  stepOf: { ru: "Шаг {n} из 3", en: "Step {n} of 3", it: "Passo {n} di 3" },
  wzKeyTitle: { ru: "Подключим polza.ai", en: "Let's connect polza.ai", it: "Colleghiamo polza.ai" },
  wzKeyText: {
    ru: "Ключ хранится в защищённом хранилище Windows и отправляется только в polza.ai. Других OpenAI-совместимых провайдеров можно добавить позже в настройках.",
    en: "The key is kept in the Windows credential store and is sent only to polza.ai. You can add other OpenAI-compatible providers later in Settings.",
    it: "La chiave è conservata nell'archivio credenziali di Windows e viene inviata solo a polza.ai. Altri provider compatibili con OpenAI si aggiungono poi nelle Impostazioni.",
  },
  apiKey: { ru: "API-ключ", en: "API key", it: "Chiave API" },
  keyPh: { ru: "Вставьте ключ из личного кабинета", en: "Paste the key from your dashboard", it: "Incolla la chiave dalla dashboard" },
  check: { ru: "Проверить", en: "Check", it: "Verifica" },
  checking: { ru: "Проверяю…", en: "Checking…", it: "Verifico…" },
  keyOk: { ru: "Ключ работает · моделей: {n}", en: "Key works · models: {n}", it: "La chiave funziona · modelli: {n}" },
  whereKey: { ru: "Где взять ключ? Открыть кабинет polza.ai", en: "Where to get a key? Open the polza.ai dashboard", it: "Dove trovo la chiave? Apri la dashboard polza.ai" },
  wzLookTitle: { ru: "Язык и вид", en: "Language and look", it: "Lingua e aspetto" },
  language: { ru: "Язык интерфейса", en: "Interface language", it: "Lingua dell'interfaccia" },
  theme: { ru: "Тема", en: "Theme", it: "Tema" },
  dark: { ru: "Тёмная", en: "Dark", it: "Scuro" },
  light: { ru: "Светлая", en: "Light", it: "Chiaro" },
  accent: { ru: "Акцентный цвет", en: "Accent color", it: "Colore d'accento" },
  wzModelTitle: { ru: "Модель по умолчанию", en: "Default model", it: "Modello predefinito" },
  wzModelText: {
    ru: "Её получит агент, если не выбрать другую. Автовыбор модели по сложности задачи появится вместе с командами агентов.",
    en: "The agent uses it unless you pick another one. Automatic model choice by task difficulty comes with agent teams.",
    it: "L'agente la usa se non ne scegli un'altra. La scelta automatica in base alla difficoltà arriverà con i team di agenti.",
  },
  searchModel: { ru: "Начните вводить: claude, deepseek, qwen…", en: "Start typing: claude, deepseek, qwen…", it: "Inizia a scrivere: claude, deepseek, qwen…" },
  back: { ru: "Назад", en: "Back", it: "Indietro" },
  next: { ru: "Далее", en: "Next", it: "Avanti" },
  begin: { ru: "Начать работу", en: "Get started", it: "Inizia" },
  providers: { ru: "Провайдеры", en: "Providers", it: "Provider" },
  addProvider: { ru: "Добавить OpenAI-совместимый", en: "Add OpenAI-compatible", it: "Aggiungi compatibile OpenAI" },
  name: { ru: "Название", en: "Name", it: "Nome" },
  baseUrl: { ru: "Base URL", en: "Base URL", it: "Base URL" },
  save: { ru: "Сохранить", en: "Save", it: "Salva" },
  saved: { ru: "Сохранено", en: "Saved", it: "Salvato" },
  hasKey: { ru: "ключ есть", en: "key set", it: "chiave presente" },
  noKey: { ru: "нет ключа", en: "no key", it: "nessuna chiave" },
  changeKey: { ru: "Сменить ключ", en: "Change key", it: "Cambia chiave" },
  appearance: { ru: "Внешний вид", en: "Appearance", it: "Aspetto" },
  defaults: { ru: "По умолчанию", en: "Defaults", it: "Predefiniti" },
  comingSoon: {
    ru: "Команды агентов, инструменты и память появятся в следующих сборках.",
    en: "Agent teams, tools and memory arrive in the next builds.",
    it: "Team di agenti, strumenti e memoria arriveranno nelle prossime versioni.",
  },
  stopped: { ru: "остановлено", en: "stopped", it: "interrotto" },
  errorWord: { ru: "Ошибка", en: "Error", it: "Errore" },
} as const;

export type Key = keyof typeof dict;

export function makeT(lang: Lang) {
  return (key: Key, vars?: Record<string, string | number>) => {
    let s: string = dict[key][lang] ?? dict[key].ru;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
    return s;
  };
}
export type T = ReturnType<typeof makeT>;
