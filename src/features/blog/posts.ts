// The blog: the Markdown files in docs/blog, compiled into the build.
//
// import.meta.glob with `?raw` (a Turbopack rule in next.config.ts; Vitest
// supports it natively) turns each file into a string at build time, so the
// server never reads docs/ at runtime and the set of posts is fixed per build.
// Only posts with `status: published` are listed or served.

// Each value is the module, whose default export is the file's text. (Turbopack
// returns undefined for `import: "default"` with `eager`, so it isn't used.)
const MODULES = import.meta.glob<{ default?: unknown }>("/docs/blog/*.md", {
  query: "?raw",
  eager: true,
});

const FILES: Record<string, string> = Object.fromEntries(
  Object.entries(MODULES).map(([path, module]) => {
    if (typeof module.default !== "string") throw new Error(`${path} wasn't loaded as text`);
    return [path, module.default];
  })
);

export type BlogPost = {
  slug: string;
  title: string;
  /** ISO date, e.g. "2026-12-09". */
  date: string;
  summary: string;
  /** The Markdown body, without the front matter and the leading "# Title". */
  body: string;
};

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Front matter (`key: value` lines between `---`) and the rest of the file. */
export function parseFrontMatter(source: string): {
  meta: Record<string, string>;
  body: string;
} {
  const text = source.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of (match[1] ?? "").split("\n")) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: text.slice(match[0].length) };
}

/** A published post from one file, or null for drafts. Throws on a malformed published post. */
export function postFromFile(path: string, source: string): BlogPost | null {
  const slug = path.replace(/^.*\//, "").replace(/\.md$/, "");
  const { meta, body } = parseFrontMatter(source);
  if (meta.status !== "published") return null;
  const { title, date, summary } = meta;
  if (!SLUG.test(slug) || !title || !date || !DATE.test(date) || !summary) {
    throw new Error(`docs/blog/${slug}.md needs a slug-safe file name, title, date and summary`);
  }
  // The page shows the title itself; drop a repeated "# Title" heading.
  const withoutTitle = body.replace(/^\s*# [^\n]*\n/, "");
  return { slug, title, date, summary, body: withoutTitle.trim() };
}

const POSTS: BlogPost[] = Object.entries(FILES)
  .map(([path, source]) => postFromFile(path, source))
  .filter((post): post is BlogPost => post !== null)
  .sort((a, b) => (a.date === b.date ? a.slug.localeCompare(b.slug) : b.date < a.date ? -1 : 1));

/** Published posts, newest first. */
export function listPosts(): BlogPost[] {
  return POSTS;
}

export function getPost(slug: string): BlogPost | undefined {
  return POSTS.find((post) => post.slug === slug);
}

/** "9 December 2026", in UTC so it never shifts with the server's time zone. */
export function formatPostDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
