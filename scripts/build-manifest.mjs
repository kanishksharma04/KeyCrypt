#!/usr/bin/env node
// Hash every file the build serves from /_next/static, plus the service worker
// (/sw.js), into build-manifest.sha256.json. Run after `pnpm build`.
// See docs/verifying-builds.md.
//
//   node scripts/build-manifest.mjs [--next-dir .next] [--public-dir public]
//                                   [--out build-manifest.sha256.json]
//   node scripts/build-manifest.mjs --vercel-output .vercel/output
//       hashes the Vercel Build Output that `vercel deploy --prebuilt` uploads
//       (the release workflow does this).

import { readFileSync, writeFileSync } from "node:fs";
import { buildManifest } from "./lib/build-verify.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const nextDir = arg("--next-dir", ".next");
const publicDir = arg("--public-dir", "public");
const out = arg("--out", "build-manifest.sha256.json");
const vercelOutputDir = arg("--vercel-output", undefined);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

let manifest;
try {
  manifest = buildManifest({ nextDir, version, publicDir, vercelOutputDir });
} catch (err) {
  console.error(
    `Couldn't read the build in ${vercelOutputDir ?? nextDir} (run pnpm build or vercel build first): ${err.message}`
  );
  process.exit(1);
}
writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `Wrote ${out}: ${Object.keys(manifest.files).length} files, build ${manifest.buildId}, KeyCrypt ${version}`
);
