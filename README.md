# ComfGUI

Desktop-App (Tauri, Windows + Apple Silicon), die ComfyUI-Workflows als **Tabs** mit einer einfachen Oberfläche
im Kokon-Stil bedienbar macht. ComfyUI läuft im Hintergrund – auf demselben Rechner oder auf einem anderen
(z. B. einem Rechner mit großer NVIDIA-Karte) – und wird nur über seine API angesprochen.

Erster Tab: **CGUI.replacer** – einen Frame mit Qwen Image 2.1 bearbeiten, H3 Ripple oder Viggle Remake übertragen
die Änderung auf den ganzen Clip (siehe [tabs/replacer](tabs/replacer), Anleitung: [GUIDE.md](tabs/replacer/GUIDE.md)).
Zweiter Tab: **CGUI.ideogram** – Bilder mit Ideogram 4.6 Dev erzeugen und bearbeiten (bis zu drei Bilder, optional
Maske per Wort über SAM3; siehe [tabs/ideogram](tabs/ideogram), Anleitung: [GUIDE.md](tabs/ideogram/GUIDE.md)).

## Starten

```bash
npm install
npm run tauri dev    # Desktop-App (braucht Rust; unter Linux zusätzlich webkit2gtk-4.1)
npm run tauri build  # Installer: Windows .exe (NSIS), macOS .dmg
npm run dev          # nur die Oberfläche im Browser, http://localhost:5173
npm run build:demo   # dist-demo/index.html – klickbare Demo ohne Backend, eine Datei
```

Im Browser kann die App nichts installieren und keine Ordner wählen; sie verbindet sich nur mit einem laufenden
ComfyUI (mit `--enable-cors-header` gestartet). In der Desktop-App laufen HTTP und WebSocket über Rust, dort braucht
ein entferntes ComfyUI nur `--listen`.

Testbuilds für Windows und Apple Silicon baut GitHub Actions bei jedem Pull Request (unsigniert, als Artefakt).

## Erster Start

1. **Ressourcen-Ordner** wählen (Vorschlag `~/ComfGUI`). Darin liegen ComfyUI, Python-Umgebung, Custom Nodes,
   Modelle und importierte Tabs – getrennt von der App, damit andere Apps denselben Ordner nutzen können.
2. **ComfyUI** wählen:
   - **Installieren:** uv (aus dem GitHub-Release), das aktuelle ComfyUI-Release als Git-Checkout (ohne Git als ZIP),
     Python 3.13 und PyTorch (Windows: CUDA 13.0, Mac: MPS) – alles im Ressourcen-Ordner. Bereits erledigte
     Schritte werden beim erneuten Versuch übersprungen.
   - **Vorhandenes ComfyUI:** Ordner wählen; die App findet `main.py` und das Python daneben (`venv`, `.venv`,
     `python_embeded` der Portable-Version) und startet es selbst.
   - **Anderer Rechner:** nur die Adresse, z. B. `http://192.168.1.20:8188`.

Das eigene ComfyUI startet mit `--base-directory <Ressourcen-Ordner>`, also mit Modellen, Custom Nodes, Ein- und
Ausgaben aus dem gemeinsamen Ordner, und wird beim Beenden der App mit beendet.

```
ComfGUI/
  comfyui/        ComfyUI (Git-Checkout)
  python/         uv/, venv/, interpreters/, cache/
  custom_nodes/   Node-Packs
  models/         checkpoints, diffusion_models, text_encoders, vae, loras …
  input/ output/ user/
  tabs/           importierte Tabs (CGUI.<name>/)
  snapshots/      später: Stände für Rollback
  comfgui.json    was installiert ist
```

## Tabs

Ein Tab ist ein Ordner mit `tab.json` (Format in [src/shell/tabFormat.ts](src/shell/tabFormat.ts)):

| Teil | Inhalt |
|---|---|
| `tab.json` | ID `CGUI.<name>`, Name, Version, Anforderungen, Modelle (URL/Ordner/Größe/GPU-Profil), Node-Packs mit Quelle und Mindestversion, Lizenzen, bei einfachen Tabs die Workflows mit ihren sichtbaren Eingaben |
| `graphs/` | ComfyUI-Graphen im API-Format |
| `ui/` | nur bei Spezial-Tabs (eigene Oberfläche) – von außen noch nicht ladbar |
| `GUIDE.md` | optional: Anleitung für Nutzer (Markdown, Englisch), in `tab.json` unter `"guide"` genannt; die App zeigt sie über den Knopf **Guide** in der Tab-Leiste |

- **Einfache Tabs** (`"ui": "simple"`): Die App baut aus den markierten Eingaben (`node`, `field`, `kind`: text,
  textarea, number, seed, image, select, toggle) ein Formular, setzt die Werte in den Graphen und zeigt die Ergebnisse.
  Beispiel: [examples/tabs/text-to-image](examples/tabs/text-to-image).
- **Spezial-Tabs** (`"ui": "builtin:<name>"`) bringen eine eigene Oberfläche mit, die in die App eingebaut ist – wie der Replacer.

**Import tab** prüft `tab.json`, zeigt Node-Packs mit ihrer Quelle, Modelle und Lizenzen und kopiert den Ordner
erst danach nach `tabs/`.

**Was ein Tab braucht** (Info-Knopf im Tab, beim Replacer „Models & nodes“) prüft gegen das verbundene ComfyUI, was fehlt:

- **Eigenes ComfyUI:** „Install what's missing“. Node-Packs kommen per Git (ohne Git als ZIP) oder – bei Quellen wie
  `huggingface.co/<repo>/tree/<rev>/<ordner>` – nur als dieser eine Ordner nach `custom_nodes/`, danach ihre
  `requirements.txt` mit uv; ComfyUI startet neu. Modelle werden nach `models/<ordner>/` geladen, abgebrochene Downloads
  setzen fort. Vorher werden die Quellen und die Lizenzen bestätigt; die Bestätigungen stehen in `comfgui.json`.
  Für gesperrte Hugging-Face-Repos liest die App ein `HF_TOKEN` aus der Umgebung.
- **Vorhandenes oder entferntes ComfyUI:** die App installiert dort nichts selbst, sondern zeigt für jedes fehlende Teil
  den Zielpfad (beim vorhandenen ComfyUI absolut, beim entfernten relativ zum ComfyUI-Ordner), einen Direkt-Link und
  Befehle zum Kopieren (`git clone`, `hf download`, `curl`).

## Aufbau

| Pfad | Inhalt |
|---|---|
| `src/App.tsx` | Hülle: Sidebar, Tab-Leiste, Startseite |
| `src/shell/` | Einrichtung beim ersten Start, Einstellungen, Verbindung (`backend.ts`), Tab-Format, Import, einfache Tabs |
| `src/comfy/comfy.ts` | ComfyUI-Client: Upload, `/prompt`, WebSocket-Fortschritt, `/history`, Preflight über `/object_info` und `/models` |
| `src-tauri/` | Rust: Einstellungen, Ressourcen-Ordner, Installation mit uv, ComfyUI starten/beenden, Tabs auf der Platte |
| `tabs/replacer/` | CGUI.replacer: `tab.json` und seine Oberfläche |
| `tabs/ideogram/` | CGUI.ideogram: `tab.json`, Graphen und Oberfläche |
| `examples/tabs/` | Beispiel-Tabs zum Importieren |

## Offen (nächste Schritte)

1. Mindestversionen der Node-Packs prüfen; Speicherplatz vor großen Downloads prüfen.
2. Updates von ComfyUI, Nodes und Tabs mit Snapshot und Rollback.
3. Einfache Tabs direkt aus einem ComfyUI-Workflow erzeugen (Eingaben anklicken statt tab.json schreiben).
4. Ein echter Lauf des Replacers auf dem 3090-Rig; Node-Packs auf getestete Mindestversionen setzen.
5. Signierte Releases für Windows und Apple Silicon.

## CGUI.replacer

### Quellen der Graphen

- Ripple + Qwen-Bearbeitung: nach `example_workflows/H3_Ripple_Local_Editor.json` aus
  [WepeNerd/ComfyUI-WepeNerd](https://github.com/WepeNerd/ComfyUI-WepeNerd) (MIT).
- Viggle: nach `comfyui/workflows/remake_swap_api.json` und `COMFYUI.md` aus
  [Viggle/Viggle-Remake](https://huggingface.co/Viggle/Viggle-Remake); die int8-/GGUF-Datei ersetzt Basis + LoRA.
- Abgeglichen mit dem Workflow „Ripple × Viggle Video Editor“ von AmberNova Studio (Gumroad), von dem auch die
  Idee stammt, beide Modelle zu vergleichen. Dessen Datei ist **nicht** enthalten; übernommen wurden Einstellungen
  (siehe unten), der Graph selbst ist nach den beiden Quellen oben gebaut.

### Änderungen in 0.2 (nach dem Abgleich mit AmberNovas Workflow)

- `WN_VAEDeGrid` entfernt das VAE-Gittermuster aus dem bearbeiteten Frame, bevor er Anker für H3 wird.
- Qwen Image 2.1 in bf16 auf 16–24 GB und RTX 50 (wie dort getestet), int8 nur noch für 12 GB.
- Viggle: Frame-Zahl und Leinwand kommen aus dem Fenster selbst (`GetImageSize`), das Ergebnis wird für den
  Vergleich auf die Ripple-Größe skaliert.
- Viggle-Prompt aus drei Feldern: wer im Original ist, wie die neue Figur aussieht, was passiert.
- Getrennte Seeds: Qwen/Ripple fest, Viggle mit „Neue Viggle-Variante“.
- Standardfenster 124 Frames (5,17 s) – passt für beide Modelle, auch Viggle int8 bei 736p auf 24 GB.
- Modelle in Unterordnern (z. B. `loras/minimax/…`) werden erkannt und mit ihrem echten Namen geladen.
- Optional: INT8-Attention („comfy kitchen“) für Ripple und Viggle, experimentell.
- Nicht übernommen: der Knoten `H3SLAAttention` (Sparse Attention) aus AmberNovas Beschleunigungs-Subgraph – er
  gehört zu keinem der dort genannten Node-Packs und seine Herkunft ist unklar.

### Änderungen in 0.3 (H3 schneller)

- Neues Node-Pack [Zironic/H3-Optimizations](https://github.com/Zironic/H3-Optimizations) (ab 0.4.0, ComfyUI ab 0.40):
  **H3 Memory Optimization** (gleiche Rechnung, weniger VRAM). Seit 0.4.2 ein Schalter in der Einrichtung,
  Standard aus: auf einer 3090 unter Windows brachte ihr nativer INT8-QKV-Pfad ComfyUI zum Absturz.
- Optional in der Einrichtung: **Sparse Attention** (15 % Video-Attention, dichter Start) – schneller, kann das
  Ergebnis leicht verändern. Text-, Referenz- und Audio-Attention bleiben vollständig.
- Geprüft und nicht übernommen: die eigenen Knoten von
  [NoiraDEVILNodes](https://github.com/NoiraDEVIL/NoiraDEVILNodes). Ihr Cache verlangt einen byte-genauen
  ComfyUI-Commit (sonst Abbruch), den ungeprunten 50-Schritt-Checkpoint und keine LoRAs. Ripple und Viggle nutzen
  geprunte int8-Modelle mit LoRAs und 6 Schritten – dort greift er nicht. Die Beschleunigung, die NoiraDEVIL von
  H3-Optimizations übernimmt, ist eingebaut.
- H3-Optimizations hat im Repository keine Lizenzdatei; die App zeigt das so an.

## Lizenz

AGPL-3.0 (wie Kokon Modal). ComfyUI (GPL-3.0), Modelle und Custom Nodes haben eigene Lizenzen – die App zeigt sie
vor dem Download an.
