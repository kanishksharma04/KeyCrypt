#!/usr/bin/env node
// Writes docs/test-vectors.json from the reference implementation in
// scripts/lib/test-vectors.mjs (fixed inputs, so the output never changes).
//
//   node scripts/generate-test-vectors.mjs          # write the file
//   node scripts/generate-test-vectors.mjs --check  # fail if the file is out of date

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { computeTestVectors } from "./lib/test-vectors.mjs";

const target = fileURLToPath(new URL("../docs/test-vectors.json", import.meta.url));
const json = `${JSON.stringify(await computeTestVectors(), null, 2)}\n`;

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(target, "utf8");
  } catch {
    // missing file: reported below
  }
  if (current !== json) {
    console.error(
      "docs/test-vectors.json is out of date. Run: node scripts/generate-test-vectors.mjs"
    );
    process.exit(1);
  }
  console.log("docs/test-vectors.json is up to date.");
} else {
  writeFileSync(target, json);
  console.log("Wrote docs/test-vectors.json");
}
