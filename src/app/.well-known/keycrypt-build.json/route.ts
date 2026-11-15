import { NextResponse } from "next/server";
import packageJson from "../../../../package.json";

// /.well-known/keycrypt-build.json: which build this deployment serves, so it can
// be compared with the published build manifest (docs/verifying-builds.md,
// scripts/verify-deployment.mjs). Static: fixed at build time.

export const dynamic = "force-static";

export function GET() {
  return NextResponse.json(
    {
      name: "keycrypt",
      version: packageJson.version,
      // The git commit SHA the build came from (next.config.ts, scripts/lib/build-id.mjs).
      buildId: process.env.KEYCRYPT_BUILD_ID ?? "unknown",
      source: "https://github.com/kanishksharma04/KeyCrypt",
      manifest: `https://github.com/kanishksharma04/KeyCrypt/releases/download/v${packageJson.version}/build-manifest.sha256.json`,
      verify: "https://github.com/kanishksharma04/KeyCrypt/blob/main/docs/verifying-builds.md",
    },
    { headers: { "Cache-Control": "public, max-age=300" } }
  );
}
