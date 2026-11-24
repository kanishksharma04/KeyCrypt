"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useVaultUserId } from "@/providers/vault-user-provider";
import { KeyFingerprint } from "./key-fingerprint";
import { turnOnSharing } from "./sharing";

/**
 * Settings → Sharing (and the empty "Shared with me" page): turn sharing on to
 * be able to receive items, and show this account's key fingerprint.
 */
export function SharingSettings({
  publicKey,
  signingPublicKey = null,
}: {
  publicKey: string | null;
  signingPublicKey?: string | null;
}) {
  const router = useRouter();
  const userId = useVaultUserId();
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function enable() {
    setError(undefined);
    startTransition(async () => {
      const result = await turnOnSharing(userId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success("Sharing turned on");
      router.refresh();
    });
  }

  if (!publicKey) {
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground text-sm">
          Sharing is off. Turn it on so other KeyCrypt users can share items with you. Anyone who
          knows your email can then find out that you have an account with sharing on.
        </p>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <Button onClick={enable} disabled={isPending}>
          {isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Share2 className="size-4" aria-hidden="true" />
          )}
          Turn on sharing
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm">Sharing is on. Your key fingerprint:</p>
      <KeyFingerprint
        publicKey={publicKey}
        signingPublicKey={signingPublicKey}
        label="Your sharing key fingerprint"
      />
      <p className="text-muted-foreground text-sm">
        When someone shares with you, they see a fingerprint for your key. Compare it with this one
        (in person or on a call) to be sure the item is encrypted for you and nobody else.
      </p>
    </div>
  );
}
