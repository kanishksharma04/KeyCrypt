"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { startRegistration } from "@simplewebauthn/browser";
import { useWebAuthnSupport } from "@/features/auth/use-webauthn-support";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  | { kind: "remove"; credentialId: string; name: string };

/** Settings → Passkeys: add (after an account-password confirmation), rename, remove. */
export function PasskeySettings({ passkeys }: { passkeys: PasskeyRow[] }) {
  const router = useRouter();
  const supported = useWebAuthnSupport(true);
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
    } else {
      const result = await removePasskeyAction({ credentialId: pending.credentialId });
      if (result.error) toast.error(result.error);
      else toast.success("Passkey removed");
    }
    setPending(null);
    router.refresh();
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
                </p>
              </div>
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
        title={pending?.kind === "remove" ? `Remove ${pending.name}?` : "Add a passkey"}
        description={
          pending?.kind === "remove"
            ? "You won't be able to sign in with this passkey any more."
            : "Confirm your account password, then follow your browser's prompt to create the passkey."
        }
        confirmLabel={pending?.kind === "remove" ? "Remove passkey" : "Continue"}
        destructive={pending?.kind === "remove"}
      />
    </div>
  );
}
