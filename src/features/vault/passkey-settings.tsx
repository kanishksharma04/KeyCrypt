"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, LockOpen, Plus } from "lucide-react";
import { toast } from "sonner";
import { startRegistration } from "@simplewebauthn/browser";
import { useWebAuthnSupport } from "@/features/auth/use-webauthn-support";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useVaultUserId } from "@/providers/vault-user-provider";
import { removeVaultUnlockKeyAction } from "@/server/vault-unlock-key-actions";
import { enrollPasskeyUnlock } from "./passkey-unlock";
import { ConfirmPasswordDialog } from "@/components/shared/confirm-password-dialog";
import { relativeTime } from "@/lib/relative-time";
import {
  finishPasskeyRegistrationAction,
  removePasskeyAction,
  renamePasskeyAction,
  startPasskeyRegistrationAction,
  type PasskeyRow,
} from "@/server/passkey-actions";

type Pending =
  | { kind: "add"; name: string }
  | { kind: "remove"; credentialId: string; name: string }
  | { kind: "unlock"; credentialId: string; name: string };

/**
 * Settings → Passkeys: add (after an account-password confirmation), rename,
 * remove, and choose which passkeys can also unlock the vault (WebAuthn PRF).
 */
export function PasskeySettings({
  passkeys,
  unlockIds = [],
}: {
  passkeys: PasskeyRow[];
  /** Credential ids of passkeys set up to unlock the vault. */
  unlockIds?: string[];
}) {
  const router = useRouter();
  const userId = useVaultUserId();
  const supported = useWebAuthnSupport(true);
  // Second step of "Use to unlock vault": the master password (after the account password).
  const [unlockFor, setUnlockFor] = useState<{ credentialId: string; name: string } | null>(null);
  const [masterPassword, setMasterPassword] = useState("");
  const [unlockError, setUnlockError] = useState<string>();
  const [name, setName] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState<{ credentialId: string; name: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  // Runs after the account password was confirmed.
  async function confirmed() {
    if (!pending) return;
    if (pending.kind === "add") {
      const start = await startPasskeyRegistrationAction();
      if ("error" in start) {
        toast.error(start.error);
        setPending(null);
        return;
      }
      let response;
      try {
        response = await startRegistration({ optionsJSON: start.options });
      } catch {
        toast.error("No passkey was created.");
        setPending(null);
        return;
      }
      const result = await finishPasskeyRegistrationAction({ response, name: pending.name });
      if (result.error) toast.error(result.error);
      else {
        toast.success("Passkey added");
        setName("");
      }
    } else if (pending.kind === "unlock") {
      // Account password confirmed; now the master password (in this browser only).
      setUnlockFor({ credentialId: pending.credentialId, name: pending.name });
      setPending(null);
      return;
    } else {
      const result = await removePasskeyAction({ credentialId: pending.credentialId });
      if (result.error) toast.error(result.error);
      else toast.success("Passkey removed");
    }
    setPending(null);
    router.refresh();
  }

  function enroll() {
    if (!unlockFor) return;
    const target = unlockFor;
    setUnlockError(undefined);
    startTransition(async () => {
      const result = await enrollPasskeyUnlock(target.credentialId, masterPassword, userId);
      setMasterPassword("");
      if (!result.ok) {
        setUnlockError(result.error);
        return;
      }
      toast.success(`${target.name} can now unlock your vault`);
      setUnlockFor(null);
      router.refresh();
    });
  }

  function stopUnlocking(credentialId: string, passkeyName: string) {
    startTransition(async () => {
      const result = await removeVaultUnlockKeyAction({ credentialId });
      if (result.error) toast.error(result.error);
      else toast.success(`${passkeyName} no longer unlocks your vault`);
      router.refresh();
    });
  }

  function saveRename() {
    if (!editing) return;
    const target = editing;
    startTransition(async () => {
      const result = await renamePasskeyAction(target);
      if (result.error) toast.error(result.error);
      setEditing(null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {passkeys.length > 0 && (
        <ul className="divide-y" aria-label="Your passkeys">
          {passkeys.map((p) => (
            <li key={p.credentialId} className="flex flex-wrap items-center gap-3 py-2.5">
              <KeyRound className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                {editing?.credentialId === p.credentialId ? (
                  <Input
                    aria-label="Passkey name"
                    value={editing.name}
                    maxLength={50}
                    autoFocus
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") saveRename();
                      if (e.key === "Escape") setEditing(null);
                    }}
                  />
                ) : (
                  <p className="truncate text-sm font-medium">{p.name}</p>
                )}
                <p className="text-muted-foreground text-xs">
                  Added {relativeTime(p.createdAt, { style: "long", longAgo: "ago" }).toLowerCase()}
                  {" · "}
                  {p.lastUsedAt
                    ? `last used ${relativeTime(p.lastUsedAt, { style: "long", longAgo: "ago" }).toLowerCase()}`
                    : "not used yet"}
                  {p.backedUp ? " · synced" : ""}
                  {unlockIds.includes(p.credentialId) ? " · unlocks the vault" : ""}
                </p>
              </div>
              {unlockIds.includes(p.credentialId) ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => stopUnlocking(p.credentialId, p.name)}
                  disabled={isPending}
                  aria-label={`Stop using ${p.name} to unlock the vault`}
                >
                  Stop using to unlock
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setPending({ kind: "unlock", credentialId: p.credentialId, name: p.name })
                  }
                  aria-label={`Use ${p.name} to unlock the vault`}
                >
                  <LockOpen className="size-3.5" aria-hidden="true" />
                  Use to unlock vault
                </Button>
              )}
              {editing?.credentialId === p.credentialId ? (
                <Button size="sm" onClick={saveRename} disabled={isPending || !editing.name.trim()}>
                  Save
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing({ credentialId: p.credentialId, name: p.name })}
                  aria-label={`Rename ${p.name}`}
                >
                  Rename
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="text-destructive"
                onClick={() =>
                  setPending({ kind: "remove", credentialId: p.credentialId, name: p.name })
                }
                aria-label={`Remove ${p.name}`}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}

      {supported ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setPending({ kind: "add", name: name.trim() || "Passkey" });
          }}
        >
          <div className="min-w-[12rem] flex-1">
            <label htmlFor="passkey-name" className="text-sm font-medium">
              Name for the new passkey
            </label>
            <Input
              id="passkey-name"
              placeholder="e.g. Laptop, Phone"
              value={name}
              maxLength={50}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type="submit">
            {pending?.kind === "add" ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="size-4" aria-hidden="true" />
            )}
            Add a passkey
          </Button>
        </form>
      ) : (
        <p className="text-muted-foreground text-sm">This browser doesn&apos;t support passkeys.</p>
      )}

      <ConfirmPasswordDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        onConfirmed={confirmed}
        title={
          pending?.kind === "remove"
            ? `Remove ${pending.name}?`
            : pending?.kind === "unlock"
              ? `Unlock your vault with ${pending.name}`
              : "Add a passkey"
        }
        description={
          pending?.kind === "remove"
            ? "You won't be able to sign in with this passkey any more, and it will stop unlocking your vault."
            : pending?.kind === "unlock"
              ? "Confirm your account password. Next you'll enter your master password and use the passkey."
              : "Confirm your account password, then follow your browser's prompt to create the passkey."
        }
        confirmLabel={pending?.kind === "remove" ? "Remove passkey" : "Continue"}
        destructive={pending?.kind === "remove"}
      />

      <Dialog
        open={unlockFor !== null}
        onOpenChange={(open) => {
          if (!open) {
            setUnlockFor(null);
            setMasterPassword("");
            setUnlockError(undefined);
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              enroll();
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>Enter your master password</DialogTitle>
              <DialogDescription>
                It stays in this browser. Your browser will then ask for {unlockFor?.name}, and your
                vault key is wrapped with a key only that passkey can produce. Your master password
                keeps working too.
              </DialogDescription>
            </DialogHeader>
            <Input
              id="enroll-master-password"
              type="password"
              aria-label="Master password"
              autoComplete="current-password"
              value={masterPassword}
              onChange={(e) => setMasterPassword(e.target.value)}
              autoFocus
            />
            {unlockError && (
              <p className="text-destructive text-sm" role="alert">
                {unlockError}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={isPending || !masterPassword}>
                {isPending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                Use passkey to unlock
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
