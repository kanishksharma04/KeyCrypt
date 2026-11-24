#!/usr/bin/env node
// Compare two build manifests (scripts/build-manifest.mjs). CI builds the same
// commit twice and runs this: exit 0 only when every file in /_next/static and
// sw.js is byte-identical, 1 otherwise, listing what differs.
//
//   node scripts/compare-manifests.mjs <first.json> <second.json>

import { readFileSync } from "node:fs";
import { assertManifest, diffManifests } from "./lib/build-verify.mjs";

const [first, second] = process.argv.slice(2);
if (!first || !second) {
  console.error("Usage: node scripts/compare-manifests.mjs <first.json> <second.json>");
  process.exit(1);
}
const load = (path) => assertManifest(JSON.parse(readFileSync(path, "utf8")));
const a = load(first);
const b = load(second);
const diff = diffManifests(a, b);

if (diff.same) {
  console.log(`Identical: ${Object.keys(a.files).length} files, build ${a.buildId}.`);
  process.exit(0);
}
if (a.buildId !== b.buildId) console.log(`Build IDs differ: ${a.buildId} and ${b.buildId}`);
for (const path of diff.changed) console.log(`changed      ${path}`);
for (const path of diff.onlyInA) console.log(`only first   ${path}`);
for (const path of diff.onlyInB) console.log(`only second  ${path}`);
console.error(
  `The two builds differ (${diff.changed.length} changed, ${diff.onlyInA.length + diff.onlyInB.length} only in one). ` +
    'See docs/verifying-builds.md, "What makes two builds identical".'
);
process.exit(1);
