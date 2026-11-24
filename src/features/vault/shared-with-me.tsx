"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Loader2, ShieldAlert, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { useVaultUserId } from "@/providers/vault-user-provider";
import type { SharingKeyPairRecord } from "@/lib/crypto";
import { removeSharedWithMeAction, type SharedWithMeRow } from "@/server/sharing-actions";
import type { DecryptedVaultItem } from "@/types/vault";
import { cn } from "@/lib/utils";
import { TYPE_META } from "./vault-item-meta";
import { ViewItemDialog } from "./view-item-dialog";
import { openSharedItems, type OpenedShare, type SenderCheck } from "./sharing";
import { SharingSettings } from "./sharing-settings";

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function sharedBy(row: SharedWithMeRow): string {
  return row.ownerName ? `${row.ownerName} (${row.ownerEmail})` : row.ownerEmail;
}

const SENDER_WARNING: Record<"unsigned" | "invalid", string> = {
  unsigned:
    "Not signed: it was shared before signed shares, or the server changed it. Ask the sender before trusting it.",
  invalid:
    "The signature doesn't match: this may not come from the person shown. Ask the sender before trusting it.",
};

/** "Verified sender" with the owner's fingerprint, or a warning. */
function SenderStatus({ sender, detailed }: { sender: SenderCheck; detailed?: boolean }) {
  if (sender.status === "verified") {
    return (
      <span className="block">
        <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
          <BadgeCheck className="size-3.5" aria-hidden="true" />
          Verified sender
        </span>
        {detailed && (
          <span className="mt-1 block">
            Their key fingerprint:{" "}
            <span className="font-mono break-words" data-testid="sender-fingerprint">
              {sender.fingerprint}
            </span>
            . Compare it with the one they see in Settings → Sharing.
          </span>
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex items-start gap-1 font-medium text-amber-800 dark:text-amber-300">
      <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      {detailed ? SENDER_WARNING[sender.status] : "Unverified sender"}
    </span>
  );
}

/** "Shared with me": read-only items other users shared, decrypted in this browser. */
export function SharedWithMe({
  rows,
  keyPair,
}: {
  rows: SharedWithMeRow[];
  keyPair: SharingKeyPairRecord | null;
}) {
  if (!keyPair) {
    return (
      <div className="bg-card max-w-xl rounded-xl border p-4 shadow-xs">
        <SharingSettings publicKey={null} />
      </div>
    );
  }
  return <SharedList rows={rows} keyPair={keyPair} />;
}

function SharedList({ rows, keyPair }: { rows: SharedWithMeRow[]; keyPair: SharingKeyPairRecord }) {
  const router = useRouter();
  const userId = useVaultUserId();
  const [opened, setOpened] = useState<{ rows: SharedWithMeRow[]; shares: OpenedShare[] } | null>(
    null
  );
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<{
    item: DecryptedVaultItem;
    row: SharedWithMeRow;
    sender: SenderCheck;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    openSharedItems(rows, keyPair, userId).then(
      (shares) => active && setOpened({ rows, shares }),
      () => active && setFailed(true)
    );
    return () => {
      active = false;
    };
  }, [rows, keyPair, userId]);

  function remove(row: SharedWithMeRow) {
    startTransition(async () => {
      const result = await removeSharedWithMeAction({ id: row.id });
      if (result.error) return void toast.error(result.error);
      toast.success("Removed from your list");
      router.refresh();
    });
  }

  if (failed) {
    return (
      <p role="alert" className="text-destructive text-sm">
        Your sharing key couldn&apos;t be opened, so shared items can&apos;t be shown.
      </p>
    );
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Users}
        heading="Nothing shared with you yet"
        description="When someone shares an item with you, it shows up here, read-only."
      />
    );
  }
  if (!opened || opened.rows !== rows) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Decrypting shared items…
      </p>
    );
  }

  return (
    <>
      <ul aria-label="Shared with me" className="bg-card divide-y rounded-xl border shadow-xs">
        {opened.shares.map(({ row, item, sender }) => {
          const { Icon, iconBg, iconColor, label } = TYPE_META[row.type];
          return (
            <li key={row.id} className="flex items-center gap-3 px-4 py-3">
              <div
                className={cn(
                  "flex size-[34px] shrink-0 items-center justify-center rounded-[9px]",
                  iconBg
                )}
              >
                <Icon className={cn("size-4", iconColor)} strokeWidth={1.6} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{item?.name ?? "Unreadable item"}</p>
                <p className="text-faint truncate text-xs">
                  {label} · from {sharedBy(row)} · {DATE.format(new Date(row.createdAt))}
                </p>
                <p className="text-xs">
                  <SenderStatus sender={sender} />
                </p>
              </div>
              {item && (
                <Button variant="outline" size="sm" onClick={() => setView({ item, row, sender })}>
                  View
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => remove(row)}
                disabled={isPending}
                aria-label={`Remove ${item?.name ?? "item"} from your list`}
              >
                Remove
              </Button>
            </li>
          );
        })}
      </ul>

      <ViewItemDialog
        item={view?.item ?? null}
        notice={
          view && (
            <>
              Shared with you by {sharedBy(view.row)}, read-only. This is a copy from{" "}
              {DATE.format(new Date(view.row.createdAt))}; later changes by the owner don&apos;t
              appear here until they share it again.
              <span className="mt-2 block">
                <SenderStatus sender={view.sender} detailed />
              </span>
            </>
          )
        }
        onOpenChange={(open) => {
          if (!open) setView(null);
        }}
      />
    </>
  );
}
