import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

// Shared by scripts/build-manifest.mjs and scripts/verify-deployment.mjs
// (docs/verifying-builds.md). Pure except for the file-system walk.

export const MANIFEST_FORMAT = "keycrypt-build-manifest";
/**
 * 2: the manifest also lists the service worker (/sw.js), and the verifier
 * checks every listed file, not only the scripts a few pages reference.
 * Version 1 manifests (no /sw.js) are still read.
 */
export const MANIFEST_VERSION = 2;
const READABLE_VERSIONS = new Set([1, 2]);

/**
 * Scripts served from public/ rather than /_next/static. The service worker
 * decides what the installed app loads offline, so it is code to verify too.
 */
export const PUBLIC_SCRIPTS = ["sw.js"];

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
 * The manifest of a build: every file under `<nextDir>/static` except source maps, keyed by the URL
 * path it is served at (/_next/static/...), plus the public scripts
 * (PUBLIC_SCRIPTS, served at /<name>), sorted, with their SHA-256. No
 * timestamps, so the same build always gives the same manifest.
 *
 * For a Vercel Build Output (`vercel build`), pass `vercelOutputDir`: the files
 * are then hashed as they will be deployed, from `<vercelOutputDir>/static`
 * (`_next/static/...` and the public scripts); the build ID still comes from
 * `<nextDir>/BUILD_ID`.
 */
/**
 * @param {{ nextDir: string, version: string, publicDir?: string, vercelOutputDir?: string }} options
 */
export function buildManifest({ nextDir, version, publicDir = "public", vercelOutputDir }) {
  const staticDir = vercelOutputDir
    ? join(vercelOutputDir, "static", "_next", "static")
    : join(nextDir, "static");
  if (vercelOutputDir) publicDir = join(vercelOutputDir, "static");
  const files = {};
  for (const path of walk(staticDir).sort()) {
    // Source maps aren't code the browser runs, and Vercel serves them only to
    // signed-in team members (HTTP 403 for everyone else), so they're left out.
    if (path.endsWith(".map")) continue;
    const url = `/_next/static/${relative(staticDir, path).split(sep).join("/")}`;
    files[url] = sha256(readFileSync(path));
  }
  for (const name of PUBLIC_SCRIPTS) {
    files[`/${name}`] = sha256(readFileSync(join(publicDir, name)));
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
 * Same-origin script URLs referenced by a page: <script src>, and
 * <link rel="preload" | "modulepreload"> for scripts. Returned as URL paths.
 * Cross-origin scripts are left out (the CSP only allows 'self' and nonces).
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
    if (url.origin !== origin) continue;
    found.add(url.pathname);
  }
  return [...found].sort();
}

/**
 * Compare a deployment with a manifest.
 *
 * - `fetched`: one entry per manifest file, `{ path, sha256 }` when it was
 *   downloaded or `{ path, error }` when it couldn't be.
 * - `pageScripts`: every script path the checked pages reference.
 *
 * Returns `matched` (same hash), `mismatched` (different hash), `missing`
 * (listed but not served) and `extra` (a page loads a script the manifest
 * doesn't list). `ok` only when there are no mismatched, missing or extra files.
 */
export function verifyAgainstManifest({ fetched, pageScripts, manifest }) {
  const matched = [];
  const mismatched = [];
  const missing = [];
  for (const entry of fetched) {
    const expected = manifest.files[entry.path];
    if (expected === undefined) continue; // only manifest files are fetched
    if (typeof entry.sha256 !== "string") missing.push({ path: entry.path, error: entry.error });
    else if (entry.sha256 === expected) matched.push(entry.path);
    else mismatched.push({ path: entry.path, expected, actual: entry.sha256 });
  }
  const seen = new Set(fetched.map((f) => f.path));
  for (const path of Object.keys(manifest.files)) {
    if (!seen.has(path)) missing.push({ path, error: "not checked" });
  }
  const extra = [...new Set(pageScripts)].filter((p) => manifest.files[p] === undefined).sort();
  return {
    matched,
    mismatched,
    missing,
    extra,
    ok: mismatched.length === 0 && missing.length === 0 && extra.length === 0,
  };
}

/** Throws unless `value` looks like a manifest written by buildManifest(). */
export function assertManifest(value) {
  if (
    !value ||
    value.format !== MANIFEST_FORMAT ||
    !READABLE_VERSIONS.has(value.version) ||
    typeof value.buildId !== "string" ||
    !value.files ||
    typeof value.files !== "object" ||
    Object.keys(value.files).length === 0 ||
    !Object.entries(value.files).every(
      ([path, hash]) =>
        path.startsWith("/") && typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash)
    )
  ) {
    throw new Error("Not a KeyCrypt build manifest (build-manifest.sha256.json).");
  }
  return value;
}

/** The OIDC issuer of GitHub Actions' keyless (Sigstore) signing certificates. */
export const GITHUB_ACTIONS_ISSUER = "https://token.actions.githubusercontent.com";
/** The repository whose release workflow signs official manifests. */
export const DEFAULT_SIGNER_REPO = "kanishksharma04/KeyCrypt";

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Arguments for `cosign verify-blob` that accept a manifest only when it was
 * signed (keyless, Sigstore) by `<repo>`'s release workflow running for a
 * version tag. `repo` is "owner/name".
 */
export function cosignVerifyBlobArgs({ manifestPath, bundlePath, repo = DEFAULT_SIGNER_REPO }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`Not a GitHub repository: ${repo}`);
  const identity =
    `^https://github\\.com/${escapeRegExp(repo)}/\\.github/workflows/release\\.yml` +
    `@refs/tags/v[0-9]+\\.[0-9]+\\.[0-9]+$`;
  return [
    "verify-blob",
    manifestPath,
    "--bundle",
    bundlePath,
    "--certificate-identity-regexp",
    identity,
    "--certificate-oidc-issuer",
    GITHUB_ACTIONS_ISSUER,
  ];
}

/**
 * Differences between two manifests' file lists: `changed` (same path,
 * different hash), `onlyInA` and `onlyInB`. `same` only when there are none and
 * the build IDs agree.
 */
export function diffManifests(a, b) {
  const changed = [];
  const onlyInA = [];
  for (const [path, hash] of Object.entries(a.files)) {
    if (!(path in b.files)) onlyInA.push(path);
    else if (b.files[path] !== hash) changed.push(path);
  }
  const onlyInB = Object.keys(b.files).filter((path) => !(path in a.files));
  return {
    changed: changed.sort(),
    onlyInA: onlyInA.sort(),
    onlyInB: onlyInB.sort(),
    same: a.buildId === b.buildId && !changed.length && !onlyInA.length && !onlyInB.length,
  };
}
