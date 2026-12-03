// Custom node packs and models for the app's own ComfyUI (resource folder).
//   node packs: git clone (or the GitHub ZIP without git), or a single folder from a Hugging Face repo,
//               then their requirements.txt with uv into the shared venv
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
pub struct PackSpec {
    name: String,
    source: String,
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
        return Err(format!("Ungültiger Name: {s}"));
    }
    Ok(s)
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent("ComfGUI")
        .connect_timeout(Duration::from_secs(20))
        .timeout(None)
        .build()
        .map_err(|e| e.to_string())
}

fn with_token(url: &str, req: reqwest::blocking::RequestBuilder) -> reqwest::blocking::RequestBuilder {
    // gated Hugging Face repos: a token from the environment, never stored by the app
    match std::env::var("HF_TOKEN") {
        Ok(t) if url.starts_with("https://huggingface.co/") && !t.is_empty() => req.bearer_auth(t),
        _ => req,
    }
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
    let mut resp = req.send().and_then(|r| r.error_for_status()).map_err(|e| format!("Download fehlgeschlagen ({url}): {e}"))?;
    let resumed = resp.status() == reqwest::StatusCode::PARTIAL_CONTENT;
    let start = if resumed { have } else { 0 };
    let total = resp.content_length().map(|n| n + start);
    let mut out = fs::OpenOptions::new().create(true).write(true).append(resumed).truncate(!resumed).open(&part).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 1 << 20];
    let mut received = start;
    let mut last = Instant::now();
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err("Abgebrochen".into());
        }
        let n = resp.read(&mut buf).map_err(|e| format!("Download unterbrochen – beim nächsten Versuch geht es hier weiter ({e})"))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(|e| format!("Schreiben fehlgeschlagen (Platte voll?): {e}"))?;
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
            return Err(format!("Download unvollständig ({received} von {t} Bytes) – bitte erneut versuchen"));
        }
    }
    fs::rename(&part, dest).map_err(|e| e.to_string())?;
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
        log(format!("Git nicht gefunden – lade {url}"));
        let mut resp = client()?.get(&url).send().and_then(|r| r.error_for_status()).map_err(|e| format!("Download fehlgeschlagen: {e}"))?;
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
            .map_err(|e| format!("Ordnerliste von Hugging Face nicht abrufbar: {e}"))?;
        let files: Vec<&str> = list.iter().filter(|e| e["type"] == "file").filter_map(|e| e["path"].as_str()).collect();
        if files.is_empty() {
            return Err(format!("Im Ordner {folder} liegen keine Dateien."));
        }
        let total: u64 = list.iter().filter(|e| e["type"] == "file").filter_map(|e| e["size"].as_u64()).sum();
        if total > 2_000_000_000 {
            return Err(format!("Der Ordner ist {} GB groß – das ist kein Node-Pack.", total / 1_000_000_000));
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
    Err(format!("Diese Quelle kann die App noch nicht laden: {source}"))
}

fn install_packs(res: &Path, packs: &[PackSpec], st: &Assets, log: Log, report: Report) -> Result<(), String> {
    let p = Paths::new(res);
    let py = proc::venv_python(&p.venv);
    if !p.uv.exists() || !py.exists() {
        return Err("Das eigene ComfyUI ist nicht vollständig installiert (uv oder Python fehlt).".into());
    }
    let mut failed = vec![];
    for pack in packs {
        let id = pack.name.clone();
        let name = safe_name(&pack.name)?;
        let dest = res.join("custom_nodes").join(name);
        if dest.exists() {
            log(format!("{name}: schon vorhanden, übersprungen"));
            report(Progress { id, received: 0, total: None, state: "skipped", message: Some("schon vorhanden".into()) });
            continue;
        }
        log(format!("── {name} von {}", pack.source));
        report(Progress { id: id.clone(), received: 0, total: None, state: "running", message: None });
        let tmp = res.join("custom_nodes").join(format!(".{name}.download"));
        let _ = fs::remove_dir_all(&tmp);
        let r = fetch_pack(&pack.source, &tmp, &id, st, &log, &report).and_then(|rev| {
            fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
            let req = dest.join("requirements.txt");
            if req.exists() {
                log(format!("{name}: requirements.txt mit uv"));
                let mut c = p.uv();
                c.args(["pip", "install", "--python"]).arg(&py).arg("-r").arg(&req);
                run_logged(&mut c, log.clone(), &st.current)?;
            }
            let mut packs = resources::read_manifest(res)["nodePacks"].clone();
            if !packs.is_object() {
                packs = json!({});
            }
            packs[name] = json!({ "source": pack.source, "revision": rev, "installedAt": crate::now_iso() });
            resources::write_manifest(res, json!({ "nodePacks": packs }))
        });
        match r {
            Ok(()) => report(Progress { id, received: 0, total: None, state: "done", message: None }),
            Err(e) => {
                let _ = fs::remove_dir_all(&tmp);
                log(format!("{name}: {e}"));
                report(Progress { id, received: 0, total: None, state: "error", message: Some(e.clone()) });
                failed.push(name.to_string());
                if st.cancelled.load(Ordering::SeqCst) {
                    return Err("Abgebrochen".into());
                }
            }
        }
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(format!("Nicht installiert: {}", failed.join(", ")))
    }
}

fn download_models(res: &Path, models: &[ModelSpec], st: &Assets, log: Log, report: Report) -> Result<(), String> {
    let mut failed = vec![];
    for m in models {
        let folder: Vec<&str> = m.folder.split('/').collect();
        if folder.iter().any(|s| safe_name(s).is_err()) || safe_name(&m.file).is_err() || !m.url.starts_with("https://") {
            return Err(format!("Ungültiges Modell: {}/{}", m.folder, m.file));
        }
        let dest = folder.iter().fold(res.join("models"), |p, s| p.join(s)).join(&m.file);
        if dest.exists() {
            report(Progress { id: m.file.clone(), received: 0, total: None, state: "skipped", message: Some("schon vorhanden".into()) });
            continue;
        }
        log(format!("── {}/{}", m.folder, m.file));
        report(Progress { id: m.file.clone(), received: 0, total: None, state: "running", message: None });
        if let Err(e) = download(&m.url, &dest, &m.file, &report, &st.cancelled) {
            log(format!("{}: {e}", m.file));
            report(Progress { id: m.file.clone(), received: 0, total: None, state: "error", message: Some(e) });
            failed.push(m.file.clone());
            if st.cancelled.load(Ordering::SeqCst) {
                return Err("Abgebrochen".into());
            }
        }
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(format!("Nicht geladen: {}", failed.join(", ")))
    }
}

/// Run `job` on a worker thread with the shared busy flag, log and progress events.
async fn run_job<F>(app: AppHandle, st: Arc<Assets>, job: F) -> Result<(), String>
where
    F: FnOnce(&Assets, Log, Report) -> Result<(), String> + Send + 'static,
{
    if st.running.swap(true, Ordering::SeqCst) {
        return Err("Es läuft schon ein Download.".into());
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
            PackSpec { name: "ComfyUI-GGUF".into(), source: "https://github.com/city96/ComfyUI-GGUF".into() },
            PackSpec { name: "ComfyUI-Viggle-Remake".into(), source: "https://huggingface.co/Viggle/Viggle-Remake/tree/main/comfyui/ComfyUI-Viggle-Remake".into() },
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
