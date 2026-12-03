// The shared resource folder: ComfyUI, the Python environment, custom nodes, models, tabs and snapshots
// live here, apart from the app, so other apps can use the same files. comfgui.json records what is in it.

use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

/// Folders ComfyUI expects under --base-directory, plus ours.
const DIRS: &[&str] = &[
    "python",
    "custom_nodes",
    "models/checkpoints",
    "models/diffusion_models",
    "models/text_encoders",
    "models/vae",
    "models/loras",
    "models/clip_vision",
    "models/upscale_models",
    "input",
    "output",
    "user",
    "tabs",
    "snapshots",
];

pub fn manifest_path(dir: &Path) -> PathBuf {
    dir.join("comfgui.json")
}

pub fn read_manifest(dir: &Path) -> Value {
    fs::read_to_string(manifest_path(dir)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_else(|| json!({}))
}

/// Merge `patch` into comfgui.json (top-level keys).
pub fn write_manifest(dir: &Path, patch: Value) -> Result<(), String> {
    let mut m = read_manifest(dir);
    if let (Some(obj), Some(p)) = (m.as_object_mut(), patch.as_object()) {
        for (k, v) in p {
            obj.insert(k.clone(), v.clone());
        }
    }
    fs::write(manifest_path(dir), serde_json::to_string_pretty(&m).unwrap()).map_err(|e| format!("comfgui.json lässt sich nicht schreiben: {e}"))
}

#[tauri::command]
pub fn resources_init(dir: String) -> Result<(), String> {
    let dir = PathBuf::from(dir);
    for d in DIRS {
        fs::create_dir_all(dir.join(d)).map_err(|e| format!("{} lässt sich nicht anlegen: {e}", dir.join(d).display()))?;
    }
    if !manifest_path(&dir).exists() {
        write_manifest(&dir, json!({ "format": 1, "createdBy": "ComfGUI", "createdAt": crate::now_iso() }))?;
    }
    Ok(())
}

#[derive(Serialize)]
pub struct ResourcesInfo {
    comfyui: bool,
    version: Option<String>,
}

#[tauri::command]
pub fn resources_info(dir: String) -> ResourcesInfo {
    let dir = PathBuf::from(dir);
    let comfy = dir.join("comfyui");
    ResourcesInfo { comfyui: comfy.join("main.py").exists() && crate::proc::venv_python(&dir.join("python").join("venv")).exists(), version: comfy_version(&comfy) }
}

#[tauri::command]
pub fn default_resource_dir(app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    Ok(home.join("ComfGUI").to_string_lossy().to_string())
}

/// ComfyUI's version from comfyui_version.py (`__version__ = "0.47.1"`).
pub fn comfy_version(comfy_dir: &Path) -> Option<String> {
    let s = fs::read_to_string(comfy_dir.join("comfyui_version.py")).ok()?;
    let line = s.lines().find(|l| l.trim_start().starts_with("__version__"))?;
    Some(line.split(['"', '\'']).nth(1)?.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detected {
    main_py: bool,
    python: Option<String>,
    version: Option<String>,
    comfy_dir: String,
}

/// Python candidates next to an existing ComfyUI: its venv, the portable build's python_embeded,
/// the ComfyUI Desktop app's .venv one level up.
pub fn find_python(comfy_dir: &Path) -> Option<PathBuf> {
    let up = comfy_dir.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut c: Vec<PathBuf> = vec![];
    for v in ["venv", ".venv", "env"] {
        c.push(crate::proc::venv_python(&comfy_dir.join(v)));
        c.push(crate::proc::venv_python(&up.join(v)));
    }
    for e in ["python_embeded", "python_embedded"] {
        c.push(up.join(e).join(if cfg!(windows) { "python.exe" } else { "bin/python" }));
    }
    if !cfg!(windows) {
        for v in ["venv", ".venv"] {
            c.push(comfy_dir.join(v).join("bin").join("python3"));
        }
    }
    c.into_iter().find(|p| p.exists())
}

#[tauri::command]
pub fn comfy_detect(dir: String) -> Detected {
    let mut d = PathBuf::from(&dir);
    // the portable build: the user picks the outer folder that holds ComfyUI/ and python_embeded/
    if !d.join("main.py").exists() {
        for sub in ["ComfyUI", "comfyui"] {
            if d.join(sub).join("main.py").exists() {
                d = d.join(sub);
                break;
            }
        }
    }
    Detected {
        main_py: d.join("main.py").exists(),
        python: find_python(&d).map(|p| p.to_string_lossy().to_string()),
        version: comfy_version(&d),
        comfy_dir: d.to_string_lossy().to_string(),
    }
}
