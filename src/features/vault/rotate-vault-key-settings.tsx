"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCcw, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmPasswordDialog } from "@/components/shared/confirm-password-dialog";
import { setVaultKey } from "@/lib/crypto";
import { announceVaultKeyRotated } from "@/lib/vault-events";
import { useVaultUserId } from "@/providers/vault-user-provider";
import { clearOfflineVault } from "./offline-cache";
import { RecoveryKitDisplay } from "./recovery-kit-display";
import { rotateVaultKey } from "./rotate-vault-key";

/**
 * Settings → Vault key: replace the vault key with a new random one and
 * re-encrypt everything under it (src/features/vault/rotate-vault-key.ts).
 */
export function RotateVaultKeySettings() {
  const router = useRouter();
  const userId = useVaultUserId();
  const [editing, setEditing] = useState(false);
  const [masterPassword, setMasterPassword] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function rotate() {
    setConfirming(false);
    setError(undefined);
    startTransition(async () => {
      const result = await rotateVaultKey(masterPassword, userId);
      setMasterPassword("");
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setVaultKey(result.vaultKey);
      announceVaultKeyRotated();
      // This browser's offline copy holds the old key; the next vault load saves a new one.
      await clearOfflineVault().catch(() => {});
      setNewRecoveryKey(result.recoveryKeyText);
    });
  }

  if (newRecoveryKey) {
    return (
      <div className="space-y-4">
        <p className="text-sm font-medium">
          Vault key rotated. Your old recovery key no longer works: save this new one.
        </p>
        <RecoveryKitDisplay
          recoveryKey={newRecoveryKey}
          doneLabel="Done"
          onDone={() => {
            setNewRecoveryKey(null);
            setEditing(false);
            toast.success("Vault key rotated.");
            router.refresh();
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ConfirmPasswordDialog
        open={confirming}
        onOpenChange={setConfirming}
        onConfirmed={rotate}
        title="Rotate your vault key?"
        description="Everything in your vault is re-encrypted under a new key."
        confirmLabel="Rotate key"
      />

      <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
        <li>Your master password stays the same.</li>
        <li>
          You get a <strong className="text-foreground">new recovery key</strong>; the old one stops
          working.
        </li>
        <li>Passkeys keep signing you in, but must be set up again to unlock the vault.</li>
        <li>
          Other tabs lock now. The browser extension and other devices must unlock again. Offline
          copies on other devices keep the old key until they next open the vault online.
        </li>
      </ul>

      {error && (
        <div
          role="alert"
          className="bg-destructive/10 text-destructive flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      {!editing ? (
        <Button type="button" variant="outline" onClick={() => setEditing(true)}>
          <RefreshCcw className="size-4" aria-hidden="true" />
          Rotate vault key
        </Button>
      ) : (
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (masterPassword) setConfirming(true);
          }}
        >
          <div className="space-y-1">
            <label htmlFor="rotate-master-password" className="text-sm font-medium">
              Master password
            </label>
            <Input
              id="rotate-master-password"
              type="password"
              autoComplete="current-password"
              value={masterPassword}
              onChange={(e) => setMasterPassword(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={isPending || !masterPassword}>
              {isPending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {isPending ? "Rotating…" : "Continue"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={isPending}
              onClick={() => {
                setEditing(false);
                setMasterPassword("");
                setError(undefined);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
