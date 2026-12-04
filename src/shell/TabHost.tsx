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
          This tab brings its own interface ({ui}). This version cannot load such tabs from outside yet – built-in special tabs like
          the Replacer already work.
        </p>
      </div>
    </div>
  );
}
