import type { ReactNode } from "react";
import { host } from "../shell/host";

/** A link to the web. In the desktop app it opens the system browser instead of the app window. */
export function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        if (!host.desktop) return;
        e.preventDefault();
        host.openUrl(href);
      }}
    >
      {children}
    </a>
  );
}
