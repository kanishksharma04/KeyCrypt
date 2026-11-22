"use client";

import { useState, useTransition } from "react";
import { Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmPasswordDialog } from "@/components/shared/confirm-password-dialog";
import { emailSchema } from "@/schemas/auth";
import { requestEmailChangeAction } from "@/server/account-actions";

/**
 * Settings → Account: ask for a new email address. After the account password
 * is confirmed, a link goes to the new address; the change happens only when
 * it's opened (src/server/account-actions.ts).
 */
export function ChangeEmailForm({ currentEmail }: { currentEmail: string }) {
  const [newEmail, setNewEmail] = useState("");
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<string>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    setSent(undefined);
    const parsed = emailSchema.safeParse(newEmail);
    if (!parsed.success) {
      setError("Enter a valid email address.");
      return;
    }
    if (parsed.data === currentEmail.toLowerCase()) {
      setError("That's already your email address.");
      return;
    }
    setConfirmOpen(true);
  }

  function request() {
    setConfirmOpen(false);
    startTransition(async () => {
      const result = await requestEmailChangeAction({ newEmail });
      if (result.error) setError(result.error);
      else {
        setSent(result.message);
        setNewEmail("");
      }
    });
  }

  return (
    <>
      <ConfirmPasswordDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirmed={request}
        title="Confirm before changing your email"
        description="A confirmation link goes to the new address. Changing it signs you out everywhere."
        confirmLabel="Continue"
      />
      <form onSubmit={submit} noValidate className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="new-email" className="text-sm font-medium">
            New email address
          </label>
          <Input
            id="new-email"
            type="email"
            autoComplete="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? "new-email-error" : undefined}
          />
        </div>
        {error && (
          <p id="new-email-error" role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {sent && (
          <p role="status" className="text-sm">
            {sent}
          </p>
        )}
        <Button type="submit" variant="outline" size="sm" disabled={isPending || !newEmail}>
          {isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Mail className="size-4" aria-hidden="true" />
          )}
          Change email
        </Button>
      </form>
    </>
  );
}
