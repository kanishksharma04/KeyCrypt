import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

// The health endpoint and the release smoke test, against the production build.

test("GET /api/health answers ok without a session, and the smoke test passes", async ({
  request,
  baseURL,
}) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(res.headers()["cache-control"]).toBe("no-store");

  // The same script release.yml runs after a deploy: health, then a refused sign-in.
  const output = execFileSync(
    process.execPath,
    [resolve(__dirname, "../scripts/smoke-test.mjs"), "check", baseURL!, "--attempts", "1"],
    { encoding: "utf8" }
  );
  expect(output).toContain("PASS GET /api/health");
  expect(output).toContain("PASS credentials sign-in with a made-up address");
  expect(output).toContain("Smoke test passed.");
});
