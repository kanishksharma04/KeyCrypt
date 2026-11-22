"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Download, KeyRound, X } from "lucide-react";
import {
  exportReminderDismissKey,
  showExportReminder,
  showRecoveryReminder,
} from "@/lib/reminders";
import type { VaultReminders as Reminders } from "@/server/vault-actions";

function readDismissedAt(userId: string): string {
  try {
    return window.localStorage.getItem(exportReminderDismissKey(userId)) ?? "";
  } catch {
    return "";
  }
}

function subscribeToStorage(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

/**
 * Dashboard banners: save a recovery key (until one exists and its saving was
 * confirmed), and keep an encrypted export (none in 90 days; dismissible for
 * 90 days, remembered in this browser's localStorage).
 */
export function VaultReminders({ userId, reminders }: { userId: string; reminders: Reminders }) {
  // localStorage exists only in the browser: null during the server render
  // (then nothing is shown), "" when nothing was dismissed.
  const dismissedAt = useSyncExternalStore(
    subscribeToStorage,
    () => readDismissedAt(userId),
    () => null
  );
  const [dismissedNow, setDismissedNow] = useState(false);
  const exportDue =
    dismissedAt !== null &&
    !dismissedNow &&
    showExportReminder({
      lastExportAt: reminders.lastEncryptedExportAt,
      dismissedAt: dismissedAt || null,
    });

  function dismissExport() {
    try {
      window.localStorage.setItem(exportReminderDismissKey(userId), String(Date.now()));
    } catch {
      // Not available: the reminder comes back next time.
    }
    setDismissedNow(true);
  }

  const recovery = showRecoveryReminder(reminders.recoveryKit);
  if (!recovery && !exportDue) return null;

  return (
    <div className="mb-5 space-y-3 sm:mb-6">
      {recovery && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm"
        >
          <KeyRound
            className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
            aria-hidden="true"
          />
          <p className="flex-1">
            {reminders.recoveryKit === "missing"
              ? "Your vault has no recovery key. If you forget your master password, nobody can open it."
              : "You haven't confirmed saving your recovery key. Without it, a forgotten master password means a lost vault."}{" "}
            <Link
              href="/vault/settings#recovery-heading"
              className="font-medium underline underline-offset-4"
            >
              {reminders.recoveryKit === "missing"
                ? "Create a recovery key"
                : "Make a new recovery key"}
            </Link>
          </p>
        </div>
      )}
      {exportDue && (
        <div role="status" className="bg-card flex items-start gap-3 rounded-xl border p-4 text-sm">
          <Download className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p className="flex-1">
            {reminders.lastEncryptedExportAt
              ? "Your last encrypted export is more than 90 days old."
              : "You haven't downloaded an encrypted export yet."}{" "}
            Keep a recent one as a backup that doesn&apos;t depend on this server.{" "}
            <Link
              href="/vault/settings#export-heading"
              className="font-medium underline underline-offset-4"
            >
              Export your vault
            </Link>
          </p>
          <button
            type="button"
            onClick={dismissExport}
            aria-label="Dismiss the export reminder for 90 days"
            className="text-muted-foreground hover:text-foreground rounded p-0.5"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
