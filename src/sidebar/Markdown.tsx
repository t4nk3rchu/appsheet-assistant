// src/sidebar/Markdown.tsx — tiny Markdown → React renderer for AI chat replies.
// Builds React nodes (never innerHTML), so model output can't inject markup.
// ponytail: covers what chat replies use — headings, lists (indent = nesting),
// fenced code, tables, quotes, rules, and inline code/bold/italic/links. Swap for
// a real parser (marked + DOMPurify) if replies need more.
import type { ReactNode } from "react";

// Inline: `code` | **bold** | *italic* (not inside expressions like [a]*[b]) | [text](http…).
// `_` is never emphasis: AppSheet column names are full of underscores.
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|((?<![\w\]*])\*(?![\s*])[^*\n]+?(?<!\s)\*(?![\w\[*]))|(\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\))/g;

export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index!;
    if (at > last) out.push(text.slice(last, at));
    const s = m[0];
    if (m[1]) out.push(<code key={at}>{s.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={at}>{inline(s.slice(2, -2))}</strong>);
    else if (m[3]) out.push(<em key={at}>{s.slice(1, -1)}</em>);
    else out.push(<a key={at} href={m[6]} target="_blank" rel="noreferrer">{m[5]}</a>);
    last = at + s.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const FENCE = /^\s*(```|~~~)/;
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const startsBlock = (l: string) =>
  FENCE.test(l) || LIST.test(l) || TABLE_ROW.test(l) || /^(#{1,6}\s|>|\s*(-{3,}|\*{3,})\s*$)/.test(l);

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const k = i;
    if (!line.trim()) { i++; continue; }

    if (FENCE.test(line)) { // unclosed while streaming → runs to the end
      const fence = line.trim().slice(0, 3);
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) body.push(lines[i]);
      i++;
      blocks.push(<pre key={k}><code>{body.join("\n")}</code></pre>);
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { blocks.push(<p key={k} className="md-h">{inline(h[2])}</p>); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { blocks.push(<hr key={k} />); i++; continue; }

    if (TABLE_ROW.test(line) && TABLE_SEP.test(lines[i + 1] ?? "")) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && TABLE_ROW.test(lines[i]); i++) rows.push(cells(lines[i]));
      blocks.push(
        <div key={k} className="md-table"><table>
          <thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
          <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody>
        </table></div>,
      );
      continue;
    }

    if (LIST.test(line)) {
      const ordered = /\d/.test(line.match(LIST)![2]);
      const items: ReactNode[] = [];
      for (; i < lines.length && LIST.test(lines[i]); i++) {
        const [, indent, , body] = lines[i].match(LIST)!;
        items.push(<li key={i} style={indent.length ? { marginLeft: `${indent.length / 2}em` } : undefined}>{inline(body)}</li>);
      }
      blocks.push(ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>);
      continue;
    }

    if (line.startsWith(">")) {
      const body: string[] = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) body.push(lines[i].replace(/^>\s?/, ""));
      blocks.push(<blockquote key={k}>{inline(body.join(" "))}</blockquote>);
      continue;
    }

    const para: string[] = [];
    for (; i < lines.length && lines[i].trim() && (para.length === 0 || !startsBlock(lines[i])); i++) para.push(lines[i]);
    blocks.push(<p key={k}>{para.flatMap((l, j) => (j ? [<br key={j} />, ...inline(l)] : inline(l)))}</p>);
  }
  return <div className="md">{blocks}</div>;
}
