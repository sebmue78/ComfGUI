import type { EditResult, ModelId, RenderResult } from "./engine";
import { FPS, gridFrames, VIGGLE_MAX_FRAMES, VIGGLE_MIN_FRAMES } from "./manifest";
import type { ViggleFields } from "./vigglePrompt";

export type View = "original" | "frame" | "ripple" | "viggle" | "compare";
export type Step = "edit" | "render";
export type Choice = ModelId | "both";

export type ShotKey = { windowStart: number; marker: number; seconds: number; megapixels: number };

export type Project = {
  id: string;
  name: string;
  file: File;
  url: string;
  duration: number; // seconds
  thumbs: string[];
  windowStart: number; // frame on the 24 fps timeline
  seconds: number;
  megapixels: number;
  marker: number; // frame inside the window
  instruction: string;
  reference?: { file: File; url: string };
  seed: number; // Qwen + Ripple: fixed, so edits stay comparable
  viggleSeed: number; // Viggle: "new take" draws a new one
  edited?: EditResult & { key: ShotKey };
  results: Partial<Record<ModelId, RenderResult & { key: ShotKey }>>;
  choice: Choice;
  viggle: ViggleFields;
  vigglePrompt?: string; // the user's own edit of the generated prompt
  shortEdge: 480 | 736;
  step: Step;
  view: View;
  createdAt: number;
};

export const totalFrames = (p: Pick<Project, "duration">) => Math.max(1, Math.floor(p.duration * FPS));
export const windowFrames = (p: Pick<Project, "seconds">) => gridFrames(p.seconds);
export const shotKey = (p: Project): ShotKey => ({ windowStart: p.windowStart, marker: p.marker, seconds: p.seconds, megapixels: p.megapixels });
export const sameKey = (a?: ShotKey, b?: ShotKey) => !!a && !!b && a.windowStart === b.windowStart && a.marker === b.marker && a.seconds === b.seconds && a.megapixels === b.megapixels;

/** Keep the window inside the clip and the marker inside the window. */
export function clamp(p: Project): Project {
  const total = totalFrames(p);
  const maxSeconds = Math.min(VIGGLE_MAX_FRAMES / FPS, total / FPS);
  let seconds = Math.min(p.seconds, maxSeconds);
  while (gridFrames(seconds) > total && seconds > 0.3) seconds -= 1 / FPS;
  const wf = gridFrames(seconds);
  const windowStart = Math.max(0, Math.min(p.windowStart, total - wf));
  const marker = Math.max(0, Math.min(p.marker, wf - 1));
  return { ...p, seconds, windowStart, marker };
}

export const viggleFits = (p: Project) => windowFrames(p) >= VIGGLE_MIN_FRAMES && windowFrames(p) <= VIGGLE_MAX_FRAMES;

export function fmt(frame: number): string {
  const s = frame / FPS;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;
}
