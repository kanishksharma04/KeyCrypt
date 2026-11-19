// DEMO_MODE marks a public demo instance (validated in src/lib/env.ts and
// src/lib/env-check.mjs). When on, every page shows a banner telling people not
// to store real passwords (src/components/shared/demo-banner.tsx). Read per
// request, so it can be switched without a rebuild.

export const DEMO_BANNER_TEXT =
  "This is a demo instance. Don't store real passwords; data may be deleted at any time.";

export function isDemoMode(env: Record<string, string | undefined> = process.env): boolean {
  const value = (env.DEMO_MODE ?? "").trim().toLowerCase();
  return value === "1" || value === "true";
}
