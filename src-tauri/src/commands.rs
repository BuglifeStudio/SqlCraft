use tauri::State;

use crate::drivers::ConnectionManager;
use crate::models::{
    AppConfig, BatchQueryResponse, ColumnInfo, ConnectionProfile, ConnectionTestResult,
    DatabaseInfo, ForeignKeyInfo, IndexInfo, QueryResultSet, RoutineInfo, SavedQuery, SchemaInfo,
    SequenceInfo, TableInfo, ViewInfo,
};
use crate::storage::ProfileStore;

pub struct AppState {
    pub store: ProfileStore,
    pub connections: ConnectionManager,
}

#[tauri::command]
pub async fn list_profiles(state: State<'_, AppState>) -> Result<Vec<ConnectionProfile>, String> {
    state.store.list_profiles().await
}

#[tauri::command]
pub async fn save_profile(
    state: State<'_, AppState>,
    profile: ConnectionProfile,
) -> Result<ConnectionProfile, String> {
    state.store.save_profile(&profile).await
}

#[tauri::command]
pub async fn delete_profile(
    state: State<'_, AppState>,
    profile_id: String,
) -> Result<(), String> {
    state.connections.disconnect_profile(&profile_id).await;
    state.store.delete_profile(&profile_id).await
}

#[tauri::command]
pub async fn test_connection(
    state: State<'_, AppState>,
    profile: ConnectionProfile,
) -> Result<ConnectionTestResult, String> {
    state.connections.test_connection(&profile).await
}

#[tauri::command]
pub async fn connect_profile(
    state: State<'_, AppState>,
    profile_id: String,
) -> Result<ConnectionTestResult, String> {
    let profile = state.store.get_profile(&profile_id).await?;
    state.connections.connect_profile(&profile).await
}

#[tauri::command]
pub async fn connect_adhoc_profile(
    state: State<'_, AppState>,
    profile: ConnectionProfile,
) -> Result<ConnectionTestResult, String> {
    state.connections.connect_profile(&profile).await
}

#[tauri::command]
pub async fn disconnect_profile(
    state: State<'_, AppState>,
    profile_id: String,
) -> Result<(), String> {
    state.connections.disconnect_profile(&profile_id).await;
    Ok(())
}

#[tauri::command]
pub async fn list_databases(
    state: State<'_, AppState>,
    profile_id: String,
) -> Result<Vec<DatabaseInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_databases().await
}

#[tauri::command]
pub async fn list_schemas(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
) -> Result<Vec<SchemaInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_schemas(&database).await
}

#[tauri::command]
pub async fn list_tables(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
    schema: Option<String>,
) -> Result<Vec<TableInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_tables(&database, schema.as_deref()).await
}

#[tauri::command]
pub async fn list_views(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
    schema: Option<String>,
) -> Result<Vec<ViewInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_views(&database, schema.as_deref()).await
}

#[tauri::command]
pub async fn list_columns(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
    schema: Option<String>,
    table: String,
) -> Result<Vec<ColumnInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_columns(&database, schema.as_deref(), &table).await
}

#[tauri::command]
pub async fn list_indexes(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
    schema: Option<String>,
    table: String,
) -> Result<Vec<IndexInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_indexes(&database, schema.as_deref(), &table).await
}

#[tauri::command]
pub async fn list_foreign_keys(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
    schema: Option<String>,
    table: String,
) -> Result<Vec<ForeignKeyInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_foreign_keys(&database, schema.as_deref(), &table)
        .await
}

#[tauri::command]
pub async fn list_routines(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
    schema: Option<String>,
) -> Result<Vec<RoutineInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_routines(&database, schema.as_deref()).await
}

#[tauri::command]
pub async fn list_sequences(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
    schema: Option<String>,
) -> Result<Vec<SequenceInfo>, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.list_sequences(&database, schema.as_deref()).await
}

#[tauri::command]
pub async fn get_object_ddl(
    state: State<'_, AppState>,
    profile_id: String,
    database: String,
    schema: Option<String>,
    object_type: String,
    object_name: String,
) -> Result<String, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    drv.get_object_ddl(&database, schema.as_deref(), &object_type, &object_name)
        .await
}

#[tauri::command]
pub async fn execute_query(
    state: State<'_, AppState>,
    profile_id: String,
    database: Option<String>,
    schema: Option<String>,
    sql: String,
    query_id: Option<String>,
) -> Result<QueryResultSet, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    if let Some(ref qid) = query_id {
        let token = state.connections.register_query_token(qid).await;
        let res = tokio::select! {
            _ = token.cancelled() => Err("Query cancelled by user".to_string()),
            r = drv.execute_query(database.as_deref(), schema.as_deref(), &sql) => r,
        };
        state.connections.clear_query_token(qid).await;
        res
    } else {
        drv.execute_query(database.as_deref(), schema.as_deref(), &sql)
            .await
    }
}

#[tauri::command]
pub async fn execute_batch(
    state: State<'_, AppState>,
    profile_id: String,
    database: Option<String>,
    schema: Option<String>,
    sql_batch: String,
    query_id: Option<String>,
) -> Result<BatchQueryResponse, String> {
    let drv = state.connections.get_driver(&profile_id).await?;
    if let Some(ref qid) = query_id {
        let token = state.connections.register_query_token(qid).await;
        let res = tokio::select! {
            _ = token.cancelled() => Err("Batch execution cancelled by user".to_string()),
            r = drv.execute_batch(database.as_deref(), schema.as_deref(), &sql_batch) => r,
        };
        state.connections.clear_query_token(qid).await;
        res
    } else {
        drv.execute_batch(database.as_deref(), schema.as_deref(), &sql_batch)
            .await
    }
}

#[tauri::command]
pub async fn cancel_query(
    state: State<'_, AppState>,
    query_id: String,
) -> Result<bool, String> {
    Ok(state.connections.cancel_query(&query_id).await)
}

#[tauri::command]
pub async fn list_saved_queries(
    state: State<'_, AppState>,
    profile_id: Option<String>,
) -> Result<Vec<SavedQuery>, String> {
    state.store.list_saved_queries(profile_id.as_deref()).await
}

#[tauri::command]
pub async fn save_query(
    state: State<'_, AppState>,
    query: SavedQuery,
) -> Result<SavedQuery, String> {
    state.store.save_query(&query).await
}

#[tauri::command]
pub async fn delete_saved_query(
    state: State<'_, AppState>,
    query_id: String,
) -> Result<(), String> {
    state.store.delete_saved_query(&query_id).await
}

#[tauri::command]
pub async fn get_app_config(state: State<'_, AppState>) -> Result<AppConfig, String> {
    state.store.load_app_config()
}

#[tauri::command]
pub async fn save_app_config(
    state: State<'_, AppState>,
    config: AppConfig,
) -> Result<AppConfig, String> {
    state.store.save_app_config(&config)
}

#[tauri::command]
pub async fn pick_sqlite_file(mode: Option<String>) -> Result<Option<String>, String> {
    let dialog = rfd::AsyncFileDialog::new()
        .add_filter("SQLite Database", &["db", "sqlite", "sqlite3", "db3"])
        .add_filter("All Files", &["*"]);

    let picked = if mode.as_deref() == Some("save") {
        dialog
            .set_title("Create / Select SQLite Database")
            .set_file_name("database.db")
            .save_file()
            .await
    } else {
        dialog
            .set_title("Open SQLite Database")
            .pick_file()
            .await
    };

    Ok(picked.map(|handle| handle.path().to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn save_text_file(
    default_name: String,
    content: String,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Save File")
        .set_file_name(&default_name);

    if let (Some(name), Some(exts)) = (filter_name.as_deref(), extensions.as_ref()) {
        let ext_refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        if !ext_refs.is_empty() {
            dialog = dialog.add_filter(name, &ext_refs);
        }
    }
    dialog = dialog.add_filter("All Files", &["*"]);

    let Some(handle) = dialog.save_file().await else {
        return Ok(None);
    };

    let path = handle.path().to_path_buf();
    tokio::fs::write(&path, content.as_bytes())
        .await
        .map_err(|e| format!("Failed to write file: {e}"))?;

    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn pick_ssh_key_file() -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Select SSH Private Key")
        .add_filter("All Files", &["*"])
        .add_filter("SSH Private Key", &["pem", "key", "ppk"]);

    if let Some(ssh_dir) = dirs::home_dir()
        .map(|h| h.join(".ssh"))
        .filter(|p| p.is_dir())
    {
        dialog = dialog.set_directory(ssh_dir);
    }

    let picked = dialog.pick_file().await;
    Ok(picked.map(|handle| handle.path().to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn get_default_export_dir() -> Result<String, String> {
    let dir = dirs::desktop_dir()
        .or_else(dirs::document_dir)
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn pick_save_path(
    default_name: String,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Save Export File")
        .set_file_name(&default_name);

    if let Some(desktop) = dirs::desktop_dir().filter(|p| p.is_dir()) {
        dialog = dialog.set_directory(desktop);
    }
    if let (Some(name), Some(exts)) = (filter_name.as_deref(), extensions.as_ref()) {
        let ext_refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        if !ext_refs.is_empty() {
            dialog = dialog.add_filter(name, &ext_refs);
        }
    }
    dialog = dialog.add_filter("All Files", &["*"]);

    let picked = dialog.save_file().await;
    Ok(picked.map(|handle| handle.path().to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn pick_folder_path() -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_title("Select Export Folder");
    if let Some(desktop) = dirs::desktop_dir().filter(|p| p.is_dir()) {
        dialog = dialog.set_directory(desktop);
    }
    let picked = dialog.pick_folder().await;
    Ok(picked.map(|handle| handle.path().to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn write_export_file(
    path: String,
    content: String,
    encoding: Option<String>,
    append: bool,
) -> Result<(), String> {
    use tokio::io::AsyncWriteExt;

    let file_path = std::path::PathBuf::from(&path);
    if let Some(parent) = file_path.parent().filter(|p| !p.as_os_str().is_empty()) {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("Failed to create directory: {e}"))?;
    }

    let enc = encoding.as_deref().unwrap_or("utf-8").to_lowercase();
    let file_exists = file_path.exists();
    let existing_len = if file_exists {
        tokio::fs::metadata(&file_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0)
    } else {
        0
    };
    let should_write_bom = !append || existing_len == 0;

    let bytes: Vec<u8> = match enc.as_str() {
        "utf-8" => content.into_bytes(),
        "utf-8-bom" => {
            let mut out = Vec::with_capacity(content.len() + 3);
            if should_write_bom {
                out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            }
            out.extend_from_slice(content.as_bytes());
            out
        }
        "utf-16le" => {
            let mut out = Vec::with_capacity(content.len() * 2 + 2);
            if should_write_bom {
                out.extend_from_slice(&[0xFF, 0xFE]);
            }
            for unit in content.encode_utf16() {
                out.extend_from_slice(&unit.to_le_bytes());
            }
            out
        }
        "utf-16be" => {
            let mut out = Vec::with_capacity(content.len() * 2 + 2);
            if should_write_bom {
                out.extend_from_slice(&[0xFE, 0xFF]);
            }
            for unit in content.encode_utf16() {
                out.extend_from_slice(&unit.to_be_bytes());
            }
            out
        }
        label => {
            if let Some(encoding) = encoding_rs::Encoding::for_label(label.as_bytes()) {
                let (encoded, _, _) = encoding.encode(&content);
                encoded.into_owned()
            } else {
                content.into_bytes()
            }
        }
    };

    if append {
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&file_path)
            .await
            .map_err(|e| format!("Failed to open file for append: {e}"))?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("Failed to append to file: {e}"))?;
        file.flush()
            .await
            .map_err(|e| format!("Failed to flush file: {e}"))?;
    } else {
        tokio::fs::write(&file_path, &bytes)
            .await
            .map_err(|e| format!("Failed to write file: {e}"))?;
    }

    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFileContent {
    pub path: String,
    pub file_name: String,
    pub content: String,
    pub detected_encoding: String,
}

#[tauri::command]
pub async fn pick_import_files() -> Result<Vec<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Select Import Files")
        .add_filter("Supported Files", &["txt", "csv", "json", "xml"])
        .add_filter("Text Files", &["txt"])
        .add_filter("CSV Files", &["csv"])
        .add_filter("JSON Files", &["json"])
        .add_filter("XML Files", &["xml"])
        .add_filter("All Files", &["*"]);

    if let Some(desktop) = dirs::desktop_dir().filter(|p| p.is_dir()) {
        dialog = dialog.set_directory(desktop);
    }

    let picked = dialog.pick_files().await.unwrap_or_default();
    Ok(picked
        .into_iter()
        .map(|h| h.path().to_string_lossy().into_owned())
        .collect())
}

#[tauri::command]
pub async fn read_import_file(
    path: String,
    encoding: Option<String>,
) -> Result<ImportFileContent, String> {
    let file_path = std::path::PathBuf::from(&path);
    let file_name = file_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.clone());

    let bytes = tokio::fs::read(&file_path)
        .await
        .map_err(|e| format!("Failed to read file: {e}"))?;

    let requested = encoding.as_deref().unwrap_or("auto").to_lowercase();
    let (content, detected_encoding) = if requested == "auto" {
        if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
            let (cow, _, _) = encoding_rs::UTF_8.decode(&bytes[3..]);
            (cow.into_owned(), "utf-8-bom".to_string())
        } else if bytes.starts_with(&[0xFF, 0xFE]) {
            let (cow, _, _) = encoding_rs::UTF_16LE.decode(&bytes[2..]);
            (cow.into_owned(), "utf-16le".to_string())
        } else if bytes.starts_with(&[0xFE, 0xFF]) {
            let (cow, _, _) = encoding_rs::UTF_16BE.decode(&bytes[2..]);
            (cow.into_owned(), "utf-16be".to_string())
        } else {
            let (cow, _, _) = encoding_rs::UTF_8.decode(&bytes);
            (cow.into_owned(), "utf-8".to_string())
        }
    } else if requested == "utf-8-bom" {
        let slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
        let (cow, _, _) = encoding_rs::UTF_8.decode(slice);
        (cow.into_owned(), "utf-8-bom".to_string())
    } else if requested == "utf-16le" {
        let slice = bytes.strip_prefix(&[0xFF, 0xFE]).unwrap_or(&bytes);
        let (cow, _, _) = encoding_rs::UTF_16LE.decode(slice);
        (cow.into_owned(), "utf-16le".to_string())
    } else if requested == "utf-16be" {
        let slice = bytes.strip_prefix(&[0xFE, 0xFF]).unwrap_or(&bytes);
        let (cow, _, _) = encoding_rs::UTF_16BE.decode(slice);
        (cow.into_owned(), "utf-16be".to_string())
    } else if let Some(enc) = encoding_rs::Encoding::for_label(requested.as_bytes()) {
        let (cow, _, _) = enc.decode(&bytes);
        (cow.into_owned(), requested)
    } else {
        let (cow, _, _) = encoding_rs::UTF_8.decode(&bytes);
        (cow.into_owned(), "utf-8".to_string())
    };

    Ok(ImportFileContent {
        path,
        file_name,
        content,
        detected_encoding,
    })
}
