// Tabs on disk: <resources>/tabs/<id>/ with tab.json. The frontend checks the manifest itself;
// here we only list, copy, remove and read files, and keep paths inside the tab's folder.

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

const SKIP: &[&str] = &[".git", "node_modules", "__pycache__", ".DS_Store"];
const MAX_FILES: usize = 2000;

fn valid_id(id: &str) -> bool {
    let Some(name) = id.strip_prefix("CGUI.") else { return false };
    !name.is_empty() && name.len() <= 48 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_') && !name.starts_with(['-', '_'])
}

/// Relative paths of all files, with forward slashes.
fn list_files(root: &Path) -> Vec<String> {
    fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<String>) {
        if depth > 6 || out.len() >= MAX_FILES {
            return;
        }
        let Ok(rd) = fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if SKIP.contains(&name.as_str()) {
                continue;
            }
            let p = e.path();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                walk(root, &p, depth + 1, out);
            } else if ft.is_file() {
                if let Ok(rel) = p.strip_prefix(root) {
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
            }
        }
    }
    let mut out = vec![];
    walk(root, root, 0, &mut out);
    out.sort();
    out
}

fn read_manifest(dir: &Path) -> Result<Value, String> {
    let s = fs::read_to_string(dir.join("tab.json")).map_err(|_| "There is no tab.json in the folder.".to_string())?;
    serde_json::from_str(&s).map_err(|e| format!("tab.json is not valid JSON: {e}"))
}

#[derive(Serialize)]
pub struct Listed {
    dir: String,
    manifest: Value,
    files: Vec<String>,
}

#[tauri::command]
pub fn tabs_list(resource_dir: String) -> Vec<Listed> {
    let root = PathBuf::from(resource_dir).join("tabs");
    let Ok(rd) = fs::read_dir(&root) else { return vec![] };
    let mut out = vec![];
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_dir() || !p.join("tab.json").exists() {
            continue; // also skips half-copied "<id>.importing" folders
        }
        out.push(Listed { dir: p.to_string_lossy().to_string(), manifest: read_manifest(&p).unwrap_or(Value::Null), files: list_files(&p) });
    }
    out.sort_by(|a, b| a.dir.cmp(&b.dir));
    out
}

#[derive(Serialize)]
pub struct Inspected {
    manifest: Value,
    files: Vec<String>,
    error: Option<String>,
}

#[tauri::command]
pub fn tab_inspect(dir: String) -> Inspected {
    let p = PathBuf::from(dir);
    match read_manifest(&p) {
        Ok(m) => Inspected { manifest: m, files: list_files(&p), error: None },
        Err(e) => Inspected { manifest: Value::Null, files: list_files(&p), error: Some(e) },
    }
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for e in fs::read_dir(from)? {
        let e = e?;
        let name = e.file_name();
        if SKIP.contains(&name.to_string_lossy().as_ref()) {
            continue;
        }
        let ft = e.file_type()?;
        if ft.is_dir() {
            copy_dir(&e.path(), &to.join(&name))?;
        } else if ft.is_file() {
            fs::copy(e.path(), to.join(&name))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn tab_install(src: String, resource_dir: String, id: String) -> Result<String, String> {
    if !valid_id(&id) {
        return Err(format!("Invalid tab ID: {id}"));
    }
    let src = PathBuf::from(src).canonicalize().map_err(|e| format!("Folder cannot be read: {e}"))?;
    let m = read_manifest(&src)?;
    if m.get("id").and_then(Value::as_str) != Some(id.as_str()) {
        return Err("The ID in tab.json has changed – please choose the folder again.".into());
    }
    let tabs = PathBuf::from(resource_dir).join("tabs");
    fs::create_dir_all(&tabs).map_err(|e| e.to_string())?;
    let dest = tabs.join(&id);
    if let Ok(d) = dest.canonicalize() {
        if src == d {
            return Ok(d.to_string_lossy().to_string()); // picked the installed folder itself
        }
        if src.starts_with(&d) || d.starts_with(&src) {
            return Err("Source and destination overlap.".into());
        }
    }
    // copy next to it first, so a failed copy never leaves a broken tab behind
    let tmp = tabs.join(format!("{id}.importing"));
    let _ = fs::remove_dir_all(&tmp);
    copy_dir(&src, &tmp).map_err(|e| {
        let _ = fs::remove_dir_all(&tmp);
        format!("Kopieren fehlgeschlagen: {e}")
    })?;
    if dest.exists() {
        fs::remove_dir_all(&dest).map_err(|e| format!("The old version cannot be removed: {e}"))?;
    }
    fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn tab_remove(resource_dir: String, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err(format!("Invalid tab ID: {id}"));
    }
    let dest = PathBuf::from(resource_dir).join("tabs").join(&id);
    if dest.exists() {
        fs::remove_dir_all(&dest).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// A text file from a tab folder; refuses paths that lead outside it.
#[tauri::command]
pub fn tab_read_file(dir: String, rel: String) -> Result<String, String> {
    let root = PathBuf::from(dir).canonicalize().map_err(|e| e.to_string())?;
    let p = root.join(&rel).canonicalize().map_err(|_| format!("{rel} is missing from the tab"))?;
    if !p.starts_with(&root) {
        return Err(format!("{rel} is outside the tab"));
    }
    fs::read_to_string(p).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        assert!(valid_id("CGUI.replacer"));
        assert!(valid_id("CGUI.flux-2_img"));
        assert!(!valid_id("CGUI."));
        assert!(!valid_id("CGUI.../x"));
        assert!(!valid_id("cgui.replacer"));
        assert!(!valid_id("CGUI.Replacer"));
    }

    #[test]
    fn install_and_read() {
        let base = std::env::temp_dir().join(format!("comfgui-test-{}", std::process::id()));
        let src = base.join("src");
        fs::create_dir_all(src.join("graphs")).unwrap();
        fs::create_dir_all(src.join(".git")).unwrap();
        fs::write(src.join("tab.json"), r#"{"format":1,"id":"CGUI.demo","name":"Demo","version":"1.0.0","ui":"simple"}"#).unwrap();
        fs::write(src.join("graphs/a.json"), "{}").unwrap();
        let res = base.join("res");
        let dest = tab_install(src.to_string_lossy().into(), res.to_string_lossy().into(), "CGUI.demo".into()).unwrap();
        let listed = tabs_list(res.to_string_lossy().into());
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].files, vec!["graphs/a.json", "tab.json"]);
        assert_eq!(tab_read_file(dest.clone(), "graphs/a.json".into()).unwrap(), "{}");
        assert!(tab_read_file(dest.clone(), "../../src/tab.json".into()).is_err());
        // installing again replaces
        tab_install(src.to_string_lossy().into(), res.to_string_lossy().into(), "CGUI.demo".into()).unwrap();
        tab_remove(res.to_string_lossy().into(), "CGUI.demo".into()).unwrap();
        assert!(tabs_list(res.to_string_lossy().into()).is_empty());
        let _ = fs::remove_dir_all(base);
    }
}
