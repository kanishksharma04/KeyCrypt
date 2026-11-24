#!/usr/bin/env node
// Fails when the crypto core (src/lib/crypto, code lines, tests and data files
// excluded) grows past its budget. See scripts/lib/crypto-budget.mjs and
// CONTRIBUTING.md ("Crypto size budget").
//
//   pnpm check:budget            summary
//   pnpm check:budget --files    plus lines per file

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CRYPTO_BUDGET, DATA_FILES, measureCryptoCore } from "./lib/crypto-budget.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { files, total } = measureCryptoCore(resolve(root, "src/lib/crypto"));

if (process.argv.includes("--files")) {
  for (const { file, lines } of files) console.log(`${String(lines).padStart(6)}  ${file}`);
  for (const file of Object.keys(DATA_FILES)) console.log(`     -  ${file} (data, not counted)`);
}

const left = CRYPTO_BUDGET - total;
console.log(
  `Crypto core: ${total} code lines in ${files.length} files; budget ${CRYPTO_BUDGET} (${left >= 0 ? `${left} left` : `${-left} over`}).`
);
if (left < 0) {
  console.error(
    "The crypto core is over its size budget. Make the change smaller, or raise CRYPTO_BUDGET in " +
      "scripts/lib/crypto-budget.mjs with an ADR in docs/adr explaining why auditors must read more, " +
      "and update the number in docs/security-review.md."
  );
  process.exit(1);
}
