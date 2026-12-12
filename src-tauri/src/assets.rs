// Custom node packs and models for the app's own ComfyUI (resource folder).
//   node packs: git clone (or the GitHub ZIP without git), or a single folder from a Hugging Face repo,
//               then their Python dependencies (requirements.txt or pyproject.toml) with uv into the shared venv.
//               A pack below its minVersion is replaced after a snapshot (old folder + `uv pip freeze`) and
//               rolled back if that fails; a pack ComfyUI cannot load gets its dependencies installed again.
//               PyTorch is put back if a pack's dependencies replaced it (it would lose CUDA/MPS).
//   models:     plain HTTPS download into models/<folder>/, resumable via a .part file
// Progress goes to the frontend as `assets-progress` and `assets-log`.

use crate::install::Paths;
use crate::proc::{self, run_logged};
use crate::resources;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct Assets {
    running: AtomicBool,
    cancelled: AtomicBool,
    current: Mutex<Option<u32>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSpec {
    name: String,
    source: String,
    #[serde(default)]
    min_version: Option<String>,
    /// The folder is there but ComfyUI does not know its nodes: install its dependencies again.
    #[serde(default)]
    repair: bool,
    /// Python packages the pack needs beyond its requirements (PEP 508, markers allowed, e.g. "triton-windows; sys_platform == 'win32'").
    #[serde(default)]
    packages: Vec<String>,
}

#[derive(Deserialize)]
pub struct ModelSpec {
    url: String,
    folder: String,
    file: String,
}

#[derive(Serialize, Clone)]
struct Progress {
    id: String,
    received: u64,
    total: Option<u64>,
    state: &'static str, // "running" | "done" | "error" | "skipped"
    message: Option<String>,
}

type Log = Arc<dyn Fn(String) + Send + Sync>;
type Report = Arc<dyn Fn(Progress) + Send + Sync>;

/// A folder or file name that cannot climb out of its parent.
fn safe_name(s: &str) -> Result<&str, String> {
    if s.is_empty() || s.contains(['/', '\\']) || s == "." || s == ".." || s.contains(':') {
        return Err(format!("Invalid name: {s}"));
    }
    Ok(s)
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder().user_agent("ComfGUI").connect_timeout(Duration::from_secs(20)).timeout(None).build().map_err(|e| e.to_string())
}

fn with_token(url: &str, req: reqwest::blocking::RequestBuilder) -> reqwest::blocking::RequestBuilder {
    // gated Hugging Face repos: a token from the environment, never stored by the app
    match std::env::var("HF_TOKEN") {
        Ok(t) if url.starts_with("https://huggingface.co/") && !t.is_empty() => req.bearer_auth(t),
        _ => req,
    }
}

/// Rename `from` to `to`, retrying for a while: on Windows a virus scanner often holds a freshly written file.
fn rename_retry(from: &Path, to: &Path) -> Result<(), String> {
    let mut last = String::new();
    for i in 0..40 {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) => last = e.to_string(),
        }
        std::thread::sleep(Duration::from_millis(250 * (i + 1).min(8)));
    }
    Err(format!("The finished file cannot be renamed to {} ({last}). Another program (a virus scanner?) may be holding it – please try again.", to.display()))
}

/// Download `url` to `dest`, continuing a `.part` file left by an earlier attempt.
fn download(url: &str, dest: &Path, id: &str, report: &Report, cancelled: &AtomicBool) -> Result<(), String> {
    if let Some(p) = dest.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let part = PathBuf::from(format!("{}.part", dest.display()));
    let have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    let mut req = with_token(url, client()?.get(url));
    if have > 0 {
        req = req.header("Range", format!("bytes={have}-"));
    }
    let resp = req.send().map_err(|e| format!("Download failed ({url}): {e}"))?;
    if have > 0 && resp.status() == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        // the .part file is already complete (an earlier attempt could not rename it): check its size and finish
        let size = resp.headers().get("content-range").and_then(|v| v.to_str().ok()).and_then(|v| v.rsplit('/').next()).and_then(|n| n.parse::<u64>().ok());
        if size.map_or(true, |n| n == have) {
            rename_retry(&part, dest)?;
            report(Progress { id: id.into(), received: have, total: Some(have), state: "done", message: None });
            return Ok(());
        }
        // something else is wrong with the leftover: start over
        let _ = fs::remove_file(&part);
        return download(url, dest, id, report, cancelled);
    }
    let mut resp = resp.error_for_status().map_err(|e| format!("Download failed ({url}): {e}"))?;
    let resumed = resp.status() == reqwest::StatusCode::PARTIAL_CONTENT;
    let start = if resumed { have } else { 0 };
    let total = resp.content_length().map(|n| n + start);
    let mut out = fs::OpenOptions::new().create(true).write(true).append(resumed).truncate(!resumed).open(&part).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 1 << 20];
    let mut received = start;
    let mut last = Instant::now();
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err("Cancelled".into());
        }
        let n = resp.read(&mut buf).map_err(|e| format!("Download interrupted – the next attempt continues from here ({e})"))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(|e| format!("Writing failed (disk full?): {e}"))?;
        received += n as u64;
        if last.elapsed() > Duration::from_millis(400) {
            last = Instant::now();
            report(Progress { id: id.into(), received, total, state: "running", message: None });
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    if let Some(t) = total {
        if received != t {
            return Err(format!("Download incomplete ({received} of {t} bytes) – please try again"));
        }
    }
    rename_retry(&part, dest)?;
    report(Progress { id: id.into(), received, total: Some(received), state: "done", message: None });
    Ok(())
}

/// `https://github.com/<owner>/<repo>` → (owner, repo)
fn github_repo(source: &str) -> Option<(String, String)> {
    let rest = source.strip_prefix("https://github.com/")?;
    let mut it = rest.trim_end_matches('/').split('/');
    let owner = it.next()?.to_string();
    let repo = it.next()?.trim_end_matches(".git").to_string();
    (it.next().is_none() && !owner.is_empty() && !repo.is_empty()).then_some((owner, repo))
}

/// `https://huggingface.co/<owner>/<repo>/tree/<rev>/<path>` → (repo id, rev, path)
fn hf_folder(source: &str) -> Option<(String, String, String)> {
    let rest = source.strip_prefix("https://huggingface.co/")?;
    let parts: Vec<&str> = rest.trim_end_matches('/').splitn(5, '/').collect();
    if parts.len() == 5 && parts[2] == "tree" {
        Some((format!("{}/{}", parts[0], parts[1]), parts[3].to_string(), parts[4].to_string()))
    } else {
        None
    }
}

fn unzip_strip_top(bytes: Vec<u8>, dest: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| format!("Broken ZIP: {e}"))?;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
        let Some(path) = f.enclosed_name() else {
            continue;
        };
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

/// Fetch one node pack into `dest` (a fresh folder).
fn fetch_pack(source: &str, dest: &Path, id: &str, st: &Assets, log: &Log, report: &Report) -> Result<String, String> {
    if let Some((owner, repo)) = github_repo(source) {
        if proc::available("git") {
            let mut c = proc::command("git");
            c.args(["clone", "--depth", "1", source]).arg(dest).env("GIT_TERMINAL_PROMPT", "0");
            run_logged(&mut c, log.clone(), &st.current)?;
            let rev = proc::command("git").arg("-C").arg(dest).args(["rev-parse", "--short", "HEAD"]).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
            return Ok(rev.unwrap_or_default());
        }
        let url = format!("https://github.com/{owner}/{repo}/archive/HEAD.zip");
        log(format!("Git not found – downloading {url}"));
        let mut resp = client()?.get(&url).send().and_then(|r| r.error_for_status()).map_err(|e| format!("Download failed: {e}"))?;
        let mut bytes = vec![];
        resp.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        fs::create_dir_all(dest).map_err(|e| e.to_string())?;
        unzip_strip_top(bytes, dest)?;
        return Ok("zip".into());
    }
    if let Some((repo, rev, folder)) = hf_folder(source) {
        // only this folder – the repo itself can be hundreds of GB
        let api = format!("https://huggingface.co/api/models/{repo}/tree/{rev}/{folder}?recursive=true");
        let list: Vec<Value> = with_token(&api, client()?.get(&api))
            .send()
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.json())
            .map_err(|e| format!("Cannot fetch the folder list from Hugging Face: {e}"))?;
        let files: Vec<&str> = list.iter().filter(|e| e["type"] == "file").filter_map(|e| e["path"].as_str()).collect();
        if files.is_empty() {
            return Err(format!("The folder {folder} contains no files."));
        }
        let total: u64 = list.iter().filter(|e| e["type"] == "file").filter_map(|e| e["size"].as_u64()).sum();
        if total > 2_000_000_000 {
            return Err(format!("The folder is {} GB – that is not a node pack.", total / 1_000_000_000));
        }
        for path in files {
            let rel = path.strip_prefix(&format!("{folder}/")).unwrap_or(path);
            if rel.split('/').any(|s| s == ".." || s.is_empty()) {
                continue;
            }
            let url = format!("https://huggingface.co/{repo}/resolve/{rev}/{path}");
            log(format!("  {rel}"));
            let quiet: Report = Arc::new(|_| {});
            download(&url, &dest.join(rel), id, &quiet, &st.cancelled)?;
        }
        report(Progress { id: id.into(), received: total, total: Some(total), state: "running", message: None });
        return Ok(rev);
    }
    Err(format!("The app cannot download from this source yet: {source}"))
}

/// `[project] version = "0.2.0"` from a pack's pyproject.toml.
fn pack_version(dir: &Path) -> Option<String> {
    let text = fs::read_to_string(dir.join("pyproject.toml")).ok()?;
    let mut in_project = false;
    for line in text.lines() {
        let l = line.trim();
        if l.starts_with('[') {
            in_project = l == "[project]";
            continue;
        }
        if in_project {
            if let Some(v) = l.strip_prefix("version") {
                let v = v.trim_start();
                if let Some(v) = v.strip_prefix('=') {
                    return Some(v.trim().trim_matches(['"', '\'']).to_string()).filter(|v| !v.is_empty());
                }
            }
        }
    }
    None
}

/// "0.4.1" >= "0.4.0"; non-numeric parts count as 0.
pub fn version_at_least(have: &str, want: &str) -> bool {
    let parse = |s: &str| -> Vec<u64> { s.trim_start_matches('v').split(['.', '-', '+']).take(3).map(|x| x.parse().unwrap_or(0)).collect() };
    let (a, b) = (parse(have), parse(want));
    for i in 0..3 {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    true
}

/// The file uv reads a pack's dependencies from, if it has any.
fn deps_file(dir: &Path) -> Option<PathBuf> {
    let req = dir.join("requirements.txt");
    if req.exists() {
        return Some(req);
    }
    let py = dir.join("pyproject.toml");
    let text = fs::read_to_string(&py).ok()?;
    // uv reads [project] dependencies from pyproject.toml without building the pack
    text.contains("dependencies").then_some(py)
}

pub(crate) fn freeze(p: &Paths, py: &Path) -> Option<String> {
    let out = p.uv().args(["pip", "freeze", "--python"]).arg(py).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).to_string())
}

/// torch, torchvision, torchaudio pins from a `pip freeze`.
pub(crate) fn torch_pins(freeze: &str) -> Vec<String> {
    freeze.lines().map(str::trim).filter(|l| ["torch==", "torchvision==", "torchaudio=="].iter().any(|p| l.starts_with(p))).map(str::to_string).collect()
}

/// Install a pack's dependencies (its requirements, then the extra packages tab.json names); if that changed
/// PyTorch, put the build from the install back.
fn install_deps(res: &Path, dir: &Path, name: &str, extra: &[String], st: &Assets, log: &Log) -> Result<(), String> {
    let file = deps_file(dir);
    if file.is_none() && extra.is_empty() {
        log(format!("{name}: no Python dependencies"));
        return Ok(());
    }
    let p = Paths::new(res);
    let py = proc::venv_python(&p.venv);
    let before = freeze(&p, &py).map(|f| torch_pins(&f)).unwrap_or_default();
    let mut r = Ok(());
    if let Some(file) = &file {
        log(format!("{name}: {} with uv", file.file_name().unwrap_or_default().to_string_lossy()));
        let mut c = p.uv();
        c.args(["pip", "install", "--python"]).arg(&py).arg("-r").arg(file);
        r = run_logged(&mut c, log.clone(), &st.current);
    }
    if r.is_ok() && !extra.is_empty() {
        log(format!("{name}: extra packages {}", extra.join(", ")));
        let mut c = p.uv();
        c.args(["pip", "install", "--python"]).arg(&py).args(extra);
        r = run_logged(&mut c, log.clone(), &st.current);
    }
    let after = freeze(&p, &py).map(|f| torch_pins(&f)).unwrap_or_default();
    if !before.is_empty() && before != after {
        log(format!("{name} changed PyTorch – restoring {}", before.join(", ")));
        let torch = resources::read_manifest(res)["torch"].as_str().unwrap_or("").to_string();
        let mut c = p.uv();
        c.args(["pip", "install", "--python"]).arg(&py).args(&before);
        if let Some(index) = crate::install::torch_index(&torch) {
            c.arg("--index-url").arg(index);
        }
        run_logged(&mut c, log.clone(), &st.current)?;
    }
    r
}

/// Move the installed pack and the package list aside before an update: <res>/snapshots/<time>-<name>/
fn snapshot_pack(res: &Path, dest: &Path, name: &str) -> Result<PathBuf, String> {
    let stamp = crate::now_iso().replace(':', "-");
    let snap = res.join("snapshots").join(format!("{stamp}-{name}"));
    fs::create_dir_all(&snap).map_err(|e| format!("Snapshot folder cannot be created: {e}"))?;
    let p = Paths::new(res);
    if let Some(f) = freeze(&p, &proc::venv_python(&p.venv)) {
        let _ = fs::write(snap.join("pip-freeze.txt"), f);
    }
    fs::rename(dest, snap.join(name)).map_err(|e| format!("{name} cannot be moved into the snapshot: {e}"))?;
    Ok(snap)
}

fn remember_pack(res: &Path, name: &str, source: &str, rev: &str) -> Result<(), String> {
    let mut packs = resources::read_manifest(res)["nodePacks"].clone();
    if !packs.is_object() {
        packs = json!({});
    }
    packs[name] = json!({ "source": source, "revision": rev, "version": pack_version(&res.join("custom_nodes").join(name)), "installedAt": crate::now_iso() });
    resources::write_manifest(res, json!({ "nodePacks": packs }))
}

/// What to do with one pack.
#[derive(Debug, PartialEq)]
enum PackAction {
    Install,
    Update(String), // installed version below minVersion
    Repair,
    Skip,
}

fn pack_action(dest: &Path, pack: &PackSpec) -> PackAction {
    if !dest.exists() {
        return PackAction::Install;
    }
    if let (Some(want), Some(have)) = (pack.min_version.as_deref(), pack_version(dest)) {
        if !version_at_least(&have, want) {
            return PackAction::Update(have);
        }
    }
    if pack.repair {
        PackAction::Repair
    } else {
        PackAction::Skip
    }
}

fn install_one(res: &Path, pack: &PackSpec, name: &str, st: &Assets, log: &Log, report: &Report) -> Result<&'static str, String> {
    let dest = res.join("custom_nodes").join(name);
    let action = pack_action(&dest, pack);
    if action == PackAction::Skip {
        log(format!("{name}: already there, skipped"));
        return Ok("skipped");
    }
    if action == PackAction::Repair {
        log(format!("── {name}: ComfyUI did not load it – installing its dependencies again"));
        report(Progress { id: name.into(), received: 0, total: None, state: "running", message: None });
        install_deps(res, &dest, name, &pack.packages, st, log)?;
        return Ok("done");
    }
    log(match &action {
        PackAction::Update(have) => format!("── {name}: {have} is older than {} – updating from {}", pack.min_version.as_deref().unwrap_or("?"), pack.source),
        _ => format!("── {name} from {}", pack.source),
    });
    report(Progress { id: name.into(), received: 0, total: None, state: "running", message: None });
    let tmp = res.join("custom_nodes").join(format!(".{name}.download"));
    let _ = fs::remove_dir_all(&tmp);
    let rev = match fetch_pack(&pack.source, &tmp, name, st, log, report) {
        Ok(rev) => rev,
        Err(e) => {
            let _ = fs::remove_dir_all(&tmp);
            return Err(e);
        }
    };
    let snap = match action {
        PackAction::Update(_) => Some(snapshot_pack(res, &dest, name)?),
        _ => None,
    };
    let r = fs::rename(&tmp, &dest).map_err(|e| e.to_string()).and_then(|_| install_deps(res, &dest, name, &pack.packages, st, log)).and_then(|_| remember_pack(res, name, &pack.source, &rev));
    if let Err(e) = r {
        let _ = fs::remove_dir_all(&tmp);
        if let Some(snap) = snap {
            // rollback: the previous version goes back where it was
            let _ = fs::remove_dir_all(&dest);
            if fs::rename(snap.join(name), &dest).is_ok() {
                log(format!("{name}: update failed – the previous version is back (snapshot in {})", snap.display()));
            }
        }
        return Err(e);
    }
    if let Some(snap) = snap {
        log(format!("{name}: updated; the previous version is kept in {}", snap.display()));
    }
    Ok("done")
}

fn install_packs(res: &Path, packs: &[PackSpec], st: &Assets, log: Log, report: Report) -> Result<(), String> {
    let p = Paths::new(res);
    let py = proc::venv_python(&p.venv);
    if !p.uv.exists() || !py.exists() {
        return Err("The app's own ComfyUI is not fully installed (uv or Python is missing).".into());
    }
    let mut failed = vec![];
    for pack in packs {
        let id = pack.name.clone();
        let name = safe_name(&pack.name)?;
        match install_one(res, pack, name, st, &log, &report) {
            Ok(state) => report(Progress { id, received: 0, total: None, state, message: (state == "skipped").then(|| "already there".into()) }),
            Err(e) => {
                log(format!("{name}: {e}"));
                report(Progress { id, received: 0, total: None, state: "error", message: Some(e.clone()) });
                failed.push(name.to_string());
                if st.cancelled.load(Ordering::SeqCst) {
                    return Err("Cancelled".into());
                }
            }
        }
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(format!("Not installed: {}", failed.join(", ")))
    }
}

fn download_models(res: &Path, models: &[ModelSpec], st: &Assets, log: Log, report: Report) -> Result<(), String> {
    let mut failed = vec![];
    for m in models {
        let folder: Vec<&str> = m.folder.split('/').collect();
        if folder.iter().any(|s| safe_name(s).is_err()) || safe_name(&m.file).is_err() || !m.url.starts_with("https://") {
            return Err(format!("Invalid model: {}/{}", m.folder, m.file));
        }
        let dest = folder.iter().fold(res.join("models"), |p, s| p.join(s)).join(&m.file);
        if dest.exists() {
            report(Progress { id: m.file.clone(), received: 0, total: None, state: "skipped", message: Some("already there".into()) });
            continue;
        }
        log(format!("── {}/{}", m.folder, m.file));
        report(Progress { id: m.file.clone(), received: 0, total: None, state: "running", message: None });
        if let Err(e) = download(&m.url, &dest, &m.file, &report, &st.cancelled) {
            log(format!("{}: {e}", m.file));
            report(Progress { id: m.file.clone(), received: 0, total: None, state: "error", message: Some(e) });
            failed.push(m.file.clone());
            if st.cancelled.load(Ordering::SeqCst) {
                return Err("Cancelled".into());
            }
        }
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(format!("Not downloaded: {}", failed.join(", ")))
    }
}

/// Run `job` on a worker thread with the shared busy flag, log and progress events.
async fn run_job<F>(app: AppHandle, st: Arc<Assets>, job: F) -> Result<(), String>
where
    F: FnOnce(&Assets, Log, Report) -> Result<(), String> + Send + 'static,
{
    if st.running.swap(true, Ordering::SeqCst) {
        return Err("A download is already running.".into());
    }
    st.cancelled.store(false, Ordering::SeqCst);
    let s2 = st.clone();
    let r = tauri::async_runtime::spawn_blocking(move || {
        let a = app.clone();
        let log: Log = Arc::new(move |l| {
            let _ = a.emit("assets-log", l);
        });
        let report: Report = Arc::new(move |p| {
            let _ = app.emit("assets-progress", p);
        });
        job(&s2, log, report)
    })
    .await;
    st.running.store(false, Ordering::SeqCst);
    r.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn nodes_install(app: AppHandle, state: State<'_, Arc<Assets>>, resource_dir: String, packs: Vec<PackSpec>) -> Result<(), String> {
    run_job(app, state.inner().clone(), move |st, log, report| install_packs(Path::new(&resource_dir), &packs, st, log, report)).await
}

#[tauri::command]
pub async fn models_download(app: AppHandle, state: State<'_, Arc<Assets>>, resource_dir: String, models: Vec<ModelSpec>) -> Result<(), String> {
    run_job(app, state.inner().clone(), move |st, log, report| download_models(Path::new(&resource_dir), &models, st, log, report)).await
}

#[tauri::command]
pub fn assets_cancel(state: State<'_, Arc<Assets>>) {
    state.cancelled.store(true, Ordering::SeqCst);
    if let Some(pid) = *state.current.lock().unwrap() {
        proc::kill_tree(pid);
    }
}

/// Remember which licences the user confirmed before downloading (comfgui.json → licencesAccepted).
#[tauri::command]
pub fn licences_accept(resource_dir: String, licences: Vec<Value>) -> Result<(), String> {
    let res = PathBuf::from(resource_dir);
    let mut acc = resources::read_manifest(&res)["licencesAccepted"].clone();
    if !acc.is_object() {
        acc = json!({});
    }
    for l in licences {
        if let Some(name) = l["name"].as_str() {
            acc[name] = json!({ "url": l["url"], "acceptedAt": crate::now_iso() });
        }
    }
    resources::write_manifest(&res, json!({ "licencesAccepted": acc }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sources() {
        assert_eq!(github_repo("https://github.com/city96/ComfyUI-GGUF"), Some(("city96".into(), "ComfyUI-GGUF".into())));
        assert_eq!(github_repo("https://github.com/city96/ComfyUI-GGUF.git/"), Some(("city96".into(), "ComfyUI-GGUF".into())));
        assert_eq!(github_repo("https://github.com/city96/ComfyUI-GGUF/tree/main"), None);
        assert_eq!(
            hf_folder("https://huggingface.co/Viggle/Viggle-Remake/tree/main/comfyui/ComfyUI-Viggle-Remake"),
            Some(("Viggle/Viggle-Remake".into(), "main".into(), "comfyui/ComfyUI-Viggle-Remake".into()))
        );
        assert!(safe_name("..").is_err() && safe_name("a/b").is_err() && safe_name("ComfyUI-GGUF").is_ok());
    }

    fn tmp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("comfgui-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn versions() {
        assert!(version_at_least("0.4.1", "0.4.0"));
        assert!(version_at_least("0.4.0", "0.4"));
        assert!(version_at_least("v1.0.0", "0.9.9"));
        assert!(!version_at_least("0.3.9", "0.4.0"));
        assert!(!version_at_least("0.10", "0.11.0"));
    }

    #[test]
    fn pack_files() {
        let d = tmp_dir("pack");
        assert_eq!(pack_version(&d), None);
        assert_eq!(deps_file(&d), None);
        fs::write(d.join("pyproject.toml"), "[tool.x]\nversion = \"9\"\n[project]\nname = \"x\"\nversion = \"0.2.0\"\ndependencies = [\"numpy\"]\n").unwrap();
        assert_eq!(pack_version(&d).as_deref(), Some("0.2.0"));
        assert_eq!(deps_file(&d), Some(d.join("pyproject.toml")));
        fs::write(d.join("requirements.txt"), "numpy\n").unwrap();
        assert_eq!(deps_file(&d), Some(d.join("requirements.txt")));
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn actions() {
        let d = tmp_dir("action");
        let dest = d.join("Pack");
        let spec = |min: Option<&str>, repair| PackSpec { name: "Pack".into(), source: "https://github.com/a/b".into(), min_version: min.map(str::to_string), repair, packages: vec![] };
        assert_eq!(pack_action(&dest, &spec(Some("1.0"), true)), PackAction::Install);
        fs::create_dir_all(&dest).unwrap();
        assert_eq!(pack_action(&dest, &spec(None, false)), PackAction::Skip);
        assert_eq!(pack_action(&dest, &spec(None, true)), PackAction::Repair);
        // without a version in the pack, minVersion cannot be checked: never replace it blindly
        assert_eq!(pack_action(&dest, &spec(Some("1.0"), false)), PackAction::Skip);
        fs::write(dest.join("pyproject.toml"), "[project]\nversion = \"0.9.0\"\n").unwrap();
        assert_eq!(pack_action(&dest, &spec(Some("1.0"), false)), PackAction::Update("0.9.0".into()));
        assert_eq!(pack_action(&dest, &spec(Some("0.9"), false)), PackAction::Skip);
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn torch_lines() {
        let f = "numpy==2.1.0\ntorch==2.9.0+cu130\ntorchaudio==2.9.0+cu130\ntorchsde==0.2.6\ntorchvision==0.24.0+cu130\n";
        assert_eq!(torch_pins(f), vec!["torch==2.9.0+cu130", "torchaudio==2.9.0+cu130", "torchvision==0.24.0+cu130"]);
    }

    /// Resume: a cut-off .part file is continued with a Range request and ends up byte-identical.
    #[test]
    #[ignore]
    fn download_resumes() {
        let dir = std::env::temp_dir().join(format!("comfgui-dl-{}", std::process::id()));
        let url = "https://github.com/astral-sh/uv/releases/download/0.9.0/uv-x86_64-unknown-linux-gnu.tar.gz";
        let st = Assets::default();
        let quiet: Report = Arc::new(|_| {});
        let full = dir.join("full.tgz");
        download(url, &full, "a", &quiet, &st.cancelled).unwrap();
        let bytes = fs::read(&full).unwrap();
        let cut = dir.join("cut.tgz");
        fs::write(format!("{}.part", cut.display()), &bytes[..bytes.len() / 3]).unwrap();
        download(url, &cut, "b", &quiet, &st.cancelled).unwrap();
        assert_eq!(fs::read(&cut).unwrap(), bytes);
        let _ = fs::remove_dir_all(dir);
    }

    /// The replacer's GitHub packs into a resource folder made by the install test: fresh install, a repair,
    /// and an update below minVersion with snapshot. COMFGUI_INSTALL_TEST=/tmp/res cargo test packs_real -- --ignored --nocapture
    #[test]
    #[ignore]
    fn packs_real() {
        let res = PathBuf::from(std::env::var("COMFGUI_INSTALL_TEST").unwrap());
        let st = Assets::default();
        let log: Log = Arc::new(|l| println!("{l}"));
        let report: Report = Arc::new(|p| println!("  {} {} {:?}", p.id, p.state, p.message));
        let pack = |name: &str, source: &str, min: Option<&str>, repair| PackSpec { name: name.into(), source: source.into(), min_version: min.map(str::to_string), repair, packages: vec![] };
        let wn = "https://github.com/WepeNerd/ComfyUI-WepeNerd";
        let h3 = "https://github.com/Zironic/H3-Optimizations";
        install_packs(&res, &[pack("ComfyUI-WepeNerd", wn, None, true), pack("H3-Optimizations", h3, Some("0.4.0"), true)], &st, log.clone(), report.clone()).unwrap();
        assert!(res.join("custom_nodes/ComfyUI-WepeNerd/ripple_node.py").exists());
        // a second run with repair installs only the dependencies again
        install_packs(&res, &[pack("ComfyUI-WepeNerd", wn, None, true)], &st, log.clone(), report.clone()).unwrap();
        // pretend the installed version is old: the update keeps a snapshot
        let toml = res.join("custom_nodes/ComfyUI-WepeNerd/pyproject.toml");
        let text = fs::read_to_string(&toml).unwrap();
        fs::write(&toml, text.replacen("version = \"", "version = \"0.0.0-old\"\n#", 1)).unwrap();
        install_packs(&res, &[pack("ComfyUI-WepeNerd", wn, Some("0.1.0"), false)], &st, log.clone(), report.clone()).unwrap();
        assert!(version_at_least(&pack_version(&res.join("custom_nodes/ComfyUI-WepeNerd")).unwrap(), "0.1.0"));
        let snaps: Vec<_> = fs::read_dir(res.join("snapshots")).unwrap().flatten().map(|e| e.path()).collect();
        assert!(snaps.iter().any(|s| s.join("ComfyUI-WepeNerd").exists() && s.join("pip-freeze.txt").exists()));
    }

    /// Real downloads into a resource folder made by the install test:
    /// COMFGUI_INSTALL_TEST=/tmp/res cargo test assets_real -- --ignored --nocapture
    #[test]
    #[ignore]
    fn assets_real() {
        let res = PathBuf::from(std::env::var("COMFGUI_INSTALL_TEST").unwrap());
        let st = Assets::default();
        let log: Log = Arc::new(|l| println!("{l}"));
        let report: Report = Arc::new(|p| println!("  {} {} {:?} {}", p.id, p.state, p.total, p.received));
        let packs = vec![
            PackSpec { name: "ComfyUI-GGUF".into(), source: "https://github.com/city96/ComfyUI-GGUF".into(), min_version: None, repair: false, packages: vec![] },
            PackSpec {
                name: "ComfyUI-Viggle-Remake".into(),
                source: "https://huggingface.co/Viggle/Viggle-Remake/tree/main/comfyui/ComfyUI-Viggle-Remake".into(),
                min_version: None,
                repair: false,
                packages: vec![],
            },
        ];
        install_packs(&res, &packs, &st, log.clone(), report.clone()).unwrap();
        let models = vec![ModelSpec {
            url: "https://huggingface.co/WepeNerd/H3_Ripple/resolve/main/minimax_H3_Ripple-v1.safetensors".into(),
            folder: "loras".into(),
            file: "minimax_H3_Ripple-v1.safetensors".into(),
        }];
        download_models(&res, &models, &st, log, report).unwrap();
        assert!(res.join("models/loras/minimax_H3_Ripple-v1.safetensors").exists());
    }
}
