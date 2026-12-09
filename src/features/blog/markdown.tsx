import type { ReactNode } from "react";

// A small Markdown renderer for the blog's own posts (docs/blog), so the site
// needs no Markdown dependency. It builds React elements, never an HTML string,
// so nothing in a post can inject markup or scripts and the CSP is unchanged.
//
// Supported: ## and ### headings, paragraphs, - and 1. lists (one level, with
// indented continuation lines), > quotes, ``` code blocks, and inline `code`,
// **bold**, _italic_ and [links](href). Anything else is shown as text.

const REPO_BLOB = "https://github.com/kanishksharma04/KeyCrypt/blob/main/";

/**
 * Where a link in a post points. Links are written for GitHub (relative to
 * docs/blog/): another post becomes /blog/<slug>, any other repository file its
 * GitHub page. Only http(s), mailto, in-page anchors and relative paths are kept.
 */
export function resolvePostLink(href: string): string | null {
  if (href.startsWith("#")) return href;
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return null;
  const url = new URL(href, "https://repo.invalid/docs/blog/");
  const path = url.pathname.slice(1);
  const post = /^docs\/blog\/([a-z0-9-]+)\.md$/.exec(path);
  if (post) return `/blog/${post[1]}${url.hash}`;
  return `${REPO_BLOB}${path}${url.hash}`;
}

/** The id a heading gets, for links like #what-it-proves. */
export function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_[\]()]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|(?<![\w*])_(.+?)_(?!\w)|\[([^\]]+)\]\(([^)\s]+)\)/;

/** Inline Markdown as React nodes. */
export function renderInline(text: string, keyPrefix = "i"): ReactNode[] {
  const nodes: ReactNode[] = [];
  let rest = text;
  let n = 0;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) {
      nodes.push(rest);
      break;
    }
    if (m.index > 0) nodes.push(rest.slice(0, m.index));
    const key = `${keyPrefix}-${n++}`;
    const [whole, code, bold, italic, linkText, href] = m;
    if (code !== undefined) {
      nodes.push(<code key={key}>{code}</code>);
    } else if (bold !== undefined) {
      nodes.push(<strong key={key}>{renderInline(bold, key)}</strong>);
    } else if (italic !== undefined) {
      nodes.push(<em key={key}>{renderInline(italic, key)}</em>);
    } else if (linkText !== undefined && href !== undefined) {
      const target = resolvePostLink(href);
      nodes.push(
        target ? (
          <a key={key} href={target}>
            {renderInline(linkText, key)}
          </a>
        ) : (
          <span key={key}>{renderInline(linkText, key)}</span>
        )
      );
    }
    rest = rest.slice(m.index + whole.length);
  }
  return nodes;
}

type Block =
  | { kind: "heading"; level: 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "list"; ordered: boolean; items: string[] };

const LIST_ITEM = /^(\s{0,3})(-|\d+\.)\s+(.*)$/;

/** Split a post into blocks. */
export function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^```(\S*)\s*$/.exec(line);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? "")) code.push(lines[i++] ?? "");
      i++; // closing fence
      blocks.push({ kind: "code", lang: fence[1] ?? "", text: code.join("\n") });
      continue;
    }
    const heading = /^(#{2,3})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({
        kind: "heading",
        level: (heading[1] ?? "").length === 2 ? 2 : 3,
        text: heading[2] ?? "",
      });
      i++;
      continue;
    }
    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && (lines[i] ?? "").startsWith(">")) {
        quote.push((lines[i++] ?? "").replace(/^>\s?/, ""));
      }
      blocks.push({ kind: "quote", text: quote.join(" ").trim() });
      continue;
    }
    const first = LIST_ITEM.exec(line);
    if (first) {
      const ordered = first[2] !== "-";
      const items: string[] = [];
      while (i < lines.length) {
        const current = lines[i] ?? "";
        const item = LIST_ITEM.exec(current);
        if (item && (item[2] !== "-") === ordered) {
          items.push(item[3] ?? "");
          i++;
        } else if (current.trim() && /^\s{2,}/.test(current) && items.length > 0) {
          items[items.length - 1] += ` ${current.trim()}`;
          i++;
        } else {
          break;
        }
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length) {
      const current = lines[i] ?? "";
      if (
        !current.trim() ||
        /^```/.test(current) ||
        /^#{1,3}\s/.test(current) ||
        current.startsWith(">") ||
        LIST_ITEM.test(current)
      ) {
        break;
      }
      paragraph.push(current.trim());
      i++;
    }
    blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
  }
  return blocks;
}

/** A post's Markdown body as React elements. */
export function Markdown({ source }: { source: string }) {
  return (
    <>
      {parseBlocks(source).map((block, index) => {
        const key = `b-${index}`;
        switch (block.kind) {
          case "heading": {
            const Tag = block.level === 2 ? "h2" : "h3";
            return (
              <Tag key={key} id={headingId(block.text)}>
                {renderInline(block.text, key)}
              </Tag>
            );
          }
          case "paragraph":
            return <p key={key}>{renderInline(block.text, key)}</p>;
          case "quote":
            return (
              <blockquote key={key}>
                <p>{renderInline(block.text, key)}</p>
              </blockquote>
            );
          case "code":
            return (
              <pre key={key} data-lang={block.lang || undefined}>
                <code>{block.text}</code>
              </pre>
            );
          case "list": {
            const Tag = block.ordered ? "ol" : "ul";
            return (
              <Tag key={key}>
                {block.items.map((item, j) => (
                  <li key={`${key}-${j}`}>{renderInline(item, `${key}-${j}`)}</li>
                ))}
              </Tag>
            );
          }
        }
      })}
    </>
  );
}
