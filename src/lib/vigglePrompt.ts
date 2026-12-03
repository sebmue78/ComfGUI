// Viggle Remake reads MiniMax-H3's six-section prompt (Viggle-Remake/PROMPTING.md). Most people should
// not have to write one: this builds it from three plain fields – the same three AmberNova's workflow asks
// for (who is in the clip, how the new character looks, what happens). The result stays editable.
// Habits from Viggle's guide: describe the target video (not an instruction), say in retention_analysis
// what is kept, describe the new subject well enough to tell it apart.

export type ViggleFields = {
  original: string; // who is in the source clip
  look: string; // how the new character looks (as in the edited frame)
  action: string; // what happens in the clip (optional)
};

const ts = (frame: number) => {
  const s = frame / 24;
  const mm = Math.floor(s / 60).toString().padStart(2, "0");
  return `${mm}:${(s % 60).toFixed(3).padStart(6, "0")}`;
};

export function buildViggle(f: ViggleFields, frames: number, pin: number): string {
  const secs = (frames / 24).toFixed(1);
  const original = f.original.trim() || "the person";
  const look = f.look.trim() || "the new character shown in <Picture 1>";
  const action = f.action.trim() || "moves exactly as in the source";
  return `subject_definitions:
<Video 1> is the source video for the editing task: one continuous ${secs} s shot in which ${original} ${action}.
<Picture 1> is a frame of the target video from [Shot 1], frame ${pin} at ${ts(pin)}.
<Subject 1> is ${look}, exactly as shown in <Picture 1>. <Subject 1> takes the place of ${original} in <Video 1>.

summary:
[video editing + character replacement] The target video is an edited version of <Video 1> in which ${original} is replaced by <Subject 1>, looking exactly as in <Picture 1>, who ${action} with the same timing. The setting, the single continuous shot, the camera, the motion and the timing of <Video 1> are kept.

retention_analysis:
<Video 1> (source video editing): fully_preserved - the continuous shot without cuts, framing and camera movement, the background with every object in it, the light, and the timing of every movement, gesture and mouth movement are kept frame for frame.
<Picture 1> (appears in [Shot 1]): reference - a frame of the target video. Face, body, surface and clothing of <Subject 1> are taken from <Picture 1>.
<Subject 1> (appears in [Shot 1]): fully_preserved - <Subject 1> looks the same as in <Picture 1> in every frame, also during fast movement.

detailed_description:
The target video keeps the light, colours and look of <Video 1>.
[Shot 1] From 00:00.000 <Subject 1> stands where ${original} stood in <Video 1> and ${action}, in the same rhythm as <Video 1>. At ${ts(pin)} the frame matches <Picture 1>. The shot ends at ${ts(frames - 1)}. The camera follows <Video 1> throughout.
In every frame <Subject 1> is exactly the character from <Picture 1>, and nothing of ${original} remains. Only this figure changes; everything else stays as in <Video 1>.

overall_soundscape:
The source soundtrack continues throughout.

non_diegetic_music:
N/A`;
}
