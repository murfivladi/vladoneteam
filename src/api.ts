import { invoke, Channel } from "@tauri-apps/api/core";

export interface Provider {
  id: string;
  name: string;
  baseUrl: string;
  hasKey: boolean;
  isPolza: boolean;
}

export interface ModelInfo {
  id: string;
  name?: string;
  [k: string]: unknown;
}

export interface Balance {
  amount: string;
  available: string;
  spentAmount?: string;
}

export type StreamEvent =
  | { type: "delta"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "usage"; promptTokens: number; completionTokens: number; costRub: number | null }
  | { type: "toolCalls"; calls: unknown[] }
  | { type: "done" }
  | { type: "error"; message: string };

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | unknown[] | null;
  [k: string]: unknown;
}

export const api = {
  providers: () => invoke<Provider[]>("providers_list"),
  saveProvider: (provider: { id: string; name: string; baseUrl: string }) =>
    invoke<void>("provider_save", { provider }),
  deleteProvider: (id: string) => invoke<void>("provider_delete", { id }),
  setKey: (id: string, key: string) => invoke<void>("key_set", { id, key }),
  deleteKey: (id: string) => invoke<void>("key_delete", { id }),
  models: (providerId: string) => invoke<ModelInfo[]>("models_list", { providerId }),
  balance: (providerId: string) => invoke<Balance | null>("balance", { providerId }),
  cancel: (streamId: string) => invoke<void>("chat_cancel", { streamId }),
  stream: (
    streamId: string,
    providerId: string,
    model: string,
    messages: unknown[],
    onEvent: (e: StreamEvent) => void,
    tools?: unknown[] | null,
  ) => {
    const ch = new Channel<StreamEvent>();
    ch.onmessage = onEvent;
    return invoke<void>("chat_stream", { streamId, providerId, model, messages, tools: tools ?? null, onEvent: ch });
  },
};

export function uid() {
  return crypto.randomUUID();
}

export function rub(v: number | null | undefined) {
  if (v == null || Number.isNaN(v)) return "—";
  const digits = Math.abs(v) < 1 ? 4 : 2;
  return `${v.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: digits })} ₽`;
}

export function errText(e: unknown) {
  return typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e);
}
