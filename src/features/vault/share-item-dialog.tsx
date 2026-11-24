"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Loader2, UserMinus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useVaultUserId } from "@/providers/vault-user-provider";
import {
  listItemSharesAction,
  lookupShareRecipientAction,
  revokeShareAction,
  type ItemShareRow,
  type ShareRecipient,
} from "@/server/sharing-actions";
import type { DecryptedVaultItem } from "@/types/vault";
import { KeyFingerprint } from "./key-fingerprint";
import { shareItemWith } from "./sharing";

/** "Share" on an item: who has a read-only copy, revoke, and share with someone new. */
export function ShareItemDialog({
  item,
  onOpenChange,
}: {
  item: DecryptedVaultItem | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {item && <ShareItemForm key={item.id} item={item} />}
      </DialogContent>
    </Dialog>
  );
}

function ShareItemForm({ item }: { item: DecryptedVaultItem }) {
  const ownerId = useVaultUserId();
  const [shares, setShares] = useState<ItemShareRow[] | null>(null);
  const [email, setEmail] = useState("");
  const [recipient, setRecipient] = useState<ShareRecipient | null>(null);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const reload = useCallback(async () => {
    const rows = await listItemSharesAction({ id: item.id });
    setShares("error" in rows ? [] : rows);
  }, [item.id]);

  useEffect(() => {
    let active = true;
    void listItemSharesAction({ id: item.id }).then((rows) => {
      if (active) setShares("error" in rows ? [] : rows);
    });
    return () => {
      active = false;
    };
  }, [item.id]);

  function lookUp(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    startTransition(async () => {
      const result = await lookupShareRecipientAction({ email });
      if ("error" in result) {
        setError(result.error === "Invalid input" ? "Enter an email address." : result.error);
        return;
      }
      setRecipient(result.recipient);
    });
  }

  function share() {
    if (!recipient) return;
    setError(undefined);
    startTransition(async () => {
      const result = await shareItemWith(item, recipient, ownerId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success(`Shared with ${recipient.email}`);
      setRecipient(null);
      setEmail("");
      await reload();
    });
  }

  function revoke(share: ItemShareRow) {
    startTransition(async () => {
      const result = await revokeShareAction({ id: share.id });
      if (result.error) return void toast.error(result.error);
      toast.success(`${share.recipientEmail} no longer has access`);
      await reload();
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="truncate">Share &ldquo;{item.name}&rdquo;</DialogTitle>
        <DialogDescription>
          The other person gets a read-only copy of this item as it is now. Later edits aren&apos;t
          sent to them; share it again to update their copy. Revoking deletes their copy, but
          can&apos;t take back anything they already saw or copied.
        </DialogDescription>
      </DialogHeader>

      <section aria-label="People with access" className="space-y-2">
        <p className="text-sm font-medium">People with access</p>
        {shares === null ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : shares.length === 0 ? (
          <p className="text-muted-foreground text-sm">Only you.</p>
        ) : (
          <ul className="divide-y rounded-[10px] border" aria-label="Shared with">
            {shares.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{s.recipientEmail}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => revoke(s)}
                  disabled={isPending}
                  aria-label={`Stop sharing with ${s.recipientEmail}`}
                >
                  <UserMinus className="size-3.5" aria-hidden="true" />
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {recipient ? (
        <section aria-label="Confirm recipient" className="space-y-3 border-t pt-4">
          <p className="text-sm">
            Before sharing, compare this fingerprint with the one {recipient.email} sees in Settings
            → Sharing. If they differ, don&apos;t share: the item would be readable by someone else.
          </p>
          <KeyFingerprint
            publicKey={recipient.publicKey}
            signingPublicKey={recipient.signingPublicKey}
            label="Recipient's key fingerprint"
          />
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRecipient(null)} disabled={isPending}>
              Back
            </Button>
            <Button onClick={share} disabled={isPending}>
              {isPending && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              Share read-only
            </Button>
          </div>
        </section>
      ) : (
        <form onSubmit={lookUp} className="space-y-2 border-t pt-4" noValidate>
          <label htmlFor="share-email" className="text-sm font-medium">
            Share with (their KeyCrypt email)
          </label>
          <div className="flex gap-2">
            <Input
              id="share-email"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              aria-describedby={error ? "share-error" : undefined}
            />
            <Button type="submit" disabled={isPending || !email.trim()}>
              {isPending && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              Continue
            </Button>
          </div>
          {error && (
            <p id="share-error" role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            They need to have turned on sharing in Settings → Sharing.
          </p>
        </form>
      )}
    </>
  );
}
