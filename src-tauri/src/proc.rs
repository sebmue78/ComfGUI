// Running external programs (uv, git, python) with their output streamed line by line.

use std::io::{BufReader, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

/// A command without a console window popping up on Windows.
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

/// Read a pipe and call `on_line` for every line. Progress bars that redraw with `\r` count as lines too.
pub fn pump<R: Read + Send + 'static>(reader: R, on_line: Arc<dyn Fn(String) + Send + Sync>) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut r = BufReader::new(reader);
        let mut buf = [0u8; 4096];
        let mut line: Vec<u8> = Vec::new();
        loop {
            match r.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    for &b in &buf[..n] {
                        if b == b'\n' || b == b'\r' {
                            if !line.is_empty() {
                                on_line(String::from_utf8_lossy(&line).trim_end().to_string());
                                line.clear();
                            }
                        } else {
                            line.push(b);
                        }
                    }
                }
            }
        }
        if !line.is_empty() {
            on_line(String::from_utf8_lossy(&line).trim_end().to_string());
        }
    })
}

/// Start `cmd` with both pipes going to `on_line`.
pub fn spawn_logged(cmd: &mut Command, on_line: Arc<dyn Fn(String) + Send + Sync>) -> std::io::Result<(Child, Vec<thread::JoinHandle<()>>)> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn()?;
    let out = child.stdout.take().map(|o| pump(o, on_line.clone()));
    let err = child.stderr.take().map(|e| pump(e, on_line.clone()));
    Ok((child, out.into_iter().chain(err).collect()))
}

/// Ends a process and everything it started (uv spawns its own helpers).
pub fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        let _ = command("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-TERM", &pid.to_string()]).status();
    }
}

/// Run to the end; the pid is kept in `current` so a cancel can kill it. Fails with the last lines of output.
pub fn run_logged(cmd: &mut Command, on_line: Arc<dyn Fn(String) + Send + Sync>, current: &Mutex<Option<u32>>) -> Result<(), String> {
    let tail: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let t = tail.clone();
    let log: Arc<dyn Fn(String) + Send + Sync> = Arc::new(move |l: String| {
        {
            let mut v = t.lock().unwrap();
            v.push(l.clone());
            if v.len() > 12 {
                v.remove(0);
            }
        }
        on_line(l)
    });
    let program = cmd.get_program().to_string_lossy().to_string();
    let (mut child, pumps) = spawn_logged(cmd, log).map_err(|e| format!("{program} lässt sich nicht starten: {e}"))?;
    *current.lock().unwrap() = Some(child.id());
    let status = child.wait();
    *current.lock().unwrap() = None;
    for p in pumps {
        let _ = p.join();
    }
    match status {
        Ok(s) if s.success() => Ok(()),
        Ok(s) => Err(format!("{program} ist mit Code {} abgebrochen:\n{}", s.code().map(|c| c.to_string()).unwrap_or("?".into()), tail.lock().unwrap().join("\n"))),
        Err(e) => Err(format!("{program}: {e}")),
    }
}

/// Is `program` on PATH (e.g. git)?
pub fn available(program: &str) -> bool {
    command(program).arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
}

/// The python inside a virtual environment.
pub fn venv_python(venv: &Path) -> std::path::PathBuf {
    if cfg!(windows) {
        venv.join("Scripts").join("python.exe")
    } else {
        venv.join("bin").join("python")
    }
}
