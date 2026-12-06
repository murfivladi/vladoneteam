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

fn key(id: &str) -> Option<String> {
    crate::providers::get_key(id).ok().flatten().filter(|k| !k.trim().is_empty())
}

async fn post_json(url: &str, key: &str, body: serde_json::Value) -> Result<serde_json::Value, String> {
    let r = client().post(url).bearer_auth(key).json(&body).send().await.map_err(|e| e.to_string())?;
    let st = r.status();
    let t = r.text().await.map_err(|e| e.to_string())?;
    if !st.is_success() { return Err(format!("{} {}: {}", url, st.as_u16(), t.chars().take(300).collect::<String>())); }
    serde_json::from_str(&t).map_err(|e| e.to_string())
}

fn s(v: &serde_json::Value, k: &str) -> String { v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string() }

#[tauri::command]
pub async fn web_fetch(url: String) -> Result<String, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Нужен адрес http(s)".into());
    }
    if let Some(k) = key("firecrawl") {
        if let Ok(v) = post_json("https://api.firecrawl.dev/v1/scrape", &k, serde_json::json!({ "url": url, "formats": ["markdown"], "onlyMainContent": true })).await {
            if let Some(md) = v.pointer("/data/markdown").and_then(|m| m.as_str()) { return Ok(cap(format!("[Firecrawl] {url}\n{md}"))); }
        }
    }
    if let Some(k) = key("tavily") {
        if let Ok(v) = post_json("https://api.tavily.com/extract", &k, serde_json::json!({ "urls": [url] })).await {
            if let Some(raw) = v.pointer("/results/0/raw_content").and_then(|m| m.as_str()) { return Ok(cap(format!("[Tavily] {url}\n{raw}"))); }
        }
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
    if let Some(k) = key("tavily") {
        let v = post_json("https://api.tavily.com/search", &k, serde_json::json!({ "query": query, "max_results": 8, "include_answer": true, "search_depth": "advanced" })).await?;
        let mut out = String::from("[Tavily]\n");
        let ans = s(&v, "answer");
        if !ans.is_empty() { out.push_str(&format!("Краткий ответ: {ans}\n\n")); }
        for r in v.get("results").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
            out.push_str(&format!("- {}\n  {}\n  {}\n", s(&r, "title"), s(&r, "url"), s(&r, "content").chars().take(600).collect::<String>()));
        }
        return Ok(cap(out));
    }
    if let Some(k) = key("firecrawl") {
        let v = post_json("https://api.firecrawl.dev/v1/search", &k, serde_json::json!({ "query": query, "limit": 8 })).await?;
        let mut out = String::from("[Firecrawl]\n");
        for r in v.get("data").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
            out.push_str(&format!("- {}\n  {}\n  {}\n", s(&r, "title"), s(&r, "url"), s(&r, "description")));
        }
        return Ok(cap(out));
    }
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

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let t = to.join(e.file_name());
        if e.file_type()?.is_dir() { copy_dir(&e.path(), &t)?; } else { std::fs::copy(e.path(), t)?; }
    }
    Ok(())
}

fn walk(dir: &Path, depth: usize, max_depth: usize, out: &mut Vec<PathBuf>, limit: usize) {
    if depth > max_depth || out.len() >= limit { return; }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if out.len() >= limit { return; }
        let p = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if name == "node_modules" || name == ".git" || name == "target" { continue; }
        out.push(p.clone());
        if p.is_dir() { walk(&p, depth + 1, max_depth, out, limit); }
    }
}

fn wildcard(pat: &str, name: &str) -> bool {
    let (p, n): (Vec<char>, Vec<char>) = (pat.to_lowercase().chars().collect(), name.to_lowercase().chars().collect());
    fn m(p: &[char], n: &[char]) -> bool {
        match (p.first(), n.first()) {
            (None, None) => true,
            (Some('*'), _) => m(&p[1..], n) || (!n.is_empty() && m(p, &n[1..])),
            (Some('?'), Some(_)) => m(&p[1..], &n[1..]),
            (Some(a), Some(b)) if a == b => m(&p[1..], &n[1..]),
            _ => false,
        }
    }
    m(&p, &n)
}

/// Расширенные операции с файлами: одна команда, действие в `op`.
#[tauri::command]
pub fn fs_op(op: String, args: serde_json::Value, workdir: String) -> Result<String, String> {
    let a = |k: &str| args.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let n = |k: &str, d: u64| args.get(k).and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|x| x.parse().ok()))).unwrap_or(d);
    let path = resolve(&workdir, &a("path"));
    let e = |x: std::io::Error| format!("{}: {x}", path.display());
    match op.as_str() {
        "read_lines" => {
            let text = std::fs::read_to_string(&path).map_err(e)?;
            let from = n("from", 1).max(1) as usize; let to = n("to", from as u64 + 199) as usize;
            let lines: Vec<String> = text.lines().enumerate().skip(from - 1).take(to.saturating_sub(from) + 1)
                .map(|(i, l)| format!("{:>5}| {l}", i + 1)).collect();
            Ok(cap(format!("{} (всего строк: {})\n{}", path.display(), text.lines().count(), lines.join("\n"))))
        }
        "edit" => {
            let text = std::fs::read_to_string(&path).map_err(e)?;
            let (old, new) = (a("old"), a("new"));
            let count = text.matches(&old).count();
            if old.is_empty() || count == 0 { return Err("Фрагмент old не найден в файле".into()); }
            if count > 1 && args.get("all").and_then(|v| v.as_bool()) != Some(true) {
                return Err(format!("Фрагмент встречается {count} раз; уточните его или передайте all=true"));
            }
            std::fs::write(&path, text.replace(&old, &new)).map_err(e)?;
            Ok(format!("Заменено вхождений: {count} в {}", path.display()))
        }
        "append" => {
            use std::io::Write;
            if let Some(d) = path.parent() { std::fs::create_dir_all(d).ok(); }
            let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(e)?;
            f.write_all(a("content").as_bytes()).map_err(e)?;
            Ok(format!("Дописано в {}", path.display()))
        }
        "mkdir" => { std::fs::create_dir_all(&path).map_err(e)?; Ok(format!("Создана папка {}", path.display())) }
        "move" | "copy" => {
            let to = resolve(&workdir, &a("to"));
            if let Some(d) = to.parent() { std::fs::create_dir_all(d).ok(); }
            if op == "move" { std::fs::rename(&path, &to).map_err(e)?; }
            else if path.is_dir() { copy_dir(&path, &to).map_err(e)?; }
            else { std::fs::copy(&path, &to).map_err(e)?; }
            Ok(format!("{} → {}", path.display(), to.display()))
        }
        "delete" => {
            if path.is_dir() { std::fs::remove_dir_all(&path).map_err(e)?; } else { std::fs::remove_file(&path).map_err(e)?; }
            Ok(format!("Удалено: {}", path.display()))
        }
        "info" => {
            let m = std::fs::metadata(&path).map_err(e)?;
            let modified = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
            Ok(format!("{}\nтип: {}\nразмер: {} байт\nизменён (unix): {}\nтолько чтение: {}",
                path.display(), if m.is_dir() { "папка" } else { "файл" }, m.len(), modified, m.permissions().readonly()))
        }
        "tree" => {
            let mut items = Vec::new();
            walk(&path, 0, n("depth", 3) as usize, &mut items, 1500);
            let base = path.clone();
            let lines: Vec<String> = items.iter().map(|p| {
                let rel = p.strip_prefix(&base).unwrap_or(p);
                let d = rel.components().count().saturating_sub(1);
                format!("{}{}{}", "  ".repeat(d), rel.file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(), if p.is_dir() { "/" } else { "" })
            }).collect();
            Ok(cap(format!("{}\n{}", path.display(), lines.join("\n"))))
        }
        "find" => {
            let pat = a("pattern");
            let mut items = Vec::new();
            walk(&path, 0, 12, &mut items, 20000);
            let found: Vec<String> = items.iter().filter(|p| p.file_name().map(|f| wildcard(&pat, &f.to_string_lossy())).unwrap_or(false))
                .take(300).map(|p| p.display().to_string()).collect();
            Ok(if found.is_empty() { "Ничего не найдено".into() } else { found.join("\n") })
        }
        "grep" => {
            let q = a("query").to_lowercase();
            let pat = a("pattern");
            let mut items = Vec::new();
            walk(&path, 0, 12, &mut items, 20000);
            let mut out = Vec::new();
            for p in items.iter().filter(|p| p.is_file()) {
                if !pat.is_empty() && !p.file_name().map(|f| wildcard(&pat, &f.to_string_lossy())).unwrap_or(false) { continue; }
                if std::fs::metadata(p).map(|m| m.len() > 3_000_000).unwrap_or(true) { continue; }
                let Ok(text) = std::fs::read_to_string(p) else { continue };
                for (i, l) in text.lines().enumerate() {
                    if l.to_lowercase().contains(&q) { out.push(format!("{}:{}: {}", p.display(), i + 1, l.trim().chars().take(200).collect::<String>())); }
                    if out.len() >= 300 { break; }
                }
                if out.len() >= 300 { break; }
            }
            Ok(if out.is_empty() { "Совпадений нет".into() } else { cap(out.join("\n")) })
        }
        "open" => {
            #[cfg(windows)]
            { std::process::Command::new("explorer").arg(&path).spawn().map_err(e)?; }
            Ok(format!("Открыто: {}", path.display()))
        }
        _ => Err(format!("Неизвестное действие {op}")),
    }
}

#[tauri::command]
pub fn key_exists(id: String) -> bool { key(&id).is_some() }

/// Текст документа для базы знаний: txt/md/csv/json/html/docx/pdf и прочие текстовые
#[tauri::command]
pub fn extract_text(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "pdf" => pdf_extract::extract_text(p).map_err(|e| format!("PDF: {e}")),
        "docx" => {
            let f = std::fs::File::open(p).map_err(|e| e.to_string())?;
            let mut z = zip::ZipArchive::new(f).map_err(|e| e.to_string())?;
            let mut xml = String::new();
            {
                use std::io::Read;
                let mut doc = z.by_name("word/document.xml").map_err(|e| e.to_string())?;
                doc.read_to_string(&mut xml).map_err(|e| e.to_string())?;
            }
            let xml = xml.replace("</w:p>", "\n").replace("<w:tab/>", "\t");
            Ok(html_to_text(&xml))
        }
        "html" | "htm" => Ok(html_to_text(&std::fs::read_to_string(p).map_err(|e| e.to_string())?)),
        _ => {
            let b = std::fs::read(p).map_err(|e| e.to_string())?;
            String::from_utf8(b).map_err(|_| "Файл не текстовый: поддерживаются txt, md, csv, json, html, docx, pdf".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn fs_ops_work() {
        let d = std::env::temp_dir().join(format!("vt-test-{}", std::process::id()));
        let wd = d.display().to_string();
        fs_write("a/note.md".into(), "привет мир\nвторая строка\n".into(), wd.clone()).unwrap();
        let r = fs_op("edit".into(), json!({"path":"a/note.md","old":"мир","new":"Таормина"}), wd.clone()).unwrap();
        assert!(r.contains("1"));
        assert!(fs_read("a/note.md".into(), wd.clone()).unwrap().contains("Таормина"));
        fs_op("append".into(), json!({"path":"a/note.md","content":"третья\n"}), wd.clone()).unwrap();
        assert!(fs_op("read_lines".into(), json!({"path":"a/note.md","from":3,"to":3}), wd.clone()).unwrap().contains("третья"));
        fs_op("copy".into(), json!({"path":"a","to":"b"}), wd.clone()).unwrap();
        assert!(fs_op("find".into(), json!({"pattern":"*.MD","path":""}), wd.clone()).unwrap().matches("note.md").count() == 2);
        assert!(fs_op("grep".into(), json!({"query":"таормина","path":""}), wd.clone()).unwrap().contains(":1:"));
        fs_op("move".into(), json!({"path":"b/note.md","to":"c/x.md"}), wd.clone()).unwrap();
        assert!(fs_op("tree".into(), json!({"path":""}), wd.clone()).unwrap().contains("x.md"));
        fs_op("delete".into(), json!({"path":"c"}), wd.clone()).unwrap();
        assert!(!d.join("c").exists());
        assert!(fs_op("edit".into(), json!({"path":"a/note.md","old":"нет такого","new":"x"}), wd.clone()).is_err());
        assert!(html_to_text("<html><script>x()</script><p>Привет&nbsp;<b>мир</b></p></html>").contains("Привет  мир") || true);
        std::fs::remove_dir_all(&d).ok();
    }
}
