//! Провайдеры моделей (polza.ai + любые OpenAI-совместимые) и их ключи.
//! Список провайдеров хранится в providers.json в папке настроек приложения,
//! а ключи — только в защищённом хранилище Windows (Credential Manager).

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const KEYRING_SERVICE: &str = "VladoneTeam";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub base_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderView {
    #[serde(flatten)]
    pub provider: Provider,
    pub has_key: bool,
    pub is_polza: bool,
}

pub fn default_providers() -> Vec<Provider> {
    vec![Provider {
        id: "polza".into(),
        name: "polza.ai".into(),
        base_url: "https://polza.ai/api/v1".into(),
    }]
}

pub fn is_polza(p: &Provider) -> bool {
    p.base_url.contains("polza.ai")
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("providers.json"))
}

pub fn load(app: &AppHandle) -> Result<Vec<Provider>, String> {
    let path = store_path(app)?;
    if !path.exists() {
        return Ok(default_providers());
    }
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut list: Vec<Provider> = serde_json::from_str(&text).unwrap_or_else(|_| default_providers());
    if !list.iter().any(|p| p.id == "polza") {
        list.insert(0, default_providers().remove(0));
    }
    Ok(list)
}

fn save(app: &AppHandle, list: &[Provider]) -> Result<(), String> {
    let path = store_path(app)?;
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

pub fn find(app: &AppHandle, id: &str) -> Result<Provider, String> {
    load(app)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("Провайдер «{id}» не найден"))
}

fn entry(id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, id).map_err(|e| e.to_string())
}

pub fn get_key(id: &str) -> Result<Option<String>, String> {
    match entry(id)?.get_password() {
        Ok(k) => Ok(Some(k)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn providers_list(app: AppHandle) -> Result<Vec<ProviderView>, String> {
    Ok(load(&app)?
        .into_iter()
        .map(|p| ProviderView {
            has_key: matches!(get_key(&p.id), Ok(Some(_))),
            is_polza: is_polza(&p),
            provider: p,
        })
        .collect())
}

#[tauri::command]
pub fn provider_save(app: AppHandle, provider: Provider) -> Result<(), String> {
    let base = provider.base_url.trim().trim_end_matches('/').to_string();
    if !(base.starts_with("https://") || base.starts_with("http://")) {
        return Err("Адрес должен начинаться с https:// или http://".into());
    }
    let mut list = load(&app)?;
    let p = Provider { base_url: base, ..provider };
    match list.iter_mut().find(|x| x.id == p.id) {
        Some(x) => *x = p,
        None => list.push(p),
    }
    save(&app, &list)
}

#[tauri::command]
pub fn provider_delete(app: AppHandle, id: String) -> Result<(), String> {
    if id == "polza" {
        return Err("polza.ai удалить нельзя, можно только сменить ключ".into());
    }
    let list: Vec<Provider> = load(&app)?.into_iter().filter(|p| p.id != id).collect();
    let _ = entry(&id).and_then(|e| e.delete_credential().map_err(|e| e.to_string()));
    save(&app, &list)
}

#[tauri::command]
pub fn key_set(id: String, key: String) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("Ключ пустой".into());
    }
    entry(&id)?.set_password(key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn key_delete(id: String) -> Result<(), String> {
    match entry(&id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
