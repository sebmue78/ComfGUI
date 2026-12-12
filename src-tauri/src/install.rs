// Installing ComfyUI into the resource folder: uv, the latest ComfyUI release, Python and PyTorch.
// Everything stays inside the folder (uv's interpreters and cache too), so removing it removes everything.
// Progress goes to the frontend as `install-step` and `install-log`.

use crate::proc::{self, run_logged};
use crate::resources;
use serde::Serialize;
use serde_json::json;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

pub const COMFY_REPO: &str = "https://github.com/comfyanonymous/ComfyUI";
pub const PYTHON_VERSION: &str = "3.13";

#[derive(Default)]
pub struct Installer {
    pub(crate) running: AtomicBool,
    pub(crate) cancelled: AtomicBool,
    pub(crate) current: Mutex<Option<u32>>,
}

#[derive(Serialize, Clone)]
struct Step {
    index: u32,
    total: u32,
    label: String,
}

/// Where uv and its files live inside the resource folder.
pub struct Paths {
    pub res: PathBuf,
    pub uv_dir: PathBuf,
    pub uv: PathBuf,
    pub venv: PathBuf,
    pub comfy: PathBuf,
}

impl Paths {
    pub fn new(res: &Path) -> Self {
        let uv_dir = res.join("python").join("uv");
        Paths {
            res: res.to_path_buf(),
            uv: uv_dir.join(if cfg!(windows) { "uv.exe" } else { "uv" }),
            uv_dir,
            venv: res.join("python").join("venv"),
            comfy: res.join("comfyui"),
        }
    }
    /// A uv command that keeps interpreters and cache inside the resource folder.
    pub fn uv(&self) -> Command {
        let mut c = proc::command(&self.uv);
        c.env("UV_PYTHON_INSTALL_DIR", self.res.join("python").join("interpreters"))
            .env("UV_CACHE_DIR", self.res.join("python").join("cache"))
            .env("UV_NO_PROGRESS", "1")
            .env("NO_COLOR", "1");
        c
    }
}

/// Which PyTorch build: CUDA (Windows/Linux with NVIDIA), MPS (Apple Silicon, the normal PyPI wheel) or CPU.
pub fn torch_index(torch: &str) -> Option<String> {
    // developer override, e.g. for a test machine that cannot reach download.pytorch.org: "pypi" or an index URL
    if let Ok(v) = std::env::var("COMFGUI_TORCH_INDEX") {
        return (v != "pypi").then_some(v);
    }
    let url = match torch {
        "cuda" => Some("https://download.pytorch.org/whl/cu130"),
        "cpu" if !cfg!(target_os = "macos") => Some("https://download.pytorch.org/whl/cpu"),
        _ => None,
    };
    url.map(str::to_string)
}

/// The newest release tag (vX.Y.Z): from git if it is there, else from GitHub's API.
pub(crate) fn latest_tag(log: &dyn Fn(String)) -> Result<String, String> {
    if proc::available("git") {
        let out = proc::command("git").args(["ls-remote", "--tags", "--refs", COMFY_REPO]).output().map_err(|e| e.to_string())?;
        let mut best: Option<(Vec<u32>, String)> = None;
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            let Some(tag) = line.split("refs/tags/").nth(1) else { continue };
            let nums: Option<Vec<u32>> = tag.strip_prefix('v').map(|t| t.split('.').map(|n| n.parse().ok()).collect()).flatten();
            if let Some(n) = nums.filter(|n| n.len() == 3) {
                if best.as_ref().map_or(true, |(b, _)| n > *b) {
                    best = Some((n, tag.to_string()));
                }
            }
        }
        if let Some((_, t)) = best {
            return Ok(t);
        }
        log("git ls-remote returned nothing, asking GitHub".into());
    }
    let client = reqwest::blocking::Client::builder().user_agent("ComfGUI").build().map_err(|e| e.to_string())?;
    let v: serde_json::Value = client
        .get("https://api.github.com/repos/comfyanonymous/ComfyUI/releases/latest")
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json())
        .map_err(|e| format!("Cannot fetch the latest ComfyUI version: {e}"))?;
    v["tag_name"].as_str().map(str::to_string).ok_or_else(|| "GitHub names no ComfyUI version".into())
}

/// uv's release archive for this computer, from GitHub. Only the uv/uvx binaries are kept.
fn download_uv(dest: &Path, log: &dyn Fn(String)) -> Result<(), String> {
    let target = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "aarch64") => "aarch64-pc-windows-msvc.zip",
        ("windows", _) => "x86_64-pc-windows-msvc.zip",
        ("macos", "aarch64") => "aarch64-apple-darwin.tar.gz",
        ("macos", _) => "x86_64-apple-darwin.tar.gz",
        ("linux", "aarch64") => "aarch64-unknown-linux-gnu.tar.gz",
        _ => "x86_64-unknown-linux-gnu.tar.gz",
    };
    let url = format!("https://github.com/astral-sh/uv/releases/latest/download/uv-{target}");
    log(format!("Downloading {url}"));
    let bytes = get_bytes(&url)?;
    fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let keep = |name: &str| matches!(name, "uv" | "uvx" | "uv.exe" | "uvx.exe" | "uvw.exe");
    let write = |name: &str, r: &mut dyn Read| -> Result<(), String> {
        let out = dest.join(name);
        let mut w = fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(r, &mut w).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&out, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        }
        Ok(())
    };
    if target.ends_with(".zip") {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| format!("uv-Archiv defekt: {e}"))?;
        for i in 0..zip.len() {
            let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
            let name = f.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())).unwrap_or_default();
            if f.is_file() && keep(&name) {
                write(&name, &mut f)?;
            }
        }
    } else {
        let mut ar = tar::Archive::new(flate2::read::GzDecoder::new(std::io::Cursor::new(bytes)));
        for e in ar.entries().map_err(|e| format!("uv-Archiv defekt: {e}"))? {
            let mut e = e.map_err(|e| e.to_string())?;
            let name = e.path().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())).unwrap_or_default();
            if e.header().entry_type().is_file() && keep(&name) {
                write(&name, &mut e)?;
            }
        }
    }
    Ok(())
}

fn get_bytes(url: &str) -> Result<Vec<u8>, String> {
    let client = reqwest::blocking::Client::builder().user_agent("ComfGUI").timeout(None).build().map_err(|e| e.to_string())?;
    let mut resp = client.get(url).send().and_then(|r| r.error_for_status()).map_err(|e| format!("Download fehlgeschlagen ({url}): {e}"))?;
    let mut bytes = vec![];
    resp.read_to_end(&mut bytes).map_err(|e| format!("Download abgebrochen: {e}"))?;
    Ok(bytes)
}

/// Without git: the release as ZIP, unpacked without its top folder.
pub(crate) fn download_zip(tag: &str, dest: &Path, log: &dyn Fn(String)) -> Result<(), String> {
    let url = format!("https://codeload.github.com/comfyanonymous/ComfyUI/zip/refs/tags/{tag}");
    log(format!("Downloading {url}"));
    let bytes = get_bytes(&url)?;
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| format!("ZIP defekt: {e}"))?;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
        let Some(path) = f.enclosed_name() else { continue };
        let rel: PathBuf = path.components().skip(1).collect();
        if rel.as_os_str().is_empty() {
            continue;
        }
        let out = dest.join(rel);
        if f.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
        } else {
            if let Some(p) = out.parent() {
                fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            let mut w = fs::File::create(&out).map_err(|e| e.to_string())?;
            std::io::copy(&mut f, &mut w).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// The whole installation. Steps that are already done (uv there, ComfyUI checked out, venv present) are skipped,
/// so "try again" after a failed download continues where it stopped.
pub fn install(res: &Path, torch: &str, inst: &Installer, step: &dyn Fn(u32, &str), log: Arc<dyn Fn(String) + Send + Sync>) -> Result<String, String> {
    let p = Paths::new(res);
    let cancelled = || inst.cancelled.load(Ordering::SeqCst);
    let check = || if cancelled() { Err("Cancelled".to_string()) } else { Ok(()) };
    resources::resources_init(res.to_string_lossy().to_string())?;

    // 1 · uv
    step(1, "Installing uv");
    if p.uv.exists() {
        log(format!("uv is already there: {}", p.uv.display()));
    } else {
        download_uv(&p.uv_dir, &*log)?;
        if !p.uv.exists() {
            return Err(format!("uv was not installed to {}.", p.uv_dir.display()));
        }
    }
    check()?;

    // 2 · ComfyUI
    step(2, "Downloading ComfyUI");
    let tag = if p.comfy.join("main.py").exists() {
        let v = resources::comfy_version(&p.comfy).map(|v| format!("v{v}")).unwrap_or_else(|| "vorhanden".into());
        log(format!("ComfyUI is already there ({v})"));
        v
    } else {
        let tag = latest_tag(&*log)?;
        log(format!("Latest release: {tag}"));
        let tmp = res.join("comfyui.download");
        let _ = fs::remove_dir_all(&tmp);
        if proc::available("git") {
            let mut c = proc::command("git");
            c.args(["clone", "--depth", "1", "--branch", &tag, COMFY_REPO]).arg(&tmp).env("GIT_TERMINAL_PROMPT", "0");
            run_logged(&mut c, log.clone(), &inst.current)?;
        } else {
            log("Git not found – downloading the release as a ZIP (updates will come as downloads later).".into());
            fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
            download_zip(&tag, &tmp, &*log)?;
        }
        check()?;
        let _ = fs::remove_dir_all(&p.comfy);
        fs::rename(&tmp, &p.comfy).map_err(|e| format!("The ComfyUI folder cannot be created: {e}"))?;
        tag
    };
    check()?;

    // 3 · Python
    step(3, &format!("Setting up Python {PYTHON_VERSION}"));
    if proc::venv_python(&p.venv).exists() {
        log("The Python environment is already there".into());
    } else {
        let mut c = p.uv();
        c.args(["venv", "--seed", "--python", PYTHON_VERSION]).arg(&p.venv);
        run_logged(&mut c, log.clone(), &inst.current)?;
    }
    check()?;
    let py = proc::venv_python(&p.venv);

    // 4 · PyTorch
    step(4, "Installing PyTorch (the largest download)");
    let mut c = p.uv();
    c.args(["pip", "install", "--python"]).arg(&py).args(["torch", "torchvision", "torchaudio"]);
    if let Some(index) = torch_index(torch) {
        c.arg("--index-url").arg(index);
    }
    run_logged(&mut c, log.clone(), &inst.current)?;
    check()?;

    // 5 · ComfyUI's own requirements (torch is already satisfied and stays as installed)
    step(5, "Installing ComfyUI's dependencies");
    let mut c = p.uv();
    c.args(["pip", "install", "--python"]).arg(&py).arg("-r").arg(p.comfy.join("requirements.txt"));
    run_logged(&mut c, log.clone(), &inst.current)?;
    check()?;

    step(6, "Finishing");
    resources::write_manifest(
        res,
        json!({
            "comfyui": { "version": tag, "path": "comfyui", "installedAt": crate::now_iso() },
            "python": { "version": PYTHON_VERSION, "venv": "python/venv", "manager": "uv" },
            "torch": torch,
        }),
    )?;
    log(format!("Done: ComfyUI {tag} in {}", p.comfy.display()));
    Ok(tag)
}

#[tauri::command]
pub async fn install_comfy(app: AppHandle, state: State<'_, Arc<Installer>>, resource_dir: String, torch: String) -> Result<String, String> {
    let inst = state.inner().clone();
    if inst.running.swap(true, Ordering::SeqCst) {
        return Err("An installation is already running.".into());
    }
    inst.cancelled.store(false, Ordering::SeqCst);
    let i2 = inst.clone();
    let r = tauri::async_runtime::spawn_blocking(move || {
        let a = app.clone();
        let log: Arc<dyn Fn(String) + Send + Sync> = Arc::new(move |l| {
            let _ = a.emit("install-log", l);
        });
        let step = |index: u32, label: &str| {
            let _ = app.emit("install-step", Step { index, total: 6, label: label.into() });
            let _ = app.emit("install-log", format!("── {index}/6 · {label}"));
        };
        install(Path::new(&resource_dir), &torch, &i2, &step, log)
    })
    .await;
    inst.running.store(false, Ordering::SeqCst);
    r.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn install_cancel(state: State<'_, Arc<Installer>>) {
    state.cancelled.store(true, Ordering::SeqCst);
    if let Some(pid) = *state.current.lock().unwrap() {
        proc::kill_tree(pid);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A real installation into a temp folder (downloads several hundred MB). Run with:
    /// COMFGUI_INSTALL_TEST=/tmp/res cargo test install_cpu -- --ignored --nocapture
    #[test]
    #[ignore]
    fn install_cpu() {
        let dir = std::env::var("COMFGUI_INSTALL_TEST").expect("set COMFGUI_INSTALL_TEST");
        let inst = Installer::default();
        let tag = install(Path::new(&dir), "cpu", &inst, &|i, l| println!("== {i}/6 {l}"), Arc::new(|l| println!("{l}"))).unwrap();
        println!("installed {tag}");
        assert!(proc::venv_python(&Paths::new(Path::new(&dir)).venv).exists());
    }
}
