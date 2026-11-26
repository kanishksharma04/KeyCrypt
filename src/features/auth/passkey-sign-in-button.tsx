"use client";

import { useTransition } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { signIn } from "next-auth/react";
import { startAuthentication } from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { startPasskeySignInAction } from "@/server/passkey-actions";
import { useWebAuthnSupport } from "./use-webauthn-support";

/**
 * "Sign in with a passkey": the browser offers the user's KeyCrypt passkeys
 * (discoverable credentials), and the "passkey" Credentials provider verifies
 * the signed challenge. Signs in to the account only; the vault still needs
 * the master password.
 */
export function PasskeySignInButton({ onError }: { onError: (message: string) => void }) {
  const supported = useWebAuthnSupport(false);
  const [isPending, startTransition] = useTransition();

  if (!supported) return null;

  function signInWithPasskey() {
    startTransition(async () => {
      const start = await startPasskeySignInAction();
      if ("error" in start) {
        onError(start.error);
        return;
      }
      let response;
      try {
        response = await startAuthentication({ optionsJSON: start.options });
      } catch {
        // Cancelled, timed out, or no passkey for this site on this device.
        onError("No passkey was used. Try again, or sign in with your password.");
        return;
      }
      const result = await signIn("passkey", {
        challengeId: start.challengeId,
        response: JSON.stringify(response),
        redirect: false,
      });
      if (result?.error) {
        onError(
          result.code === "RATE_LIMITED"
            ? "Too many attempts. Try again in 15 minutes."
            : result.code === "ACCOUNT_DISABLED"
              ? "This account has been disabled. Contact whoever runs this KeyCrypt server."
              : "That passkey couldn't sign you in."
        );
        return;
      }
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load is needed so the server renders with the new session cookie
      window.location.href = "/vault";
    });
  }

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      onClick={signInWithPasskey}
      disabled={isPending}
    >
      {isPending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <KeyRound className="size-4" aria-hidden="true" />
      )}
      Sign in with a passkey
    </Button>
  );
}
