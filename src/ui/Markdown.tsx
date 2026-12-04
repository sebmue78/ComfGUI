// A small Markdown renderer for tab guides: headings, paragraphs, lists (one level of nesting), tables,
// fenced code, **bold**, *italic*, `code` and [links](https://…). Builds React elements, never raw HTML,
// so a guide from an imported tab cannot inject markup or scripts.

import type { ReactNode } from "react";
import { ExtLink } from "./ExtLink";

const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <b key={i}>{inline(part.slice(2, -2))}</b>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <i key={i}>{inline(part.slice(1, -1))}</i>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      // only web links; relative links point into the repository and mean nothing inside the app
      return /^https:\/\//.test(link[2]) ? (
        <ExtLink key={i} href={link[2]}>
          {inline(link[1])}
        </ExtLink>
      ) : (
        <span key={i}>{inline(link[1])}</span>
      );
    }
    return part;
  });
}

type Item = { text: string; sub: string[] };

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  const key = () => out.length;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    // fenced code
    if (/^```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(<pre key={key()}>{body.join("\n")}</pre>);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const content = inline(h[2]);
      out.push(level === 1 ? <h1 key={key()}>{content}</h1> : level === 2 ? <h2 key={key()}>{content}</h2> : <h3 key={key()}>{content}</h3>);
      i++;
      continue;
    }
    // table: header row, separator row, body rows
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(
        <table key={key()}>
          <thead>
            <tr>
              {head.map((c, j) => (
                <th key={j}>{inline(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, n) => (
              <tr key={n}>
                {r.map((c, j) => (
                  <td key={j}>{inline(c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }
    // lists: "- " or "1. " at the start; indented "- " lines nest, other indented lines continue the item
    const li = /^(-|\d+\.)\s+(.*)$/.exec(line);
    if (li) {
      const ordered = li[1] !== "-";
      const items: Item[] = [];
      while (i < lines.length) {
        const l = lines[i];
        const top = /^(-|\d+\.)\s+(.*)$/.exec(l);
        const nested = /^\s{2,}(-|\d+\.)\s+(.*)$/.exec(l);
        const cont = /^\s{2,}(\S.*)$/.exec(l);
        if (top) items.push({ text: top[2], sub: [] });
        else if (nested && items.length) items[items.length - 1].sub.push(nested[2]);
        else if (cont && items.length) {
          const it = items[items.length - 1];
          if (it.sub.length) it.sub[it.sub.length - 1] += " " + cont[1];
          else it.text += " " + cont[1];
        } else break;
        i++;
      }
      const body = items.map((it, n) => (
        <li key={n}>
          {inline(it.text)}
          {it.sub.length > 0 && (
            <ul>
              {it.sub.map((s, m) => (
                <li key={m}>{inline(s)}</li>
              ))}
            </ul>
          )}
        </li>
      ));
      out.push(ordered ? <ol key={key()}>{body}</ol> : <ul key={key()}>{body}</ul>);
      continue;
    }
    // paragraph: consecutive plain lines
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*\||(-|\d+\.)\s)/.test(lines[i])) para.push(lines[i++].trim());
    out.push(<p key={key()}>{inline(para.join(" "))}</p>);
  }
  return <div className="md">{out}</div>;
}
