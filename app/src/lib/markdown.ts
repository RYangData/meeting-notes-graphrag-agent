// Dependency-free markdown → HTML, shared by the meeting-notes viewer and the
// chat assistant bubbles. Covers the constructs that actually show up in this
// app: ATX headings, nested ordered/unordered lists, bold/italic/code, inline
// links, and paragraphs. Notes that arrive as raw HTML are sanitised and passed
// through instead (see renderNoteHtml).

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Inline spans on already-escaped text: links, **bold**, *italic*/_italic_, `code`.
export function inline(s: string): string {
  return s
    .replace(/`([^`]+)`/g, '<code class="rounded bg-neutral-100 px-1 py-0.5 text-[0.85em] dark:bg-neutral-800">$1</code>')
    // [text](url) — http(s)/mailto only, opens in a new tab
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/\b_([^_]+)_\b/g, "<em>$1</em>");
}

/** Indentation-aware markdown → HTML for list/heading-heavy text. */
export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  const listStack: { indent: number; ordered: boolean }[] = [];
  let para: string[] = [];

  const closeLists = (toIndent: number) => {
    while (listStack.length && listStack[listStack.length - 1].indent >= toIndent) {
      out.push(listStack.pop()!.ordered ? "</ol>" : "</ul>");
    }
  };
  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${inline(esc(para.join(" ")))}</p>`);
      para = [];
    }
  };

  const cells = (row: string) =>
    row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

  for (let li2 = 0; li2 < lines.length; li2++) {
    const raw = lines[li2];
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      flushPara();
      continue;
    }

    // GFM pipe table: a header row, a |---|---| separator, then body rows.
    const next = (lines[li2 + 1] ?? "").trim();
    if (line.trim().includes("|") && /^\|?\s*:?-{2,}.*\|/.test(next) && /^-{2,}$|^:?-+:?$/.test(next.replace(/^\||\|$/g, "").split("|")[0].trim())) {
      flushPara();
      closeLists(0);
      const header = cells(line);
      const rows: string[][] = [];
      let j = li2 + 2;
      while (j < lines.length && lines[j].trim().includes("|")) {
        rows.push(cells(lines[j]));
        j++;
      }
      out.push('<table class="md-table"><thead><tr>' +
        header.map((h) => `<th>${inline(esc(h))}</th>`).join("") +
        "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + header.map((_, k) => `<td>${inline(esc(r[k] ?? ""))}</td>`).join("") + "</tr>").join("") +
        "</tbody></table>");
      li2 = j - 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushPara();
      closeLists(0);
      const level = Math.min(heading[1].length + 1, 6); // h1→h2 so it sits under the title
      out.push(`<h${level}>${inline(esc(heading[2]))}</h${level}>`);
      continue;
    }
    const li = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (li) {
      flushPara();
      const indent = li[1].length;
      const ordered = /\d+\./.test(li[2]);
      const top = listStack[listStack.length - 1];
      if (!top || indent > top.indent) {
        listStack.push({ indent, ordered });
        out.push(ordered ? "<ol>" : "<ul>");
      } else {
        closeLists(indent + 1);
        if (!listStack.length) {
          listStack.push({ indent, ordered });
          out.push(ordered ? "<ol>" : "<ul>");
        }
      }
      out.push(`<li>${inline(esc(li[3]))}</li>`);
      continue;
    }
    // plain paragraph text
    closeLists(0);
    para.push(line.trim());
  }
  flushPara();
  closeLists(0);
  return out.join("\n");
}

// Strip script/style/iframe and any on*=/javascript: handlers from HTML notes.
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<\s*(script|style|iframe|object|embed)[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, "");
}

const looksLikeHtml = (s: string) => /<(h[1-6]|ul|ol|li|p|strong|em|table|div|br)\b/i.test(s);

/** Render a meeting note (HTML-or-markdown) to sanitised HTML. */
export function renderNoteHtml(text: string): string {
  return looksLikeHtml(text) ? sanitizeHtml(text) : markdownToHtml(text);
}
