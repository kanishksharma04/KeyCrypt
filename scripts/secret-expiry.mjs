// @ts-check
// Which secrets expire soon, from .github/secret-expiry.json
// ({"SECRET_NAME": "YYYY-MM-DD", ...}): names and dates only, never a value.
//
// Used by .github/workflows/token-expiry-reminder.yml, which runs it with the
// runner's own Node (no install), so it imports nothing but Node built-ins.
//
//   node scripts/secret-expiry.mjs <file> [--within 21] [--repo owner/name]
//
// Prints the issue body to stdout when something expires within the window
// (or already has), and nothing otherwise. Each secret's status goes to stderr.
// Exits 1 when the file is malformed.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const NAME = /^[A-Z][A-Z0-9_]*$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @typedef {{ name: string, expires: string }} Expiry
 * @typedef {Expiry & { daysLeft: number }} DueSecret
 */

/** Midnight UTC of a YYYY-MM-DD date, or null when it isn't a real date. */
function utcDay(/** @type {string} */ value) {
  const m = DATE.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const time = Date.UTC(y, mo - 1, d);
  const back = new Date(time);
  // Rejects 2027-02-30 and the like, which Date.UTC would roll over.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return time;
}

/**
 * Parses and checks the expiry file. Throws with a reason (never a value from
 * the file other than a secret name) when it is malformed.
 * @param {string} text
 * @returns {Expiry[]}
 */
export function parseExpiryFile(text) {
  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("not valid JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error('expected an object like {"SECRET_NAME": "YYYY-MM-DD"}');
  }
  const entries = Object.entries(data);
  if (entries.length === 0) throw new Error("lists no secrets");
  return entries.map(([name, expires]) => {
    if (!NAME.test(name)) throw new Error("secret names must be UPPER_SNAKE_CASE");
    if (typeof expires !== "string" || utcDay(expires) === null) {
      throw new Error(`${name}: the expiry must be a date written YYYY-MM-DD`);
    }
    return { name, expires };
  });
}

/**
 * The secrets that expire within `withinDays` of `today` (or already have),
 * soonest first.
 * @param {Expiry[]} expiries
 * @param {Date} today
 * @param {number} withinDays
 * @returns {DueSecret[]}
 */
export function dueSecrets(expiries, today, withinDays) {
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return expiries
    .map((e) => ({ ...e, daysLeft: Math.round(((utcDay(e.expires) ?? 0) - start) / DAY_MS) }))
    .filter((e) => e.daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name));
}

/** "in 5 days", "today", "3 days ago". */
function when(/** @type {number} */ daysLeft) {
  if (daysLeft === 0) return "today";
  if (daysLeft > 0) return `in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`;
  const ago = -daysLeft;
  return `${ago} day${ago === 1 ? "" : "s"} ago`;
}

/**
 * The reminder issue's body (Markdown). Names and dates only.
 * @param {DueSecret[]} due
 * @param {string} [repo] owner/name, for links
 */
export function issueBody(due, repo) {
  const docs = repo
    ? `[docs/release-process.md](https://github.com/${repo}/blob/main/docs/release-process.md#secrets)`
    : "docs/release-process.md (Secrets)";
  const lines = due.map((d) =>
    d.daysLeft < 0
      ? `- \`${d.name}\`: **expired** on ${d.expires} (${when(d.daysLeft)})`
      : `- \`${d.name}\`: expires on ${d.expires} (${when(d.daysLeft)})`
  );
  return [
    "These secrets expire soon. A release can't deploy with an expired `VERCEL_TOKEN`.",
    "",
    ...lines,
    "",
    `For each one: rotate it as described in ${docs}, update its date in`,
    "`.github/secret-expiry.json`, then close this issue.",
    "",
    "_Opened by the weekly token-expiry reminder (`.github/workflows/token-expiry-reminder.yml`)._",
    "",
  ].join("\n");
}

/** @param {string[]} argv */
function main(argv) {
  const [file, ...rest] = argv;
  if (!file) {
    console.error("usage: node scripts/secret-expiry.mjs <file> [--within 21] [--repo owner/name]");
    return 2;
  }
  const opt = (/** @type {string} */ flag) => {
    const i = rest.indexOf(flag);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const withinDays = Number(opt("--within") ?? 21);
  if (!Number.isInteger(withinDays) || withinDays < 0) {
    console.error("--within must be a whole number of days");
    return 2;
  }

  let expiries;
  try {
    expiries = parseExpiryFile(readFileSync(file, "utf8"));
  } catch (error) {
    console.error(`${file}: ${error instanceof Error ? error.message : "unreadable"}`);
    return 1;
  }

  const today = new Date();
  for (const e of dueSecrets(expiries, today, Number.MAX_SAFE_INTEGER)) {
    console.error(`${e.name}: expires on ${e.expires} (${when(e.daysLeft)})`);
  }
  const due = dueSecrets(expiries, today, withinDays);
  if (due.length > 0) process.stdout.write(issueBody(due, opt("--repo")));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
