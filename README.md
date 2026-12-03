# ComfGUI.replacer – Prototyp 0.2

Eine einfache Oberfläche im Kokon-Stil für einen ComfyUI-Workflow: einen Frame eines Videos mit
**Qwen Image 2.1** bearbeiten, dann überträgt **H3 Ripple** oder **Viggle Remake** (oder beide zum
Vergleich) die Änderung auf den ganzen Clip. ComfyUI läuft dabei im Hintergrund.

## Starten

```bash
npm install
npm run dev          # http://localhost:5173 – verbindet sich mit ComfyUI auf 127.0.0.1:8188
npm run build:demo   # dist-demo/index.html – klickbare Demo ohne Backend, eine Datei
```

Für den Browserbetrieb ComfyUI mit `--enable-cors-header` starten. Ohne erreichbares ComfyUI läuft
die App automatisch im Demo-Modus (Farbverschiebung statt echter Bearbeitung).

## Aufbau

| Datei | Inhalt |
|---|---|
| `src/lib/manifest.ts` | Workflow-Manifest: Modelle (URL, Ordner, Größe, GPU-Variante), Node-Packs, Lizenzen, 24-fps-/17n+5-Raster |
| `src/lib/graphs.ts` | ComfyUI-Graphen im API-Format: Frame bearbeiten, Ripple, Viggle |
| `src/lib/comfy.ts` | Client: Upload, `/prompt`, WebSocket-Fortschritt, `/history`, Preflight über `/object_info` und `/models` |
| `src/lib/engine.ts` | Echte Engine (ComfyUI) und Demo-Engine |
| `src/lib/vigglePrompt.ts` | Baut Viggles Prompt mit sechs Abschnitten aus drei einfachen Feldern |
| `src/components/*` | Oberfläche: Timeline, Bühne, Eingabefeld, Einrichtung |

Ripple und Viggle lesen dasselbe Shot-Fenster aus `WN_RippleClip`. Bearbeiteter Frame, Fenster
und Ton sind deshalb für beide gleich, und die Ergebnisse lassen sich Frame für Frame vergleichen.

## Quellen der Graphen

- Ripple + Qwen-Bearbeitung: nach `example_workflows/H3_Ripple_Local_Editor.json` aus
  [WepeNerd/ComfyUI-WepeNerd](https://github.com/WepeNerd/ComfyUI-WepeNerd) (MIT).
- Viggle: nach `comfyui/workflows/remake_swap_api.json` und `COMFYUI.md` aus
  [Viggle/Viggle-Remake](https://huggingface.co/Viggle/Viggle-Remake); die int8-/GGUF-Datei ersetzt Basis + LoRA.
- Abgeglichen mit dem Workflow „Ripple × Viggle Video Editor“ von AmberNova Studio (Gumroad), von dem auch die
  Idee stammt, beide Modelle zu vergleichen. Dessen Datei ist **nicht** enthalten; übernommen wurden Einstellungen
  (siehe unten), der Graph selbst ist nach den beiden Quellen oben gebaut.

## Änderungen in 0.2 (nach dem Abgleich mit AmberNovas Workflow)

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

## Offen (nächste Schritte)

1. Ein echter Lauf auf dem 3090-Rig – die Graphen sind gegen die Node-Quellen geprüft, aber noch nicht ausgeführt.
2. Node-Packs auf getestete Commits pinnen (`commit: "TODO"` im Manifest).
3. Tauri-Hülle wie bei Kokon Modal: eigenes ComfyUI mitliefern und starten, Modelle direkt herunterladen.
4. Zweiter Anker-Frame für lange Shots (Ripple), Viggle-Edit-Modus, Text-Encoder auf zweite GPU.
6. ComfyUI ≥ 0.43 voraussetzen und beim Verbinden prüfen.
5. Viggle-Prompt optional von einem lokalen LLM aus dem bearbeiteten Frame schreiben lassen.

## Lizenz

AGPL-3.0 (wie Kokon Modal). Modelle und Custom Nodes haben eigene Lizenzen – siehe Einrichtung in der App.
