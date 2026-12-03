import { Puzzle } from "lucide-react";
import { SimpleTab } from "./SimpleTab";
import type { TabContext } from "./tabContext";
import { BUILTIN_UI } from "./tabs";

/** Picks the interface for a tab: built-in special UI, the generated form, or a notice. */
export function TabHost({ ctx }: { ctx: TabContext }) {
  const ui = ctx.tab.manifest.ui;
  if (ui.startsWith("builtin:")) {
    const Ui = BUILTIN_UI[ui.slice(8)];
    if (Ui) return <Ui ctx={ctx} />;
  }
  if (ui === "simple") return <SimpleTab ctx={ctx} />;
  return (
    <div className="empty">
      <div className="drop">
        <Puzzle size={36} />
        <h1>{ctx.tab.manifest.name}</h1>
        <p>
          Dieser Tab bringt eine eigene Oberfläche mit ({ui}). Solche Tabs kann diese Version noch nicht von außen laden – eingebaute Spezial-Tabs wie der Replacer
          funktionieren schon.
        </p>
      </div>
    </div>
  );
}
