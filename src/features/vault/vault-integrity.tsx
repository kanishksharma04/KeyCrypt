"use client";

import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { isVaultUnlocked } from "@/lib/crypto";
import { useVaultUserId } from "@/providers/vault-user-provider";
import {
  checkVault,
  type IntegrityProblem,
  type ItemField,
  type ItemState,
} from "./vault-manifest";

const FIELD_LABEL: Record<ItemField, string> = {
  content: "contents",
  type: "type",
  folder: "folder",
  favorite: "favourite",
  trash: "Trash state",
};

/** Plain-language lines for the warning, one per kind of problem. */
export function describeProblems(problems: IntegrityProblem[]): string[] {
  const lines: string[] = [];
  const count = (kind: IntegrityProblem["kind"]) => problems.filter((p) => p.kind === kind).length;
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

  if (count("rolled-back")) {
    lines.push(
      "The server is showing an older version of your vault than this browser has already seen."
    );
  }
  if (count("manifest-missing")) {
    lines.push("Your vault's integrity record is gone, although this browser has seen one.");
  }
  if (count("manifest-invalid")) {
    lines.push("Your vault's integrity record doesn't verify with your vault key.");
  }
  const missing = count("missing-item");
  if (missing) lines.push(`${plural(missing, "An item is", "items are")} missing.`);
  const changed = problems.filter(
    (p): p is Extract<IntegrityProblem, { kind: "changed-item" }> => p.kind === "changed-item"
  );
  if (changed.length) {
    const fields = [...new Set(changed.flatMap((p) => p.fields))].map((f) => FIELD_LABEL[f]);
    lines.push(
      `${plural(changed.length, "An item was", "items were")} changed outside KeyCrypt (${fields.join(", ")}).`
    );
  }
  const unexpected = count("unexpected-item");
  if (unexpected) {
    lines.push(`${plural(unexpected, "An item appeared", "items appeared")} that you didn't save.`);
  }
  const folders = count("missing-folder") + count("unexpected-folder");
  if (folders) lines.push(`${plural(folders, "A folder doesn't", "folders don't")} match.`);
  return lines;
}

/**
 * Checks the rows a page shows against the vault manifest
 * (src/features/vault/vault-manifest.ts) and warns when they differ from what
 * this account last saved: hidden, rolled-back or changed items.
 */
export function VaultIntegrity({
  scope,
  items,
  folders,
}: {
  scope: "active" | "trash";
  items: ItemState[];
  folders?: string[];
}) {
  const userId = useVaultUserId();
  const [result, setResult] = useState<{ items: ItemState[]; lines: string[] } | null>(null);

  useEffect(() => {
    if (!isVaultUnlocked()) return;
    let active = true;
    checkVault(userId, { scope, items, folders })
      .then((problems) => active && setResult({ items, lines: describeProblems(problems) }))
      .catch(() => {
        // A failed check (offline, signed out) shows nothing rather than a false alarm.
      });
    return () => {
      active = false;
    };
  }, [userId, scope, items, folders]);

  if (!result || result.items !== items || result.lines.length === 0) return null;
  return (
    <div
      role="alert"
      data-testid="integrity-warning"
      className="mb-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-semibold">Your vault doesn&apos;t match what you saved</p>
        <ul className="list-disc space-y-0.5 pl-5">
          {result.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p>
          KeyCrypt keeps an encrypted record of every item you save. This difference means the
          server, or someone with access to it, changed or held back data. Don&apos;t rely on the
          affected items until you&apos;ve checked them, and tell whoever runs your KeyCrypt server.
        </p>
      </div>
    </div>
  );
}
