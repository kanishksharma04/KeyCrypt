"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2 } from "lucide-react";
import { setVaultKey } from "@/lib/crypto";
import { Button } from "@/components/ui/button";
import type { VaultMetaForUnlock } from "@/server/vault-actions";
import { prfMaybeSupported, unlockWithPasskey, type EnrolledUnlockKey } from "./passkey-unlock";

/** "Unlock with passkey" on the unlock page, when a passkey is set up for it. */
export function PasskeyUnlockButton({
  keys,
  meta,
  userId,
}: {
  keys: EnrolledUnlockKey[];
  meta: Pick<VaultMetaForUnlock, "verificationBlob" | "verificationIv">;
  userId: string;
}) {
  const router = useRouter();
  const [supported, setSupported] = useState(false);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    void prfMaybeSupported().then((ok) => {
      if (active) setSupported(ok);
    });
    return () => {
      active = false;
    };
  }, []);

  if (keys.length === 0 || !supported) return null;

  function unlock() {
    setError(undefined);
    startTransition(async () => {
      const result = await unlockWithPasskey(keys, meta, userId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setVaultKey(result.vaultKey);
      router.replace("/vault");
    });
  }

  return (
    <div className="mt-3">
      <Button
        type="button"
        variant="outline"
        className="h-auto w-full rounded-[10px] py-3 text-[14.5px] font-semibold"
        onClick={unlock}
        disabled={isPending}
      >
        {isPending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <KeyRound className="size-4" aria-hidden="true" />
        )}
        Unlock with passkey
      </Button>
      {error && (
        <p className="text-destructive mt-2 text-sm" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
