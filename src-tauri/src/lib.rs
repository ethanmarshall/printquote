//! Desktop shell for PrintQuote. The UI is the same web build; Rust only adds two things the
//! webview cannot do: native "Save as" for exports and running a local slicer CLI.

mod slicer;

use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

fn header(req: &Request<'_>, name: &str) -> Result<String, String> {
    let raw = req
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| format!("missing header {name}"))?;
    urlencoding::decode(raw).map(|s| s.into_owned()).map_err(|e| e.to_string())
}

fn body(req: &Request<'_>) -> Result<Vec<u8>, String> {
    match req.body() {
        InvokeBody::Raw(data) => Ok(data.clone()),
        _ => Err("expected a binary body".into()),
    }
}

/// Shows a native save dialog and writes the bytes. The path is chosen by the user in the
/// dialog, never by the web content, so the frontend cannot write arbitrary files.
#[tauri::command]
async fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<bool, String> {
    let data = body(&request)?;
    let name = header(&request, "x-file-name")?;
    let ext = std::path::Path::new(&name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_string();
    let mut dialog = app.dialog().file().set_file_name(&name);
    if !ext.is_empty() {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    let picked = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file())
        .await
        .map_err(|e| e.to_string())?;
    match picked {
        Some(fp) => {
            let path = fp.into_path().map_err(|e| e.to_string())?;
            std::fs::write(&path, data).map_err(|e| format!("could not write {}: {e}", path.display()))?;
            Ok(true)
        }
        None => Ok(false),
    }
}

/// Runs PrusaSlicer, OrcaSlicer or Bambu Studio on an STL and returns time and filament from the G-code.
#[tauri::command]
async fn slicer_estimate(request: Request<'_>) -> Result<slicer::SlicerResult, String> {
    let stl = body(&request)?;
    let kind = header(&request, "x-slicer-kind")?;
    let exe = header(&request, "x-slicer-path")?;
    let config = header(&request, "x-config-path").unwrap_or_default();
    let extra: Vec<String> = header(&request, "x-slicer-args")
        .unwrap_or_default()
        .split('\n')
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    tauri::async_runtime::spawn_blocking(move || slicer::run(&kind, &exe, &config, &stl, &extra))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_file, slicer_estimate])
        .run(tauri::generate_context!())
        .expect("error while running PrintQuote");
}
