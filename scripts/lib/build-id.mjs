import { execFileSync } from "node:child_process";

// The Next.js build ID, from the git commit being built, so that two builds of
// the same commit get the same ID (and the same /_next/static/<buildId>/ paths).
// See docs/verifying-builds.md.
//
// In order: KEYCRYPT_BUILD_ID (set it explicitly, e.g. a Docker build arg),
// the commit SHA that CI and hosts expose (GitHub Actions, Vercel), then
// `git rev-parse HEAD`. A working tree with uncommitted changes to tracked
// files gets a "-dirty" suffix: it isn't the published commit. Without any of
// these, "unknown": the build still works, it just can't be matched to a commit.

const SHA = /^[0-9a-f]{40}$/;

function git(args) {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/** @param {Record<string, string | undefined>} env */
export function resolveBuildId(env = process.env) {
  const explicit = env.KEYCRYPT_BUILD_ID?.trim();
  if (explicit) {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(explicit)) {
      throw new Error("KEYCRYPT_BUILD_ID may only contain letters, digits, '.', '_' and '-'.");
    }
    return explicit;
  }
  for (const name of ["GITHUB_SHA", "VERCEL_GIT_COMMIT_SHA"]) {
    const sha = env[name]?.trim().toLowerCase();
    if (sha && SHA.test(sha)) return sha;
  }
  const head = git(["rev-parse", "HEAD"]);
  if (head && SHA.test(head)) {
    // Exit code 1 means tracked files differ from HEAD (untracked files don't count).
    let dirty = false;
    try {
      execFileSync("git", ["diff", "--quiet", "HEAD", "--"], { stdio: "ignore" });
    } catch {
      dirty = true;
    }
    return dirty ? `${head}-dirty` : head;
  }
  return "unknown";
}
