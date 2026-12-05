//! Запросы к OpenAI-совместимым API: список моделей, баланс polza, потоковый чат.

use crate::providers::{self, Provider};
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

pub struct LlmState {
    client: reqwest::Client,
    streams: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl Default for LlmState {
    fn default() -> Self {
        Self {
            client: reqwest::Client::builder()
                .user_agent("VladoneTeam/0.1")
                .connect_timeout(std::time::Duration::from_secs(20))
                .build()
                .expect("http client"),
            streams: Mutex::new(HashMap::new()),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum StreamEvent {
    Delta { text: String },
    Reasoning { text: String },
    #[serde(rename_all = "camelCase")]
    Usage {
        prompt_tokens: u64,
        completion_tokens: u64,
        cost_rub: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    ToolCalls { calls: Vec<Value> },
    Done,
    Error { message: String },
}

fn key_for(p: &Provider) -> Result<String, String> {
    providers::get_key(&p.id)?.ok_or_else(|| format!("Нет API-ключа для «{}»", p.name))
}

/// Число может прийти и числом, и строкой.
fn as_f64(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn error_text(status: reqwest::StatusCode, body: &str) -> String {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| {
            v.pointer("/error/message")
                .or_else(|| v.get("message"))
                .and_then(|m| m.as_str().map(String::from))
        })
        .unwrap_or_else(|| body.chars().take(300).collect());
    format!("Ошибка {}: {}", status.as_u16(), detail)
}

#[tauri::command]
pub async fn models_list(
    app: AppHandle,
    state: State<'_, LlmState>,
    provider_id: String,
) -> Result<Vec<Value>, String> {
    let p = providers::find(&app, &provider_id)?;
    let key = key_for(&p)?;
    let mut url = format!("{}/models", p.base_url);
    if providers::is_polza(&p) {
        url.push_str("?type=chat");
    }
    let resp = state
        .client
        .get(&url)
        .bearer_auth(key)
        .send()
        .await
        .map_err(|e| format!("Нет связи с {}: {e}", p.name))?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(error_text(status, &body));
    }
    let v: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let data = v.get("data").cloned().unwrap_or(v);
    Ok(data.as_array().cloned().unwrap_or_default())
}

/// Баланс есть только у polza.ai: GET /api/v2/balance.
#[tauri::command]
pub async fn balance(
    app: AppHandle,
    state: State<'_, LlmState>,
    provider_id: String,
) -> Result<Option<Value>, String> {
    let p = providers::find(&app, &provider_id)?;
    if !providers::is_polza(&p) {
        return Ok(None);
    }
    let key = key_for(&p)?;
    let url = format!("{}/v2/balance", p.base_url.trim_end_matches("/v1"));
    let resp = state
        .client
        .get(&url)
        .bearer_auth(key)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(error_text(status, &body));
    }
    serde_json::from_str(&body).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn chat_cancel(state: State<'_, LlmState>, stream_id: String) {
    if let Some(flag) = state.streams.lock().unwrap().get(&stream_id) {
        flag.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn chat_stream(
    app: AppHandle,
    state: State<'_, LlmState>,
    stream_id: String,
    provider_id: String,
    model: String,
    messages: Vec<Value>,
    tools: Option<Value>,
    on_event: Channel<StreamEvent>,
) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    state
        .streams
        .lock()
        .unwrap()
        .insert(stream_id.clone(), cancel.clone());

    let result = run_stream(&app, &state, &provider_id, &model, messages, tools, &on_event, &cancel).await;
    state.streams.lock().unwrap().remove(&stream_id);

    match result {
        Ok(()) => {
            let _ = on_event.send(StreamEvent::Done);
            Ok(())
        }
        Err(message) => {
            let _ = on_event.send(StreamEvent::Error { message: message.clone() });
            Err(message)
        }
    }
}

async fn run_stream(
    app: &AppHandle,
    state: &LlmState,
    provider_id: &str,
    model: &str,
    messages: Vec<Value>,
    tools: Option<Value>,
    on_event: &Channel<StreamEvent>,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let p = providers::find(app, provider_id)?;
    let key = key_for(&p)?;
    let mut body = json!({ "model": model, "messages": messages, "stream": true });
    if let Some(t) = tools.filter(|t| t.as_array().map(|a| !a.is_empty()).unwrap_or(false)) {
        body["tools"] = t;
    }
    if !providers::is_polza(&p) {
        // polza присылает usage в последнем чанке сама, остальным нужно попросить
        body["stream_options"] = json!({ "include_usage": true });
    }

    let resp = state
        .client
        .post(format!("{}/chat/completions", p.base_url))
        .bearer_auth(key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Нет связи с {}: {e}", p.name))?;

    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        return Err(error_text(status, &text));
    }

    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut calls: Vec<Value> = Vec::new();
    let flush = |calls: &mut Vec<Value>| {
        if !calls.is_empty() {
            let _ = on_event.send(StreamEvent::ToolCalls { calls: std::mem::take(calls) });
        }
    };
    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::SeqCst) {
            return Ok(());
        }
        let chunk = chunk.map_err(|e| format!("Поток прервался: {e}"))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(pos) = buf.find('\n') {
            let line: String = buf.drain(..=pos).collect();
            let line = line.trim();
            let Some(data) = line.strip_prefix("data:") else { continue };
            let data = data.trim();
            if data == "[DONE]" {
                flush(&mut calls);
                return Ok(());
            }
            let Ok(v) = serde_json::from_str::<Value>(data) else { continue };

            if let Some(msg) = v.pointer("/error/message").and_then(|m| m.as_str()) {
                return Err(msg.to_string());
            }
            if let Some(text) = v
                .pointer("/choices/0/delta/content")
                .and_then(|t| t.as_str())
                .filter(|t| !t.is_empty())
            {
                let _ = on_event.send(StreamEvent::Delta { text: text.to_string() });
            }
            if let Some(r) = v.pointer("/choices/0/delta/reasoning_content")
                .or_else(|| v.pointer("/choices/0/delta/reasoning"))
                .and_then(|t| t.as_str())
                .filter(|t| !t.is_empty())
            {
                let _ = on_event.send(StreamEvent::Reasoning { text: r.to_string() });
            }
            if let Some(tcs) = v.pointer("/choices/0/delta/tool_calls").and_then(|t| t.as_array()) {
                for tc in tcs {
                    let idx = tc.get("index").and_then(|i| i.as_u64()).unwrap_or(calls.len() as u64) as usize;
                    while calls.len() <= idx {
                        calls.push(json!({ "id": "", "type": "function", "function": { "name": "", "arguments": "" } }));
                    }
                    let c = &mut calls[idx];
                    if let Some(id) = tc.get("id").and_then(|x| x.as_str()) { c["id"] = json!(id); }
                    if let Some(n) = tc.pointer("/function/name").and_then(|x| x.as_str()) {
                        let cur = c["function"]["name"].as_str().unwrap_or("").to_string();
                        c["function"]["name"] = json!(cur + n);
                    }
                    if let Some(a) = tc.pointer("/function/arguments").and_then(|x| x.as_str()) {
                        let cur = c["function"]["arguments"].as_str().unwrap_or("").to_string();
                        c["function"]["arguments"] = json!(cur + a);
                    }
                }
            }
            if let Some(u) = v.get("usage").filter(|u| u.is_object()) {
                let cost = u
                    .get("cost_rub")
                    .and_then(as_f64)
                    .or_else(|| u.get("cost").and_then(as_f64));
                let _ = on_event.send(StreamEvent::Usage {
                    prompt_tokens: u.get("prompt_tokens").and_then(|x| x.as_u64()).unwrap_or(0),
                    completion_tokens: u.get("completion_tokens").and_then(|x| x.as_u64()).unwrap_or(0),
                    cost_rub: cost,
                });
            }
        }
    }
    flush(&mut calls);
    Ok(())
}
