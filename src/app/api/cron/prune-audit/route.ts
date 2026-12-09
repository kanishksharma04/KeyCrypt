import { NextResponse } from "next/server";
import { auditRetentionCutoff, pruneAuditLog } from "@/lib/audit";
import { CRON_RUN_ACTION, isAuthorizedCronRequest } from "@/lib/cron-auth";
import { purgeExpiredTrash } from "@/lib/trash";
import { db } from "@/lib/db";

// Daily job (vercel.json, 03:17 UTC): deletes every user's activity-log entries
// past the retention period (AUDIT_RETENTION_DAYS, default 180), and items in Trash for longer than
// TRASH_RETENTION_DAYS (src/lib/trash.ts). Needs `Authorization: Bearer <CRON_SECRET>`,
// which Vercel Cron sends once CRON_SECRET is set. Self-hosted installs can call
// it from their own scheduler; without one, logAudit() prunes at most daily.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const deleted = await pruneAuditLog(now);
  const purgedItems = await purgeExpiredTrash(now);
  // Not tied to a user (never shown in anyone's activity); /admin shows the last run.
  await db.auditLog.create({
    data: { action: CRON_RUN_ACTION, metadata: { deleted, purgedItems } },
  });
  return NextResponse.json({
    deleted,
    before: auditRetentionCutoff(now).toISOString(),
    purgedItems,
  });
}
