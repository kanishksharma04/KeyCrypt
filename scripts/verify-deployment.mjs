#!/usr/bin/env node
// Check that a deployment serves the published build. See docs/verifying-builds.md.
//
//   node scripts/verify-deployment.mjs <url> [--manifest build-manifest.sha256.json]
//                                      [--pages /,/auth/signin,/offline]
//                                      [--verify-signature [--bundle <file>]
//                                       [--signer-repo owner/name]]
//
// 0. With --verify-signature, the manifest's Sigstore signature is checked first
//    with cosign (which must be installed): it must have been signed by the
//    release workflow of the signer repository (default kanishksharma04/KeyCrypt)
//    for a version tag. The bundle defaults to <manifest>.sigstore.json, as
//    attached to each release since 0.4.0.
// 1. The build ID the deployment reports must be the manifest's.
// 2. EVERY file the manifest lists (all of /_next/static, plus /sw.js) is
//    downloaded by its path and hashed. That covers code no signed-out page
//    references in its HTML: the vault and unlock pages' chunks, the Argon2id
//    worker and anything loaded on demand.
// 3. Each page in --pages is fetched, and every same-origin script it loads must
//    be listed in the manifest.
//
// Exit code 0 only when nothing is mismatched, missing or extra; 1 otherwise.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  assertManifest,
  cosignVerifyBlobArgs,
  DEFAULT_SIGNER_REPO,
  scriptPaths,
  sha256,
  verifyAgainstManifest,
} from "./lib/build-verify.mjs";

// Pages a signed-out visitor can load. Signed-in pages (/vault/...) redirect to
// sign-in, so their code is checked through step 2 instead.
const DEFAULT_PAGES = ["/", "/auth/signin", "/auth/signup", "/offline", "/privacy", "/terms"];
const CONCURRENCY = 8;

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
const manifestPath = arg("--manifest", "build-manifest.sha256.json");
const manifest = assertManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
const pages = arg("--pages", DEFAULT_PAGES.join(","))
  .split(",")
  .map((p) => p.trim())
  .filter(Boolean);

async function get(url) {
  const res = await fetch(url, {
    redirect: "follow",
    cache: "no-store",
    headers: { "user-agent": "keycrypt-verify" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

let failed = false;

// 0. The manifest's signature (optional).
if (process.argv.includes("--verify-signature")) {
  const bundlePath = arg("--bundle", `${manifestPath}.sigstore.json`);
  const repo = arg("--signer-repo", DEFAULT_SIGNER_REPO);
  const result = spawnSync("cosign", cosignVerifyBlobArgs({ manifestPath, bundlePath, repo }), {
    encoding: "utf8",
  });
  if (result.error?.code === "ENOENT") {
    console.log(
      "✗ signature: cosign isn't installed (https://docs.sigstore.dev/cosign/system_config/installation/)"
    );
    failed = true;
  } else if (result.status === 0) {
    console.log(`✓ signature: signed by ${repo}'s release workflow (Sigstore)`);
  } else {
    console.log(`✗ signature: cosign couldn't verify ${manifestPath} with ${bundlePath}`);
    process.stdout.write((result.stderr || result.stdout || "").replace(/^/gm, "    "));
    failed = true;
  }
}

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

// 2. Every file the manifest lists, fetched directly by path.
const paths = Object.keys(manifest.files);
const fetched = [];
for (let i = 0; i < paths.length; i += CONCURRENCY) {
  const batch = paths.slice(i, i + CONCURRENCY);
  fetched.push(
    ...(await Promise.all(
      batch.map(async (path) => {
        try {
          const body = Buffer.from(await (await get(`${origin}${path}`)).arrayBuffer());
          return { path, sha256: sha256(body) };
        } catch (err) {
          return { path, error: err.message };
        }
      })
    ))
  );
}
console.log(`  fetched ${fetched.length} files listed in the manifest`);

// 3. The scripts each page loads must all be in the manifest.
const pageScripts = [];
for (const page of pages) {
  const url = new URL(page, origin).toString();
  try {
    const res = await get(url);
    const finalUrl = res.url || url;
    const found = scriptPaths(await res.text(), finalUrl);
    const redirected = new URL(finalUrl).pathname !== new URL(url).pathname;
    console.log(
      `  ${page}: ${found.length} scripts` +
        (redirected ? ` (redirected to ${new URL(finalUrl).pathname})` : "")
    );
    pageScripts.push(...found);
  } catch (err) {
    console.log(`✗ ${page}: ${err.message}`);
    failed = true;
  }
}

const result = verifyAgainstManifest({ fetched, pageScripts, manifest });

if (result.mismatched.length) {
  console.log(
    `\nMismatched (${result.mismatched.length}): served, but different from the manifest`
  );
  for (const m of result.mismatched) {
    console.log(`  ✗ ${m.path}: hash ${m.actual}, expected ${m.expected}`);
  }
}
if (result.missing.length) {
  console.log(`\nMissing (${result.missing.length}): in the manifest, but not served`);
  for (const m of result.missing) console.log(`  ✗ ${m.path}: ${m.error}`);
}
if (result.extra.length) {
  console.log(`\nExtra (${result.extra.length}): loaded by a page, but not in the manifest`);
  for (const p of result.extra) console.log(`  ✗ ${p}`);
}
if (!result.ok) failed = true;

const total = paths.length;
console.log(
  failed
    ? `\nMISMATCH: ${result.matched.length} of ${total} files match; ` +
        `${result.mismatched.length} mismatched, ${result.missing.length} missing, ${result.extra.length} extra.`
    : `\nMATCH: all ${total} files match build ${manifest.buildId}, and the pages load nothing else.`
);
process.exit(failed ? 1 : 0);
