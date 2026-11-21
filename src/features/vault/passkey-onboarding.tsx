"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Fingerprint, Loader2 } from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { ConfirmPasswordDialog } from "@/components/shared/confirm-password-dialog";
import { useWebAuthnSupport } from "@/features/auth/use-webauthn-support";
import { REAUTH_REQUIRED_ERROR } from "@/lib/action-errors";
import { isVaultUnlocked } from "@/lib/crypto";
import {
  finishPasskeyRegistrationAction,
  startPasskeyRegistrationAction,
} from "@/server/passkey-actions";
import { enrollPasskeyUnlock, prfMaybeSupported } from "./passkey-unlock";
import { clearNewMasterPassword, peekNewMasterPassword } from "./new-master-password";

/** Name given to the passkey made here (the user can rename it in Settings → Passkeys). */
export const ONBOARDING_PASSKEY_NAME = "Added at vault setup";

type Done = { unlocks: boolean } | null;

/**
 * /vault/setup/passkey: shows the step when setup just handed over the new
 * master password and the vault key is in memory; otherwise (a reload, a
 * bookmark) goes on to the vault, where Settings → Passkeys offers the same.
 */
export function PasskeyOnboardingStep({ userId }: { userId: string }) {
  const router = useRouter();
  const [masterPassword] = useState(peekNewMasterPassword);
  const ready = masterPassword !== null && isVaultUnlocked();

  useEffect(() => {
    if (!ready) router.replace("/vault");
  }, [ready, router]);

  if (!ready) return null;
  return (
    <PasskeyOnboarding
      userId={userId}
      masterPassword={masterPassword}
      onDone={() => {
        clearNewMasterPassword();
        router.push("/vault");
      }}
    />
  );
}

/**
 * The last vault-setup step: add a passkey that signs in and, when the browser
 * supports WebAuthn PRF, unlocks the vault too, so the user rarely types a
 * password again. Reuses the Settings → Passkeys flows (registration, then
 * enrollPasskeyUnlock). The master password the user just chose is needed once
 * to wrap the vault key for the passkey; it stays in this browser.
 */
export function PasskeyOnboarding({
  userId,
  masterPassword,
  onDone,
}: {
  userId: string;
  masterPassword: string;
  onDone: () => void;
}) {
  const supported = useWebAuthnSupport(true);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<Done>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  async function addPasskey() {
    setError(undefined);
    const start = await startPasskeyRegistrationAction();
    if ("error" in start) {
      // The account-password confirmation from setup lasts a few minutes.
      if (start.error === REAUTH_REQUIRED_ERROR) setConfirmOpen(true);
      else setError(start.error);
      return;
    }
    let response;
    try {
      response = await startRegistration({ optionsJSON: start.options });
    } catch {
      setError("No passkey was created. You can try again, or skip this for now.");
      return;
    }
    const finished = await finishPasskeyRegistrationAction({
      response,
      name: ONBOARDING_PASSKEY_NAME,
    });
    if (finished.error) {
      setError(finished.error);
      return;
    }

    // PRF reported as unsupported when the passkey was made: sign-in only.
    const prf = (response.clientExtensionResults as { prf?: { enabled?: boolean } }).prf;
    if (prf?.enabled === false || !(await prfMaybeSupported())) {
      setDone({ unlocks: false });
      return;
    }
    const enrolled = await enrollPasskeyUnlock(response.id, masterPassword, userId);
    setDone({ unlocks: enrolled.ok });
  }

  if (done) {
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-1 size-5 shrink-0 text-emerald-600" aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="font-serif text-2xl font-semibold tracking-tight">Passkey added</h1>
            <p className="text-muted-foreground text-sm">
              {done.unlocks
                ? "It signs you in and unlocks your vault. Your master password and recovery key still work."
                : "It signs you in. This browser or passkey can't unlock the vault, so you'll still type your master password to unlock."}
            </p>
          </div>
        </div>
        <Button className="w-full" onClick={onDone}>
          Open my vault
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <ConfirmPasswordDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirmed={() => {
          setConfirmOpen(false);
          startTransition(addPasskey);
        }}
        title="Confirm your account password"
        description="Adding a passkey needs a recent confirmation of your account password."
        confirmLabel="Continue"
      />
      <div className="space-y-1">
        <h1 className="font-serif text-2xl font-semibold tracking-tight">
          Sign in and unlock with a passkey
        </h1>
        <p className="text-muted-foreground text-sm">
          Use your fingerprint, face, device PIN or phone instead of typing passwords. Your master
          password and recovery key keep working.
        </p>
      </div>

      {error && (
        <p role="alert" className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-sm">
          {error}
        </p>
      )}

      {supported ? (
        <Button className="w-full" disabled={isPending} onClick={() => startTransition(addPasskey)}>
          {isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Fingerprint className="size-4" aria-hidden="true" />
          )}
          {isPending ? "Adding passkey…" : "Add a passkey"}
        </Button>
      ) : (
        <p className="text-muted-foreground text-sm">
          This browser can&apos;t create passkeys. You can add one later in Settings → Passkeys.
        </p>
      )}
      <Button variant="ghost" className="w-full" disabled={isPending} onClick={onDone}>
        Skip for now
      </Button>
    </div>
  );
}
