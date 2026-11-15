#!/usr/bin/env node
// Check that a deployment serves the published build: fetch its pages, hash the
// /_next/static scripts they load, and compare with a build manifest.
// See docs/verifying-builds.md.
//
//   node scripts/verify-deployment.mjs <url> [--manifest build-manifest.sha256.json]
//                                      [--pages /,/auth/signin,/vault/unlock]
//
// Exit code 0 when every script matches, 1 otherwise (or on errors).

import { readFileSync } from "node:fs";
import { assertManifest, compareWithManifest, scriptPaths, sha256 } from "./lib/build-verify.mjs";

const DEFAULT_PAGES = ["/", "/auth/signin", "/auth/signup", "/vault/unlock", "/offline"];

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const base = process.argv[2];
if (!base || base.startsWith("--")) {
  console.error("Usage: node scripts/verify-deployment.mjs <url> [--manifest file] [--pages /,/a]");
  process.exit(1);
}
const origin = new URL(base).origin;
const manifest = assertManifest(
  JSON.parse(readFileSync(arg("--manifest", "build-manifest.sha256.json"), "utf8"))
);
const pages = arg("--pages", DEFAULT_PAGES.join(","))
  .split(",")
  .map((p) => p.trim())
  .filter(Boolean);

async function get(url) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: { "user-agent": "keycrypt-verify" },
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

let failed = false;

// 1. The build the deployment says it serves.
try {
  const info = await (await get(`${origin}/.well-known/keycrypt-build.json`)).json();
  const same = info.buildId === manifest.buildId;
  console.log(
    `${same ? "✓" : "✗"} build ID: deployment ${info.buildId}, manifest ${manifest.buildId}` +
      (info.version ? ` (KeyCrypt ${info.version})` : "")
  );
  if (!same) failed = true;
} catch (err) {
  console.log(`✗ couldn't read /.well-known/keycrypt-build.json: ${err.message}`);
  failed = true;
}

// 2. Every script the pages load.
const paths = new Set();
for (const page of pages) {
  const url = new URL(page, origin).toString();
  try {
    const html = await (await get(url)).text();
    const found = scriptPaths(html, url);
    console.log(`  ${page}: ${found.length} scripts`);
    for (const p of found) paths.add(p);
  } catch (err) {
    console.log(`✗ ${err.message}`);
    failed = true;
  }
}

const fetched = [];
for (const path of [...paths].sort()) {
  try {
    const body = Buffer.from(await (await get(`${origin}${path}`)).arrayBuffer());
    fetched.push({ path, sha256: sha256(body) });
  } catch (err) {
    console.log(`✗ ${err.message}`);
    failed = true;
  }
}

const result = compareWithManifest(fetched, manifest);
for (const m of result.mismatched)
  console.log(`✗ ${m.path}: hash ${m.actual}, expected ${m.expected}`);
for (const p of result.unknown) console.log(`✗ ${p}: not in the manifest`);

if (fetched.length === 0) {
  console.log("✗ no scripts found to check");
  failed = true;
}
if (!result.ok) failed = true;

console.log(
  failed
    ? `\nMISMATCH: ${result.matched.length} of ${fetched.length} scripts match the manifest.`
    : `\nMATCH: all ${fetched.length} scripts match build ${manifest.buildId}.`
);
process.exit(failed ? 1 : 0);
