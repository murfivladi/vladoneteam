//! Инструменты агентов: интернет, команды, файлы, вложения.

use base64::Engine;
use std::path::{Path, PathBuf};
use std::time::Duration;

const MAX_OUT: usize = 30_000;

fn cap(mut s: String) -> String {
    if s.len() > MAX_OUT {
        let mut cut = MAX_OUT;
        while !s.is_char_boundary(cut) { cut -= 1; }
        s.truncate(cut);
        s.push_str("\n…[обрезано]");
    }
    s
}

fn resolve(workdir: &str, path: &str) -> PathBuf {
    let p = Path::new(path);
    if p.is_absolute() { p.to_path_buf() } else { Path::new(workdir).join(p) }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) VladoneTeam/0.3")
        .timeout(Duration::from_secs(30))
        .build()
        .expect("http")
}

/// Грубое превращение HTML в текст
fn html_to_text(html: &str) -> String {
    let mut s = html.to_string();
    for tag in ["script", "style", "noscript", "svg", "head"] {
        loop {
            let lower = s.to_lowercase();
            let Some(a) = lower.find(&format!("<{tag}")) else { break };
            let end = format!("</{tag}>");
            match lower[a..].find(&end) {
                Some(b) => s.replace_range(a..a + b + end.len(), " "),
                None => { s.truncate(a); break }
            }
        }
    }
    let mut out = String::with_capacity(s.len() / 2);
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => { in_tag = true; out.push(' '); }
            '>' => in_tag = false,
            c if !in_tag => out.push(c),
            _ => {}
        }
    }
    let out = out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">");
    let mut lines: Vec<String> = Vec::new();
    for l in out.lines() {
        let t = l.split_whitespace().collect::<Vec<_>>().join(" ");
        if !t.is_empty() { lines.push(t); }
    }
    lines.join("\n")
}

#[tauri::command]
pub async fn web_fetch(url: String) -> Result<String, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Нужен адрес http(s)".into());
    }
    let resp = client().get(&url).send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let ct = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    let text = if ct.contains("html") { html_to_text(&body) } else { body };
    Ok(cap(format!("HTTP {}\n{}", status.as_u16(), text)))
}

#[tauri::command]
pub async fn web_search(query: String) -> Result<String, String> {
    let resp = client()
        .post("https://html.duckduckgo.com/html/")
        .form(&[("q", query.as_str())])
        .send().await.map_err(|e| e.to_string())?;
    let html = resp.text().await.map_err(|e| e.to_string())?;
    let mut results = Vec::new();
    for block in html.split("class=\"result__a\"").skip(1).take(8) {
        let href = block.split("href=\"").nth(1).and_then(|s| s.split('"').next()).unwrap_or("");
        let mut url = href.replace("&amp;", "&");
        if let Some(i) = url.find("uddg=") {
            let enc = url[i + 5..].split('&').next().unwrap_or("");
            url = urlencoding::decode(enc).map(|c| c.into_owned()).unwrap_or(url.clone());
        }
        let title = html_to_text(block.split('>').nth(1).and_then(|s| s.split("</a").next()).unwrap_or(""));
        let snippet = block.split("result__snippet").nth(1)
            .and_then(|s| s.split_once('>')).map(|(_, r)| r.split("</a").next().unwrap_or(""))
            .map(html_to_text).unwrap_or_default();
        results.push(format!("- {}\n  {}\n  {}", title.trim(), url, snippet.trim()));
    }
    if results.is_empty() { return Ok("Ничего не найдено".into()); }
    Ok(results.join("\n"))
}

#[tauri::command]
pub async fn run_command(command: String, workdir: String) -> Result<String, String> {
    std::fs::create_dir_all(&workdir).ok();
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = tokio::process::Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
            &format!("[Console]::OutputEncoding=[Text.Encoding]::UTF8; {command}")]);
        c.creation_flags(0x0800_0000); // без окна консоли
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = tokio::process::Command::new("sh");
        c.args(["-c", &command]);
        c
    };
    cmd.current_dir(&workdir).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(180), cmd.output())
        .await
        .map_err(|_| "Команда не уложилась в 3 минуты и была остановлена".to_string())?
        .map_err(|e| e.to_string())?;
    let mut s = format!("Код выхода: {}\n", out.status.code().unwrap_or(-1));
    s.push_str(&String::from_utf8_lossy(&out.stdout));
    let err = String::from_utf8_lossy(&out.stderr);
    if !err.trim().is_empty() { s.push_str("\n[stderr]\n"); s.push_str(&err); }
    Ok(cap(s))
}

#[tauri::command]
pub fn fs_read(path: String, workdir: String) -> Result<String, String> {
    let p = resolve(&workdir, &path);
    let bytes = std::fs::read(&p).map_err(|e| format!("{}: {e}", p.display()))?;
    Ok(cap(String::from_utf8_lossy(&bytes).into_owned()))
}

#[tauri::command]
pub fn fs_write(path: String, content: String, workdir: String) -> Result<String, String> {
    let p = resolve(&workdir, &path);
    if let Some(dir) = p.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    std::fs::write(&p, content.as_bytes()).map_err(|e| e.to_string())?;
    Ok(format!("Записано {} байт в {}", content.len(), p.display()))
}

#[tauri::command]
pub fn fs_list(path: String, workdir: String) -> Result<String, String> {
    let p = resolve(&workdir, if path.is_empty() { "." } else { &path });
    std::fs::create_dir_all(&workdir).ok();
    let mut items: Vec<String> = std::fs::read_dir(&p).map_err(|e| format!("{}: {e}", p.display()))?
        .filter_map(|e| e.ok())
        .take(500)
        .map(|e| {
            let md = e.metadata().ok();
            let dir = md.as_ref().map(|m| m.is_dir()).unwrap_or(false);
            let size = md.map(|m| m.len()).unwrap_or(0);
            if dir { format!("[папка] {}", e.file_name().to_string_lossy()) } else { format!("{} ({size} б)", e.file_name().to_string_lossy()) }
        })
        .collect();
    items.sort();
    Ok(format!("{}\n{}", p.display(), items.join("\n")))
}

/// Вложение: картинка → data URL, текст → содержимое, остальное — только путь
#[tauri::command]
pub fn read_attachment(path: String) -> Result<serde_json::Value, String> {
    let p = Path::new(&path);
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let meta = std::fs::metadata(p).map_err(|e| e.to_string())?;
    let mime = match ext.as_str() {
        "png" => Some("image/png"), "jpg" | "jpeg" => Some("image/jpeg"), "webp" => Some("image/webp"), "gif" => Some("image/gif"),
        _ => None,
    };
    if let Some(m) = mime {
        if meta.len() > 15_000_000 { return Err("Картинка больше 15 МБ".into()); }
        let b = std::fs::read(p).map_err(|e| e.to_string())?;
        let data = base64::engine::general_purpose::STANDARD.encode(b);
        return Ok(serde_json::json!({ "kind": "image", "name": name, "path": path, "dataUrl": format!("data:{m};base64,{data}") }));
    }
    let b = std::fs::read(p).map_err(|e| e.to_string())?;
    let text_like = meta.len() <= 400_000 && std::str::from_utf8(&b).is_ok();
    if text_like {
        return Ok(serde_json::json!({ "kind": "text", "name": name, "path": path, "text": String::from_utf8_lossy(&b) }));
    }
    Ok(serde_json::json!({ "kind": "file", "name": name, "path": path, "size": meta.len() }))
}

#[tauri::command]
pub fn default_workdir(app: tauri::AppHandle) -> String {
    use tauri::Manager;
    app.path().document_dir().map(|d| d.join("VladoneTeam")).unwrap_or_else(|_| PathBuf::from("VladoneTeam")).display().to_string()
}
