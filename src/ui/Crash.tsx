// Last line of defence: a render error or an uncaught script error shows a readable message with a way
// out instead of an empty window.

import { Component, useEffect, useState, type ReactNode } from "react";

function CrashView({ error, onReset }: { error: string; onReset?: () => void }) {
  return (
    <div className="firstrun">
      <div className="fr-card crash">
        <h1>Da ist etwas schiefgegangen</h1>
        <p className="lead">Die Oberfläche ist auf einen Fehler gestoßen. Bitte den Text unten kopieren und melden.</p>
        <pre className="log">{error}</pre>
        <div className="fr-foot">
          <button className="btn ghost" onClick={() => navigator.clipboard?.writeText(error)}>
            Text kopieren
          </button>
          <span className="spacer" />
          {onReset && (
            <button className="btn ghost" onClick={onReset}>
              Weiter versuchen
            </button>
          )}
          <button className="btn primary" onClick={() => location.reload()}>
            Neu laden
          </button>
        </div>
      </div>
    </div>
  );
}

const describe = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}\n${e.stack ?? ""}` : String(e));

export class CrashBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: describe(e) };
  }
  componentDidCatch(e: unknown, info: { componentStack?: string | null }) {
    console.error(e, info.componentStack);
    this.setState({ error: `${describe(e)}\n${info.componentStack ?? ""}`.trim() });
  }
  render() {
    return this.state.error ? <CrashView error={this.state.error} onReset={() => this.setState({ error: null })} /> : this.props.children;
  }
}

/** Uncaught errors outside React's render (event handlers, promises) as a small banner. */
export function ErrorBanner() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    const onError = (e: ErrorEvent) => setMsg(describe(e.error ?? e.message));
    const onRejection = (e: PromiseRejectionEvent) => setMsg(describe(e.reason));
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  if (!msg) return null;
  return (
    <div className="crash-banner" role="alert" title={msg}>
      <span>Fehler: {msg.split("\n")[0]}</span>
      <button onClick={() => navigator.clipboard?.writeText(msg)}>Kopieren</button>
      <button onClick={() => setMsg(null)}>×</button>
    </div>
  );
}
