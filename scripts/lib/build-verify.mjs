import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

// Shared by scripts/build-manifest.mjs and scripts/verify-deployment.mjs
// (docs/verifying-builds.md). Pure except for the file-system walk.

export const MANIFEST_FORMAT = "keycrypt-build-manifest";
export const MANIFEST_VERSION = 1;

/** Lower-case hex SHA-256 of a buffer or string. */
export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/**
 * The manifest of a build: every file under `<nextDir>/static`, keyed by the URL
 * path it is served at (/_next/static/...), sorted, with its SHA-256. No
 * timestamps, so the same build always gives the same manifest.
 */
export function buildManifest({ nextDir, version }) {
  const staticDir = join(nextDir, "static");
  const files = {};
  for (const path of walk(staticDir).sort()) {
    const url = `/_next/static/${relative(staticDir, path).split(sep).join("/")}`;
    files[url] = sha256(readFileSync(path));
  }
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
  return {
    format: MANIFEST_FORMAT,
    version: MANIFEST_VERSION,
    keycryptVersion: version,
    buildId: readFileSync(join(nextDir, "BUILD_ID"), "utf8").trim(),
    files: sorted,
  };
}

/**
 * Same-origin /_next/static script URLs referenced by a page: <script src>,
 * and <link rel="preload" | "modulepreload"> for scripts. Returned as URL paths.
 */
export function scriptPaths(html, pageUrl) {
  const origin = new URL(pageUrl).origin;
  const found = new Set();
  const attr = (tag, name) =>
    new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  for (const [tag] of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const isLink = /^<link/i.test(tag);
    if (isLink) {
      const rel = attr(tag, "rel");
      const as = attr(tag, "as");
      const relValue = (rel?.[2] ?? rel?.[3] ?? rel?.[4] ?? "").toLowerCase();
      const asValue = (as?.[2] ?? as?.[3] ?? as?.[4] ?? "").toLowerCase();
      if (!(relValue === "modulepreload" || (relValue === "preload" && asValue === "script"))) {
        continue;
      }
    }
    const src = attr(tag, isLink ? "href" : "src");
    const value = src?.[2] ?? src?.[3] ?? src?.[4];
    if (!value) continue;
    const url = new URL(value.replace(/&amp;/g, "&"), pageUrl);
    if (url.origin !== origin || !url.pathname.startsWith("/_next/static/")) continue;
    found.add(url.pathname);
  }
  return [...found].sort();
}

/**
 * Compare fetched scripts ({ path, sha256 }) with a manifest. A script is
 * `matched` if its hash is the manifest's, `mismatched` if the manifest has a
 * different hash for that path, and `unknown` if the manifest doesn't list it.
 */
export function compareWithManifest(fetched, manifest) {
  const result = { matched: [], mismatched: [], unknown: [] };
  for (const { path, sha256: hash } of fetched) {
    const expected = manifest.files[path];
    if (expected === undefined) result.unknown.push(path);
    else if (expected === hash) result.matched.push(path);
    else result.mismatched.push({ path, expected, actual: hash });
  }
  return { ...result, ok: result.mismatched.length === 0 && result.unknown.length === 0 };
}

/** Throws unless `value` looks like a manifest written by buildManifest(). */
export function assertManifest(value) {
  if (
    !value ||
    value.format !== MANIFEST_FORMAT ||
    value.version !== MANIFEST_VERSION ||
    typeof value.buildId !== "string" ||
    !value.files ||
    typeof value.files !== "object"
  ) {
    throw new Error("Not a KeyCrypt build manifest (build-manifest.sha256.json).");
  }
  return value;
}
