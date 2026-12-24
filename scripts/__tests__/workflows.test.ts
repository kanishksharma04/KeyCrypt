import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// GitHub Actions workflows: every third-party action pinned to a full commit
// SHA (a tag can be moved), and the Docker publishing workflow's essentials.

const dir = resolve(__dirname, "../../.github/workflows");
const workflows = readdirSync(dir)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((name) => ({ name, text: readFileSync(resolve(dir, name), "utf8") }));

describe("GitHub Actions workflows", () => {
  it.each(workflows)("$name pins every action to a commit SHA", ({ text }) => {
    const uses = [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1]!);
    expect(uses.length).toBeGreaterThan(0);
    for (const ref of uses) {
      if (ref.startsWith("./")) continue; // local actions
      expect(ref, ref).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
    }
  });

  it.each(workflows)("$name uses spaces, not tabs, and has a name", ({ text }) => {
    expect(text).not.toMatch(/\t/);
    expect(text).toMatch(/^name: \S/m);
  });
});

describe("docker-publish.yml", () => {
  const text = workflows.find((w) => w.name === "docker-publish.yml")?.text ?? "";

  it("runs on version tags only, with read-only defaults and packages: write for the job", () => {
    expect(text).toMatch(/on:\n {2}push:\n {4}tags: \["v\*\.\*\.\*"\]/);
    expect(text).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(text).toMatch(/packages: write/);
    expect(text).toMatch(/persist-credentials: false/);
  });

  it("builds amd64 and arm64 and pushes to ghcr.io/<owner>/keycrypt with provenance and an SBOM", () => {
    expect(text).toContain("platforms: linux/amd64,linux/arm64");
    expect(text).toContain('echo "name=ghcr.io/${OWNER,,}/keycrypt"');
    expect(text).toContain("registry: ghcr.io");
    expect(text).toContain("push: true");
    expect(text).toContain("provenance: mode=max");
    expect(text).toContain("sbom: true");
    expect(text).toContain("KEYCRYPT_BUILD_ID=${{ github.sha }}");
  });
});

describe("release.yml: production gets exactly the build it hashed", () => {
  const text = workflows.find((w) => w.name === "release.yml")?.text ?? "";
  const deploy = text.slice(text.indexOf("\n  deploy:"));
  const at = (needle: string) => {
    const i = deploy.indexOf(needle);
    expect(i, needle).toBeGreaterThan(-1);
    return i;
  };

  it("builds, hashes, signs, migrates and deploys in that order, from one output", () => {
    const build = at("run: vercel build --prod");
    const hash = at("node scripts/build-manifest.mjs --vercel-output .vercel/output");
    const sign = at("cosign sign-blob --yes");
    const migrate = at("run: pnpm exec node scripts/vercel-build.mjs --migrate-only");
    const ship = at("run: vercel deploy --prebuilt --prod");
    const upload = at("build-manifest.sha256.json build-manifest.sha256.json.sigstore.json");
    expect(build < hash && hash < sign && sign < migrate && migrate < ship && ship < upload).toBe(
      true
    );
    // Only one build in the job, and nothing rebuilds before deploying.
    expect(deploy.match(/run: .*(vercel build|pnpm build|next build)/g)).toHaveLength(1);
  });

  it("uses Prisma's engine-free client, so the Ubuntu build runs on Vercel's runtime as is", () => {
    // Prisma 7's "prisma-client" generator has no native query engine (it uses the
    // node-postgres adapter), so no binaryTargets for Vercel's Amazon Linux are needed.
    const schema = readFileSync(resolve(__dirname, "../../prisma/schema.prisma"), "utf8");
    const generator = schema.slice(schema.indexOf("generator client {"));
    const block = generator.slice(0, generator.indexOf("}"));
    expect(block).toMatch(/provider\s*=\s*"prisma-client"/);
    expect(block).not.toMatch(/binaryTargets|engineType/);
    const db = readFileSync(resolve(__dirname, "../../src/lib/db.ts"), "utf8");
    expect(db).toContain("new PrismaPg(");
  });

  it("never migrates during the build, and pins the CLI and cosign", () => {
    const buildStep = deploy.slice(deploy.indexOf("- name: Build (vercel build --prod)"));
    expect(buildStep.slice(0, buildStep.indexOf("run:"))).toContain('SKIP_MIGRATIONS: "1"');
    expect(deploy).toContain("npm install --global vercel@58.9.0");
    expect(deploy).toContain("cosign-release: v3.1.5");
    expect(deploy).toMatch(
      /permissions:\n {6}# .*\n {6}contents: write\n {6}# .*\n {6}id-token: write/
    );
    expect(deploy).toContain("environment: production");
    // Vercel returns placeholders for Sensitive variables; the build must not see them.
    expect(at("rm -f .vercel/.env.production.local")).toBeLessThan(at("run: vercel build --prod"));
  });
});

describe("docker-publish.yml: the image is signed", () => {
  const text = workflows.find((w) => w.name === "docker-publish.yml")?.text ?? "";
  it("signs the pushed digest keyless, with id-token: write", () => {
    expect(text).toContain("id-token: write");
    expect(text).toContain('cosign sign --yes "${IMAGE}@${DIGEST}"');
    expect(text).toContain("DIGEST: ${{ steps.build.outputs.digest }}");
  });
});

describe("ci.yml: builds are reproducible", () => {
  const text = workflows.find((w) => w.name === "ci.yml")?.text ?? "";
  it("builds twice from different paths and compares the manifests", () => {
    const job = text.slice(text.indexOf("\n  reproducible:"), text.indexOf("\n  e2e:"));
    expect(job.match(/pnpm build/g)).toHaveLength(2);
    expect(job).toContain("git worktree add --detach");
    expect(job).toContain("node scripts/compare-manifests.mjs");
  });
});

describe("vercel.json", () => {
  it("keeps Vercel's Git builds from deploying production (main)", () => {
    const config = JSON.parse(readFileSync(resolve(__dirname, "../../vercel.json"), "utf8"));
    expect(config.git.deploymentEnabled.main).toBe(false);
  });
});

describe("token-expiry-reminder.yml", () => {
  const text = workflows.find((w) => w.name === "token-expiry-reminder.yml")?.text ?? "";
  const expiryFile = resolve(__dirname, "../../.github/secret-expiry.json");

  it("runs weekly and on demand", () => {
    expect(text).toMatch(
      /on:\n {2}schedule:\n(?: {4}#.*\n)? {4}- cron: "\d+ \d+ \* \* [0-6]"\n {2}workflow_dispatch:/
    );
  });

  it("has issues: write and no other permission", () => {
    const blocks = [...text.matchAll(/^( *)permissions:\n((?:\1 {2}.*\n)+)/gm)].map((m) =>
      m[2]!
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
    );
    expect(blocks).toEqual([["issues: write"]]);
    expect(text).not.toMatch(/contents: (read|write)|id-token|pull-requests/);
  });

  it("reads the expiry file without keeping credentials, and passes values through env", () => {
    expect(text).toContain("persist-credentials: false");
    expect(text).toContain(".github/secret-expiry.json");
    expect(text).toContain("node scripts/secret-expiry.mjs .github/secret-expiry.json");
    expect(text).toContain('WITHIN_DAYS: "21"');
    // No ${{ }} expression inside a run script (script injection).
    const runs = [...text.matchAll(/run: \|\n((?: {10}.*\n?)+)/g)].map((m) => m[1]!);
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) expect(run).not.toContain("${{");
  });

  it("opens one issue, and none while one with the same title is open", () => {
    const list = text.indexOf("gh issue list");
    const create = text.indexOf("gh issue create");
    expect(list).toBeGreaterThan(-1);
    expect(create).toBeGreaterThan(list);
    expect(text).toContain("--state open");
    expect(text).toContain("select(.title == $t)");
    expect(text.match(/gh issue create/g)).toHaveLength(1);
  });

  it("tracks VERCEL_TOKEN's expiry in .github/secret-expiry.json", () => {
    const expiries = JSON.parse(readFileSync(expiryFile, "utf8")) as Record<string, string>;
    expect(expiries.VERCEL_TOKEN).toBe("2027-03-04");
    for (const [name, date] of Object.entries(expiries)) {
      expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("release.yml: smoke test and rollback after the deploy", () => {
  const text = workflows.find((w) => w.name === "release.yml")?.text ?? "";
  const deploy = text.slice(text.indexOf("\n  deploy:"));
  const step = (name: string) => {
    const start = deploy.indexOf(`- name: ${name}`);
    expect(start, name).toBeGreaterThan(-1);
    const next = deploy.indexOf("\n      - ", start + 1);
    return { start, body: deploy.slice(start, next === -1 ? undefined : next) };
  };

  it("remembers the live deployment before deploying, then verifies, smoke-tests and rolls back in that order", () => {
    const previous = step("Remember the current production deployment");
    const ship = step("Deploy the hashed output to production");
    const verify = step("Check production serves the hashed build");
    const smoke = step("Smoke-test production");
    const rollback = step("Roll back production if the smoke test failed");
    expect(previous.start).toBeLessThan(ship.start);
    expect(ship.start).toBeLessThan(verify.start);
    expect(verify.start).toBeLessThan(smoke.start);
    expect(smoke.start).toBeLessThan(rollback.start);
  });

  it("smoke-tests health and sign-in with the script", () => {
    const smoke = step("Smoke-test production").body;
    expect(smoke).toContain("id: smoke");
    expect(smoke).toContain('node scripts/smoke-test.mjs check "$PRODUCTION_URL"');
    expect(smoke).not.toContain("--only");
    expect(smoke).not.toContain("continue-on-error");
  });

  it("rolls back to the remembered deployment only when the smoke test failed, and fails the job", () => {
    const previous = step("Remember the current production deployment").body;
    expect(previous).toContain("id: previous");
    expect(previous).toContain('node scripts/smoke-test.mjs current-deployment "$PRODUCTION_URL"');
    expect(previous).toContain('echo "deployment=$id" >> "$GITHUB_OUTPUT"');

    const rollback = step("Roll back production if the smoke test failed").body;
    expect(rollback).toContain(
      "if: failure() && steps.smoke.outcome == 'failure' && steps.previous.outputs.deployment != ''"
    );
    expect(rollback).toContain("PREVIOUS_DEPLOYMENT: ${{ steps.previous.outputs.deployment }}");
    expect(rollback).toContain('vercel rollback "$PREVIOUS_DEPLOYMENT" --yes');
    expect(rollback).toMatch(/exit 1\s*$/);
    // Values reach the script through env, never inline in the shell.
    expect(rollback.slice(rollback.indexOf("run: |"))).not.toContain("${{");
  });
});

describe("production-health.yml", () => {
  const text = workflows.find((w) => w.name === "production-health.yml")?.text ?? "";
  const step = (name: string) => {
    const start = text.indexOf(`- name: ${name}`);
    expect(start, name).toBeGreaterThan(-1);
    const next = text.indexOf("\n      - ", start + 1);
    return text.slice(start, next === -1 ? undefined : next);
  };

  it("runs every 15 minutes and on demand", () => {
    const cron = text.match(/- cron: "([^"]+)"/)?.[1] ?? "";
    const minutes = cron.split(" ")[0]!.split(",").map(Number);
    expect(minutes).toHaveLength(4);
    for (let i = 1; i < minutes.length; i++) expect(minutes[i]! - minutes[i - 1]!).toBe(15);
    expect(cron.split(" ").slice(1)).toEqual(["*", "*", "*", "*"]);
    expect(text).toMatch(/\n {2}workflow_dispatch:\n/);
  });

  it("has issues: write and no other permission, and keeps no credentials", () => {
    const blocks = [...text.matchAll(/^( *)permissions:\n((?:\1 {2}.*\n)+)/gm)].map((m) =>
      m[2]!
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
    );
    expect(blocks).toEqual([["issues: write"]]);
    expect(text).not.toMatch(/contents: (read|write)|id-token|pull-requests/);
    expect(text).toContain("persist-credentials: false");
  });

  it("checks /api/health with retries, without failing the job before reporting", () => {
    const health = step("Check production health");
    expect(health).toContain("id: health");
    expect(health).toContain("continue-on-error: true");
    expect(health).toContain("PRODUCTION_URL: ${{ vars.PRODUCTION_URL }}");
    expect(health).toMatch(
      /node scripts\/smoke-test\.mjs check "\$PRODUCTION_URL" --only health --attempts [2-9] --wait \d+/
    );
  });

  it("opens one incident issue or comments on the open one, closes it on recovery, and fails when down", () => {
    const report = step("Open or update the incident issue, or close it on recovery");
    expect(report).toContain("OUTCOME: ${{ steps.health.outcome }}");
    expect(report).toContain("LABEL: incident");
    expect(report).toContain('--state open --label "$LABEL"');
    expect(report).toContain("select(.title == $t)");
    const success = report.indexOf('if [ "$OUTCOME" = "success" ]');
    const close = report.indexOf("gh issue close");
    const comment = report.indexOf('gh issue comment "$open"', close);
    const create = report.indexOf("gh issue create");
    expect(success).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(success);
    expect(comment).toBeGreaterThan(close);
    expect(create).toBeGreaterThan(comment);
    expect(report.match(/gh issue create/g)).toHaveLength(1);
    expect(report).toContain('--label "$LABEL"');
    expect(report).toMatch(/exit 1\s*$/);
  });

  it("passes every value to its scripts through env", () => {
    const runs = [...text.matchAll(/run: \|\n((?: {10}.*\n?|\n)+)/g)].map((m) => m[1]!);
    expect(runs).toHaveLength(2);
    for (const run of runs) expect(run).not.toContain("${{");
  });
});
