"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmEmailChangeAction } from "@/server/account-actions";

/**
 * /auth/change-email: confirms a new email address from the emailed link. It
 * waits for a click instead of acting on page load, so mail scanners that open
 * links can't use up the single-use token.
 */
export function ConfirmEmailChange({
  userId,
  email,
  token,
}: {
  userId: string;
  email: string;
  token: string;
}) {
  const [error, setError] = useState<string>();
  const [changedTo, setChangedTo] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function confirm() {
    setError(undefined);
    startTransition(async () => {
      const result = await confirmEmailChangeAction({ userId, email, token });
      if (result.error) {
        setError(result.error);
        return;
      }
      // The action also signed this browser out; every other session ends too.
      setChangedTo(result.email);
    });
  }

  if (changedTo) {
    return (
      <div className="space-y-4 text-center">
        <CheckCircle2 className="mx-auto size-8 text-emerald-600" aria-hidden="true" />
        <h1 className="font-serif text-2xl font-semibold tracking-tight">Email address changed</h1>
        <p className="text-muted-foreground text-sm">
          Your account now uses <strong className="text-foreground">{changedTo}</strong>. You were
          signed out everywhere; sign in with the new address.
        </p>
        <Link
          href="/auth/signin"
          className="text-primary text-sm font-medium underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="font-serif text-2xl font-semibold tracking-tight">Confirm your new email</h1>
      <p className="text-muted-foreground text-sm">
        Use <strong className="text-foreground">{email}</strong> for your KeyCrypt account?
        You&apos;ll be signed out everywhere and sign in again with this address.
      </p>
      {error && (
        <p role="alert" className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-sm">
          {error}
        </p>
      )}
      <Button className="w-full" onClick={confirm} disabled={isPending}>
        {isPending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        Confirm new email
      </Button>
    </div>
  );
}
