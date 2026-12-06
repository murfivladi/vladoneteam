mod llm;
mod tools;
mod providers;

use tauri_plugin_sql::{Migration, MigrationKind};

fn migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        description: "chats, messages, settings",
        sql: r#"
            CREATE TABLE IF NOT EXISTS chats (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                provider_id TEXT NOT NULL,
                model TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                model TEXT,
                prompt_tokens INTEGER,
                completion_tokens INTEGER,
                cost_rub REAL,
                error TEXT,
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
        "#,
        kind: MigrationKind::Up,
    },
    Migration {
        version: 2,
        description: "teams, subtasks, agent messages",
        sql: r#"
            CREATE TABLE IF NOT EXISTS teams (
                id TEXT PRIMARY KEY,
                data TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );
            ALTER TABLE chats ADD COLUMN team_json TEXT;
            ALTER TABLE chats ADD COLUMN status TEXT;
            ALTER TABLE messages ADD COLUMN agent_id TEXT;
            ALTER TABLE messages ADD COLUMN kind TEXT;
            ALTER TABLE messages ADD COLUMN meta TEXT;
            CREATE TABLE IF NOT EXISTS subtasks (
                id TEXT PRIMARY KEY,
                chat_id TEXT NOT NULL,
                idx INTEGER NOT NULL,
                title TEXT NOT NULL,
                assignee TEXT,
                status TEXT NOT NULL,
                result TEXT,
                cost_rub REAL,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_subtasks_chat ON subtasks(chat_id, idx);
        "#,
        kind: MigrationKind::Up,
    },
    Migration {
        version: 3,
        description: "memory, knowledge base, team board",
        sql: r#"
            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                source TEXT,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS kb_docs (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                path TEXT,
                chars INTEGER NOT NULL,
                chunks INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks USING fts5(doc_id UNINDEXED, name UNINDEXED, content, tokenize = 'unicode61 remove_diacritics 2');
            CREATE TABLE IF NOT EXISTS board (
                id TEXT PRIMARY KEY,
                chat_id TEXT NOT NULL,
                author TEXT,
                text TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_board_chat ON board(chat_id, created_at);
        "#,
        kind: MigrationKind::Up,
    }]
}

/// Чтение и запись текстового файла по пути, который пользователь сам выбрал в диалоге.
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:vladoneteam.db", migrations())
                .build(),
        )
        .manage(llm::LlmState::default())
        .invoke_handler(tauri::generate_handler![
            providers::providers_list,
            providers::provider_save,
            providers::provider_delete,
            providers::key_set,
            providers::key_delete,
            llm::models_list,
            llm::balance,
            llm::chat_stream,
            llm::chat_cancel,
            read_text_file,
            tools::web_fetch,
            tools::web_search,
            tools::run_command,
            tools::fs_read,
            tools::fs_write,
            tools::fs_list,
            tools::fs_op,
            tools::key_exists,
            tools::read_attachment,
            tools::default_workdir,
            tools::extract_text,
            write_text_file,
        ])
        .run(tauri::generate_context!())
        .expect("ошибка запуска VladoneTeam");
}
