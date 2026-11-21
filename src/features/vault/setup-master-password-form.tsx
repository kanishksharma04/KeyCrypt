"use client";

import { useRef, useState, useTransition } from "react";
import { useForm, type RegisterOptions } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Copy, Loader2, ShieldAlert, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { masterPasswordSchema, type MasterPasswordInput } from "@/schemas/vault";
import { PASSWORD_HINT } from "@/schemas/password";
import { setupVaultAction } from "@/server/vault-actions";
import {
  estimatePasswordStrength,
  generatePassphrase,
  loadPasswordStrengthEstimator,
  setVaultKey,
} from "@/lib/crypto";
import { copySecret, COPIED_TOAST } from "@/lib/clipboard";
import { holdNewMasterPassword } from "./new-master-password";
import { createVaultKeys } from "./vault-crypto";
import { RecoveryKitDisplay } from "./recovery-kit-display";
import { PasswordStrengthMeter } from "./password-strength-meter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldError } from "@/features/auth/field-error";
import { ConfirmPasswordDialog } from "@/components/shared/confirm-password-dialog";
import { WhyTwoPasswords } from "@/components/shared/why-two-passwords";
import { isSameAsAccountPassword, PASSWORD_REUSE_ERROR } from "@/lib/password-reuse";

export function SetupMasterPasswordForm({ userId }: { userId: string }) {
  const router = useRouter();
  // Shown once after the vault is created; never stored by the app.
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const [masterPassword, setMasterPassword] = useState("");
  // A passphrase from "Suggest a passphrase", shown until the vault is created.
  const [suggested, setSuggested] = useState<string | null>(null);
  // The new master password, kept in memory only until the passkey step
  // (/vault/setup/passkey) takes it, to wrap the vault key for a passkey.
  const newMasterPassword = useRef("");

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<MasterPasswordInput>({
    resolver: zodResolver(masterPasswordSchema),
  });

  // Track the raw value for the strength meter without using watch(),
  // which is not compatible with React Compiler's memoization.
  const masterPasswordRegister: RegisterOptions<MasterPasswordInput, "masterPassword"> = {
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setMasterPassword(e.target.value),
  };

  // Six random words from the EFF large wordlist (crypto.getRandomValues), filled
  // into both fields. Drawn again in the unlikely case zxcvbn doesn't rate it Strong.
  async function suggestPassphrase() {
    try {
      await loadPasswordStrengthEstimator().catch(() => undefined);
      let phrase = await generatePassphrase();
      for (let i = 0; i < 5 && estimatePasswordStrength(phrase).level < 3; i++) {
        phrase = await generatePassphrase();
      }
      setValue("masterPassword", phrase, { shouldDirty: true });
      setValue("confirmPassword", phrase, { shouldDirty: true });
      setMasterPassword(phrase);
      setSuggested(phrase);
    } catch {
      toast.error("Couldn't make a passphrase. Type your own instead.");
    }
  }

  // Validated form data waiting for the account-password confirmation.
  const [awaitingConfirm, setAwaitingConfirm] = useState<MasterPasswordInput | null>(null);

  const onSubmit = handleSubmit((data) => {
    setServerError(undefined);
    setAwaitingConfirm(data); // opens ConfirmPasswordDialog
  });

  // Runs once the server has verified the account password.
  function createVault(accountPassword: string) {
    const data = awaitingConfirm;
    setAwaitingConfirm(null);
    if (!data) return;
    // Browser-only comparison: the master password is never sent for this check.
    if (isSameAsAccountPassword(data.masterPassword, accountPassword)) {
      setServerError(PASSWORD_REUSE_ERROR);
      return;
    }
    startTransition(async () => {
      try {
        // Crypto v2: a random vault key, wrapped under a key derived from the
        // master password. The server only receives the salt, the wrapped key
        // and the verification blob.
        const { vaultKey, setup, recoveryKeyText } = await createVaultKeys(
          data.masterPassword,
          userId
        );

        const err = await setupVaultAction(setup);
        if (err) {
          setServerError(err.error);
          return;
        }

        // Keep the (non-extractable) vault key in browser memory only, then
        // show the recovery kit before entering the vault.
        setVaultKey(vaultKey);
        newMasterPassword.current = data.masterPassword;
        setSuggested(null);
        setRecoveryKey(recoveryKeyText);
      } catch {
        toast.error("Vault creation failed. Please try again.");
      }
    });
  }

  if (recoveryKey) {
    return (
      <RecoveryKitDisplay
        recoveryKey={recoveryKey}
        doneLabel="Continue"
        onDone={() => {
          holdNewMasterPassword(newMasterPassword.current);
          newMasterPassword.current = "";
          router.push("/vault/setup/passkey");
        }}
      />
    );
  }

  return (
    <>
      <ConfirmPasswordDialog
        open={awaitingConfirm !== null}
        onOpenChange={(open) => !open && setAwaitingConfirm(null)}
        onConfirmed={createVault}
        title="Confirm your account password"
        description="We check, in your browser only, that your new master password is different from it."
        confirmLabel="Create vault"
      />
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <div className="space-y-1">
          <h1 className="font-serif text-2xl font-semibold tracking-tight">Create your vault</h1>
          <p className="text-muted-foreground text-sm">
            Choose a master password to encrypt all your secrets.
          </p>
        </div>

        <div className="flex gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            This password is <strong>never sent to our servers</strong>. If you lose it, your vault
            data cannot be recovered.
          </span>
        </div>

        <p className="text-muted-foreground text-sm">
          It must be different from your account password. Your account password is sent to our
          server each time you sign in, so reusing it would let the server unlock your vault.
        </p>
        <WhyTwoPasswords />

        {serverError && (
          <div
            role="alert"
            className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-sm"
          >
            {serverError}
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="masterPassword" className="text-sm font-medium">
            Master password
          </label>
          <Input
            id="masterPassword"
            type="password"
            autoComplete="new-password"
            aria-describedby={errors.masterPassword ? "mp-hint mp-error" : "mp-hint"}
            aria-invalid={!!errors.masterPassword}
            {...register("masterPassword", masterPasswordRegister)}
          />
          <PasswordStrengthMeter password={masterPassword} />
          <p id="mp-hint" className="text-muted-foreground text-xs">
            {PASSWORD_HINT}
          </p>
          <FieldError id="mp-error" message={errors.masterPassword?.message} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void suggestPassphrase()}
          >
            <Sparkles className="size-4" aria-hidden="true" />
            Suggest a passphrase
          </Button>
          {suggested && (
            <div
              className="bg-muted/50 space-y-2 rounded-lg border p-3"
              role="status"
              aria-label="Suggested passphrase"
            >
              <p className="font-mono text-sm break-all" data-testid="suggested-passphrase">
                {suggested}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground text-xs">
                  Filled in below. Write it down or keep it with your recovery kit: you&apos;ll need
                  it to unlock your vault.
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void copySecret(suggested).then(() => toast.success(COPIED_TOAST))}
                >
                  <Copy className="size-4" aria-hidden="true" />
                  Copy
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="confirmPassword" className="text-sm font-medium">
            Confirm master password
          </label>
          <Input
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            aria-describedby={errors.confirmPassword ? "cp-error" : undefined}
            aria-invalid={!!errors.confirmPassword}
            {...register("confirmPassword")}
          />
          <FieldError id="cp-error" message={errors.confirmPassword?.message} />
        </div>

        <Button type="submit" className="w-full" disabled={isPending}>
          {isPending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {isPending ? "Creating vault…" : "Create vault"}
        </Button>
      </form>
    </>
  );
}
