// Updating the app's own ComfyUI to the newest release, with a snapshot first and a way back:
//   1. the new release is downloaded next to the live folder (comfyui.download), nothing is touched yet
//   2. snapshot: the current ComfyUI folder moves to <res>/snapshots/<time>-comfyui/comfyui, the installed Python
//      packages are listed in packages.txt next to it (`uv pip freeze`)
//   3. the new release takes the folder's place and ComfyUI's requirements are installed; PyTorch stays as it was
// If step 3 fails, the snapshot goes back in place and its packages are reinstalled. Rollback swaps the current
// ComfyUI with the newest snapshot (the current one becomes a snapshot itself, so a rollback can be undone).
// Custom nodes, models and the Python environment live outside the ComfyUI folder and are not moved.
// Our ComfyUI is stopped first; the frontend starts it again afterwards.

use crate::assets::{freeze, torch_pins};
use crate::comfy::{self, ComfyProcess};
use crate::install::{self, Installer, Paths, COMFY_REPO};
use crate::proc::{self, run_logged};
use crate::resources;
use serde::Serialize;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

type Log = Arc<dyn Fn(String) + Send + Sync>;
const KEEP_SNAPSHOTS: usize = 2;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    installed: Option<String>,
    latest: Option<String>,
    rollback: Option<String>, // version in the newest snapshot
    error: Option<String>,
}

/// ComfyUI snapshots, oldest first (the folder names start with the time).
fn snapshots(res: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(res.join("snapshots"))
        .map(|d| d.flatten().map(|e| e.path()).filter(|p| p.is_dir() && p.to_string_lossy().ends_with("-comfyui") && p.join("comfyui").join("main.py").exists()).collect())
        .unwrap_or_default();
    v.sort();
    v
}

/// Milliseconds, zero-padded: folder names sort by time, and two snapshots in one second stay apart.
fn stamp() -> String {
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("{ms:015}")
}

/// Move the live ComfyUI aside, with the package list: returns the snapshot folder.
fn take_snapshot(p: &Paths, log: &Log) -> Result<PathBuf, String> {
    let mut snap = p.res.join("snapshots").join(format!("{}-comfyui", stamp()));
    while snap.exists() {
        std::thread::sleep(std::time::Duration::from_millis(2));
        snap = p.res.join("snapshots").join(format!("{}-comfyui", stamp()));
    }
    fs::create_dir_all(&snap).map_err(|e| format!("The snapshot folder cannot be created: {e}"))?;
    let py = proc::venv_python(&p.venv);
    if let Some(list) = freeze(p, &py) {
        fs::write(snap.join("packages.txt"), list).map_err(|e| format!("The package list cannot be written: {e}"))?;
    }
    fs::rename(&p.comfy, snap.join("comfyui")).map_err(|e| {
        let _ = fs::remove_dir_all(&snap);
        format!("ComfyUI cannot be moved into the snapshot (is it still running?): {e}")
    })?;
    log(format!("Snapshot: {}", snap.display()));
    Ok(snap)
}

/// Put a snapshot back as the live ComfyUI and reinstall its packages (PyTorch is left alone).
fn restore(p: &Paths, snap: &Path, inst: &Installer, log: &Log) -> Result<(), String> {
    if p.comfy.exists() {
        fs::remove_dir_all(&p.comfy).map_err(|e| format!("The new ComfyUI cannot be removed: {e}"))?;
    }
    fs::rename(snap.join("comfyui"), &p.comfy).map_err(|e| format!("The snapshot cannot be put back: {e} – it is still in {}", snap.display()))?;
    if let Ok(list) = fs::read_to_string(snap.join("packages.txt")) {
        let keep: Vec<&str> = list.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#') && torch_pins(l).is_empty()).collect();
        let file = snap.join("packages.restore.txt");
        fs::write(&file, keep.join("\n")).map_err(|e| e.to_string())?;
        log("Reinstalling the packages from the snapshot".into());
        let mut c = p.uv();
        c.args(["pip", "install", "--python"]).arg(proc::venv_python(&p.venv)).arg("-r").arg(&file);
        if let Err(e) = run_logged(&mut c, log.clone(), &inst.current) {
            log(format!("Not every package could be restored: {e}"));
        }
    }
    let _ = fs::remove_dir_all(snap);
    Ok(())
}

/// ComfyUI's requirements; if they changed PyTorch, the build from the install goes back.
fn install_requirements(p: &Paths, inst: &Installer, log: &Log) -> Result<(), String> {
    let py = proc::venv_python(&p.venv);
    let before = freeze(p, &py).map(|f| torch_pins(&f)).unwrap_or_default();
    let mut c = p.uv();
    c.args(["pip", "install", "--python"]).arg(&py).arg("-r").arg(p.comfy.join("requirements.txt"));
    run_logged(&mut c, log.clone(), &inst.current)?;
    let after = freeze(p, &py).map(|f| torch_pins(&f)).unwrap_or_default();
    if !before.is_empty() && before != after {
        log(format!("ComfyUI's requirements changed PyTorch – restoring {}", before.join(", ")));
        let torch = resources::read_manifest(&p.res)["torch"].as_str().unwrap_or("").to_string();
        let mut c = p.uv();
        c.args(["pip", "install", "--python"]).arg(&py).args(&before);
        if let Some(index) = install::torch_index(&torch) {
            c.arg("--index-url").arg(index);
        }
        run_logged(&mut c, log.clone(), &inst.current)?;
    }
    Ok(())
}

fn prune(res: &Path, log: &Log) {
    let all = snapshots(res);
    if all.len() > KEEP_SNAPSHOTS {
        for old in &all[..all.len() - KEEP_SNAPSHOTS] {
            if fs::remove_dir_all(old).is_ok() {
                log(format!("Removed an old snapshot: {}", old.display()));
            }
        }
    }
}

fn version_of(dir: &Path) -> Option<String> {
    resources::comfy_version(dir)
}

pub fn info(res: &Path) -> UpdateInfo {
    let p = Paths::new(res);
    let (latest, error) = match install::latest_tag(&|_| {}) {
        Ok(t) => (Some(t.trim_start_matches('v').to_string()), None),
        Err(e) => (None, Some(e)),
    };
    UpdateInfo { installed: version_of(&p.comfy), latest, rollback: snapshots(res).last().and_then(|s| version_of(&s.join("comfyui"))), error }
}

pub fn update(res: &Path, inst: &Installer, log: Log) -> Result<String, String> {
    let p = Paths::new(res);
    if !p.comfy.join("main.py").exists() {
        return Err("There is no ComfyUI of the app's own to update.".into());
    }
    let installed = version_of(&p.comfy);
    let tag = install::latest_tag(&*log)?;
    if let Some(v) = &installed {
        if crate::assets::version_at_least(v, tag.trim_start_matches('v')) {
            log(format!("ComfyUI {v} is up to date"));
            return Ok(v.clone());
        }
    }
    log(format!("Updating ComfyUI {} → {tag}", installed.as_deref().unwrap_or("?")));

    // 1 · download next to the live folder
    let tmp = res.join("comfyui.download");
    let _ = fs::remove_dir_all(&tmp);
    if proc::available("git") {
        let mut c = proc::command("git");
        c.args(["clone", "--depth", "1", "--branch", &tag, COMFY_REPO]).arg(&tmp).env("GIT_TERMINAL_PROMPT", "0");
        run_logged(&mut c, log.clone(), &inst.current)?;
    } else {
        fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        install::download_zip(&tag, &tmp, &*log)?;
    }
    if inst.cancelled.load(Ordering::SeqCst) {
        let _ = fs::remove_dir_all(&tmp);
        return Err("Cancelled".into());
    }

    // 2 · snapshot, 3 · swap and requirements
    let snap = take_snapshot(&p, &log)?;
    let swapped = fs::rename(&tmp, &p.comfy).map_err(|e| format!("The new ComfyUI cannot be put in place: {e}"));
    if let Err(e) = swapped.and_then(|_| install_requirements(&p, inst, &log)) {
        log(format!("Update failed: {e}"));
        restore(&p, &snap, inst, &log)?;
        let _ = fs::remove_dir_all(&tmp);
        return Err(format!("{e}\n\nThe previous ComfyUI ({}) is back in place.", installed.as_deref().unwrap_or("?")));
    }
    let v = version_of(&p.comfy).unwrap_or_else(|| tag.trim_start_matches('v').to_string());
    resources::write_manifest(res, json!({ "comfyui": { "version": format!("v{v}"), "path": "comfyui", "installedAt": crate::now_iso() } }))?;
    prune(res, &log);
    log(format!("Done: ComfyUI {v}. The previous version is kept as a snapshot."));
    Ok(v)
}

pub fn rollback(res: &Path, inst: &Installer, log: Log) -> Result<String, String> {
    let p = Paths::new(res);
    let Some(snap) = snapshots(res).pop() else { return Err("There is no ComfyUI snapshot to go back to.".into()) };
    let back = version_of(&snap.join("comfyui")).unwrap_or_else(|| "?".into());
    log(format!("Going back to ComfyUI {back}"));
    // the current ComfyUI becomes a snapshot itself, so this step can be undone the same way
    if p.comfy.join("main.py").exists() {
        take_snapshot(&p, &log)?;
    }
    restore(&p, &snap, inst, &log)?;
    resources::write_manifest(res, json!({ "comfyui": { "version": format!("v{back}"), "path": "comfyui", "installedAt": crate::now_iso() } }))?;
    log(format!("Done: ComfyUI {back}"));
    Ok(back)
}

async fn run_job<F>(app: AppHandle, inst: Arc<Installer>, job: F) -> Result<String, String>
where
    F: FnOnce(&Installer, Log) -> Result<String, String> + Send + 'static,
{
    if inst.running.swap(true, Ordering::SeqCst) {
        return Err("An installation or update is already running.".into());
    }
    inst.cancelled.store(false, Ordering::SeqCst);
    comfy::stop(&app.state::<ComfyProcess>()); // files of a running ComfyUI cannot be moved (Windows)
    let i2 = inst.clone();
    let r = tauri::async_runtime::spawn_blocking(move || {
        let a = app.clone();
        let log: Log = Arc::new(move |l| {
            let _ = a.emit("update-log", l);
        });
        job(&i2, log)
    })
    .await;
    inst.running.store(false, Ordering::SeqCst);
    r.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn comfy_update_info(resource_dir: String) -> Result<UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(move || info(Path::new(&resource_dir))).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn comfy_update(app: AppHandle, state: State<'_, Arc<Installer>>, resource_dir: String) -> Result<String, String> {
    run_job(app, state.inner().clone(), move |inst, log| update(Path::new(&resource_dir), inst, log)).await
}

#[tauri::command]
pub async fn comfy_rollback(app: AppHandle, state: State<'_, Arc<Installer>>, resource_dir: String) -> Result<String, String> {
    run_job(app, state.inner().clone(), move |inst, log| rollback(Path::new(&resource_dir), inst, log)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_comfy(dir: &Path, version: &str) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join("main.py"), "").unwrap();
        fs::write(dir.join("comfyui_version.py"), format!("__version__ = \"{version}\"\n")).unwrap();
    }

    #[test]
    fn snapshot_and_rollback_swap() {
        let res = std::env::temp_dir().join(format!("cgui-update-{}", std::process::id()));
        let _ = fs::remove_dir_all(&res);
        let p = Paths::new(&res);
        let log: Log = Arc::new(|_| {});
        let inst = Installer::default();

        fake_comfy(&p.comfy, "0.47.0");
        let snap = take_snapshot(&p, &log).unwrap();
        assert!(!p.comfy.exists());
        assert_eq!(version_of(&snap.join("comfyui")).as_deref(), Some("0.47.0"));

        // the "update" put 0.48.0 in place; going back swaps the two
        fake_comfy(&p.comfy, "0.48.0");
        assert_eq!(rollback(&res, &inst, log.clone()).unwrap(), "0.47.0");
        assert_eq!(version_of(&p.comfy).as_deref(), Some("0.47.0"));
        let left = snapshots(&res);
        assert_eq!(left.len(), 1);
        assert_eq!(version_of(&left[0].join("comfyui")).as_deref(), Some("0.48.0"));

        // and back again
        assert_eq!(rollback(&res, &inst, log).unwrap(), "0.48.0");
        assert_eq!(version_of(&p.comfy).as_deref(), Some("0.48.0"));
        let _ = fs::remove_dir_all(&res);
    }

    /// A real update and rollback in a prepared resource folder (ComfyUI checkout of an older release in comfyui/,
    /// uv in python/uv/, a venv with PyTorch in python/venv). Run with:
    /// COMFGUI_UPDATE_TEST=/tmp/res cargo test update_real -- --ignored --nocapture
    #[test]
    #[ignore]
    fn update_real() {
        let res = PathBuf::from(std::env::var("COMFGUI_UPDATE_TEST").expect("set COMFGUI_UPDATE_TEST"));
        let p = Paths::new(&res);
        let log: Log = Arc::new(|l| println!("{l}"));
        let inst = Installer::default();
        let before = version_of(&p.comfy).unwrap();
        let after = update(&res, &inst, log.clone()).unwrap();
        println!("updated {before} -> {after}");
        assert!(crate::assets::version_at_least(&after, &before));
        assert_eq!(info(&res).rollback.as_deref(), Some(before.as_str()));
        assert_eq!(rollback(&res, &inst, log).unwrap(), before);
        assert_eq!(version_of(&p.comfy).as_deref(), Some(before.as_str()));
    }
}
