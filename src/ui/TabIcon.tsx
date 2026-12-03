import { AudioLines, Box, Clapperboard, Image, Sparkles, Video, Wand2, type LucideIcon } from "lucide-react";

// tab.json names one of these; anything else gets the neutral box
const ICONS: Record<string, LucideIcon> = {
  clapperboard: Clapperboard,
  image: Image,
  video: Video,
  wand: Wand2,
  sparkles: Sparkles,
  audio: AudioLines,
};

export function TabIcon({ name, size = 16 }: { name?: string; size?: number }) {
  const Icon = (name && ICONS[name]) || Box;
  return <Icon size={size} />;
}
