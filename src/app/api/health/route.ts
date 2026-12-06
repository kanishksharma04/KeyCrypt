import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getClientIp } from "@/lib/client-ip";
import { rateLimiters } from "@/lib/rate-limit";

// Liveness for the release smoke test (scripts/smoke-test.mjs) and uptime
// checks: can this instance reach the database? The answer is only
// {"ok": true} (200) or {"ok": false} (503, or 429 when rate limited), never a
// version, host name or error text. Public: the proxy skips it (src/proxy.ts).

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  if (await rateLimiters.health(getClientIp(request.headers))) {
    return NextResponse.json(
      { ok: false },
      { status: 429, headers: { ...NO_STORE, "Retry-After": "60" } }
    );
  }
  try {
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE });
  }
}
