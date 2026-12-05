// Starting and stopping a ComfyUI on this computer: the app's own from the resource folder, or an existing
// installation with its own Python. Its output goes to the frontend as `comfy-log`, its end as `comfy-exit`.

use crate::proc;
use serde::Deserialize;
use std::path::PathBuf;
use std::process::Child;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct ComfyProcess(pub Arc<Mutex<Option<Child>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartSpec {
    kind: String, // "managed" | "local"
    resource_dir: Option<String>,
    comfy_dir: Option<String>,
    python: Option<String>,
    port: u16,
    extra_args: String,
}

/// Split extra arguments like a shell would for simple cases: spaces, "double" or 'single' quotes.
fn split_args(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut has = false;
    for ch in s.chars() {
        match (quote, ch) {
            (Some(q), c) if c == q => quote = None,
            (None, '"' | '\'') => {
                quote = Some(ch);
                has = true
            }
            (None, c) if c.is_whitespace() => {
                if has {
                    out.push(std::mem::take(&mut cur));
                    has = false;
                }
            }
            (_, c) => {
                cur.push(c);
                has = true
            }
        }
    }
    if has {
        out.push(cur);
    }
    out
}

/// Whether this ComfyUI knows `--disable-comfy-compiler` (an unknown flag would stop it from starting).
fn compiler_flag_known(comfy_dir: &std::path::Path) -> bool {
    std::fs::read_to_string(comfy_dir.join("comfy").join("cli_args.py")).is_ok_and(|t| t.contains("\"--disable-comfy-compiler\""))
}

#[tauri::command]
pub fn comfy_start(app: AppHandle, state: State<ComfyProcess>, spec: StartSpec) -> Result<(), String> {
    let mut guard = state.0.lock().unwrap();
    if let Some(c) = guard.as_mut() {
        if matches!(c.try_wait(), Ok(None)) {
            return Ok(()); // already running
        }
    }

    let (comfy_dir, python, mut args) = match spec.kind.as_str() {
        "managed" => {
            let res = PathBuf::from(spec.resource_dir.ok_or("No resource folder chosen")?);
            let py = proc::venv_python(&res.join("python").join("venv"));
            // models, custom nodes, input/output and user data all come from the resource folder
            let mut args = vec!["--base-directory".to_string(), res.to_string_lossy().to_string()];
            // installed with the CPU-only PyTorch: ComfyUI would look for a GPU and stop
            if crate::resources::read_manifest(&res)["torch"] == "cpu" && !spec.extra_args.contains("--cpu") {
                args.push("--cpu".into());
            }
            // ComfyUI's new model compiler (comfy-aimdo malloc graphs) stopped the Replacer's H3 render with
            // "aimdo memory compile error" (Windows test of 0.4.0): run without it where ComfyUI knows the flag
            if compiler_flag_known(&res.join("comfyui")) && !spec.extra_args.contains("--disable-comfy-compiler") {
                args.push("--disable-comfy-compiler".into());
            }
            (res.join("comfyui"), py, args)
        }
        "local" => {
            let dir = PathBuf::from(spec.comfy_dir.ok_or("No ComfyUI folder chosen")?);
            let py = match spec.python.filter(|p| !p.trim().is_empty()) {
                Some(p) => PathBuf::from(p),
                None => crate::resources::find_python(&dir).ok_or("No Python was found next to this ComfyUI. Please enter it in Settings.")?,
            };
            (dir, py, vec![])
        }
        k => return Err(format!("Unbekannte Art: {k}")),
    };
    if !comfy_dir.join("main.py").exists() {
        return Err(format!("There is no main.py in {}.", comfy_dir.display()));
    }
    if !python.exists() {
        return Err(format!("Python not found: {}", python.display()));
    }
    args.extend(["--listen".into(), "127.0.0.1".into(), "--port".into(), spec.port.to_string(), "--enable-cors-header".into()]);
    args.extend(split_args(&spec.extra_args));

    let mut cmd = proc::command(&python);
    cmd.arg("-s").arg("main.py").args(&args).current_dir(&comfy_dir).env("PYTHONUNBUFFERED", "1").env("PYTHONIOENCODING", "utf-8");
    if cfg!(target_os = "macos") {
        cmd.env("PYTORCH_ENABLE_MPS_FALLBACK", "1");
    }
    let a = app.clone();
    let _ = app.emit("comfy-log", format!("> {} -s main.py {}", python.display(), args.join(" ")));
    let (child, _pumps) = proc::spawn_logged(&mut cmd, Arc::new(move |l| {
        let _ = a.emit("comfy-log", l);
    }))
    .map_err(|e| format!("ComfyUI cannot be started: {e}"))?;
    *guard = Some(child);
    drop(guard);

    // watch for the process to end
    let slot = state.0.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(500));
        let mut g = slot.lock().unwrap();
        let Some(c) = g.as_mut() else { return };
        if let Ok(Some(status)) = c.try_wait() {
            *g = None;
            let _ = app.emit("comfy-exit", status.code());
            return;
        }
    });
    Ok(())
}

pub fn stop(state: &ComfyProcess) {
    if let Some(mut c) = state.0.lock().unwrap().take() {
        proc::kill_tree(c.id());
        let _ = c.kill();
        let _ = c.wait();
    }
}

#[tauri::command]
pub fn comfy_stop(state: State<ComfyProcess>) {
    stop(&state);
}

#[tauri::command]
pub fn comfy_running(state: State<ComfyProcess>) -> bool {
    state.0.lock().unwrap().as_mut().map(|c| matches!(c.try_wait(), Ok(None))).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::split_args;
    #[test]
    fn splits_quoted_args() {
        assert_eq!(split_args(r#"--reserve-vram 8  --output-directory "D:\My Out""#), vec!["--reserve-vram", "8", "--output-directory", r"D:\My Out"]);
        assert!(split_args("   ").is_empty());
    }
}
