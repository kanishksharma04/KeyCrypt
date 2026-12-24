import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { dueSecrets, issueBody, parseExpiryFile } from "../secret-expiry.mjs";

// scripts/secret-expiry.mjs, run weekly by .github/workflows/token-expiry-reminder.yml.

const TODAY = new Date("2027-02-11T22:30:00Z");

describe("parseExpiryFile", () => {
  it("reads names and dates", () => {
    expect(parseExpiryFile('{"VERCEL_TOKEN": "2027-03-04", "SMTP_PASS": "2027-06-01"}')).toEqual([
      { name: "VERCEL_TOKEN", expires: "2027-03-04" },
      { name: "SMTP_PASS", expires: "2027-06-01" },
    ]);
  });

  it.each([
    ["not JSON", "{"],
    ["an array", '["VERCEL_TOKEN"]'],
    ["an empty object", "{}"],
    ["a lower-case name", '{"vercel_token": "2027-03-04"}'],
    ["a non-date", '{"VERCEL_TOKEN": "soon"}'],
    ["an impossible date", '{"VERCEL_TOKEN": "2027-02-30"}'],
    ["a number", '{"VERCEL_TOKEN": 20270304}'],
  ])("rejects %s", (_, text) => {
    expect(() => parseExpiryFile(text)).toThrow();
  });
});

describe("dueSecrets", () => {
  const expiries = [
    { name: "VERCEL_TOKEN", expires: "2027-03-04" },
    { name: "LATER_TOKEN", expires: "2027-03-05" },
    { name: "OLD_TOKEN", expires: "2027-02-01" },
  ];

  it("counts whole UTC days and includes the 21st day", () => {
    expect(dueSecrets(expiries, TODAY, 21)).toEqual([
      { name: "OLD_TOKEN", expires: "2027-02-01", daysLeft: -10 },
      { name: "VERCEL_TOKEN", expires: "2027-03-04", daysLeft: 21 },
    ]);
  });

  it("returns nothing when everything is further away", () => {
    expect(dueSecrets(expiries.slice(0, 2), new Date("2026-12-22T09:00:00Z"), 21)).toEqual([]);
  });
});

describe("issueBody", () => {
  it("lists names and dates, links the rotation steps, and marks expired secrets", () => {
    const body = issueBody(
      [
        { name: "OLD_TOKEN", expires: "2027-02-01", daysLeft: -10 },
        { name: "VERCEL_TOKEN", expires: "2027-03-04", daysLeft: 1 },
      ],
      "owner/repo"
    );
    expect(body).toContain("- `OLD_TOKEN`: **expired** on 2027-02-01 (10 days ago)");
    expect(body).toContain("- `VERCEL_TOKEN`: expires on 2027-03-04 (in 1 day)");
    expect(body).toContain(
      "https://github.com/owner/repo/blob/main/docs/release-process.md#secrets"
    );
    expect(body).toContain(".github/secret-expiry.json");
  });
});

describe("the command line", () => {
  const script = resolve(__dirname, "../secret-expiry.mjs");
  const run = (contents: string, ...args: string[]) => {
    const file = join(mkdtempSync(join(tmpdir(), "secret-expiry-")), "expiry.json");
    writeFileSync(file, contents);
    return execFileSync(process.execPath, [script, file, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  };

  it("prints nothing when nothing is due, and the body when something is", () => {
    expect(run('{"FAR_TOKEN": "2999-01-01"}')).toBe("");
    expect(run('{"PAST_TOKEN": "2000-01-01"}', "--repo", "owner/repo")).toContain(
      "`PAST_TOKEN`: **expired**"
    );
  });

  it("fails on a malformed file without printing its contents", () => {
    let stderr = "";
    try {
      run('{"VERCEL_TOKEN": "s3cr3t-looking-value"}');
    } catch (error) {
      stderr = String((error as { stderr?: string }).stderr);
    }
    expect(stderr).toContain("YYYY-MM-DD");
    expect(stderr).not.toContain("s3cr3t-looking-value");
  });
});
