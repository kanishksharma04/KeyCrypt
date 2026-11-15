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
