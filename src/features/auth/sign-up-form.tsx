"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2, CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WhyTwoPasswords } from "@/components/shared/why-two-passwords";
import { signUpAction } from "@/server/auth-actions";
import { signUpSchema, type SignUpInput } from "@/schemas/auth";
import { PASSWORD_HINT } from "@/schemas/password";
import { PasswordStrengthMeter } from "@/features/vault/password-strength-meter";
import { FieldError } from "./field-error";

interface SignUpFormProps {
  /** This instance only accepts sign-ups with an invite code (SIGNUPS=invite). */
  requireInvite?: boolean;
}

export function SignUpForm({ requireInvite = false }: SignUpFormProps = {}) {
  const router = useRouter();
  const [serverError, setServerError] = useState<string>();
  const [success, setSuccess] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // The typed password, for the strength meter (no watch(): React Compiler).
  const [password, setPassword] = useState("");
  const [isPending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignUpInput>({ resolver: zodResolver(signUpSchema) });

  const onSubmit = handleSubmit((data) => {
    setServerError(undefined);
    startTransition(async () => {
      const result = await signUpAction(data);
      if ("error" in result) {
        setServerError(result.error);
      } else {
        const sent = result.emailSent ?? false;
        setEmailSent(sent);
        setSuccess(true);
        setTimeout(
          () =>
            sent
              ? router.push(
                  `/auth/verify-email?email=${encodeURIComponent(data.email)}&pending=true`
                )
              : router.push("/auth/signin"),
          1200
        );
      }
    });
  });

  if (success) {
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <CheckCircle className="text-success size-10" aria-hidden="true" />
        <p className="font-medium">{emailSent ? "Check your inbox" : "Account created!"}</p>
        <p className="text-muted-foreground text-sm">
          {emailSent
            ? "We sent a verification link to your email. Redirecting…"
            : "Your account is ready. Redirecting to sign in…"}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <div className="space-y-1">
        <h1 className="font-serif text-2xl font-semibold tracking-tight">Create account</h1>
        <p className="text-muted-foreground text-sm">Set up your encrypted vault</p>
      </div>

      {serverError && (
        <div
          role="alert"
          className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-sm"
        >
          {serverError}
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="name" className="text-sm font-medium">
          Name
        </label>
        <Input
          id="name"
          type="text"
          autoComplete="name"
          placeholder="Jane Doe"
          aria-describedby={errors.name ? "name-error" : undefined}
          aria-invalid={!!errors.name}
          {...register("name")}
        />
        <FieldError id="name-error" message={errors.name?.message} />
      </div>

      <div className="space-y-1">
        <label htmlFor="email" className="text-sm font-medium">
          Email
        </label>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          aria-describedby={errors.email ? "email-error" : undefined}
          aria-invalid={!!errors.email}
          {...register("email")}
        />
        <FieldError id="email-error" message={errors.email?.message} />
      </div>

      {requireInvite && (
        <div className="space-y-1">
          <label htmlFor="inviteCode" className="text-sm font-medium">
            Invite code
          </label>
          <Input
            id="inviteCode"
            type="text"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={errors.inviteCode ? "invite-hint invite-error" : "invite-hint"}
            aria-invalid={!!errors.inviteCode}
            {...register("inviteCode")}
          />
          <p id="invite-hint" className="text-muted-foreground text-xs">
            This instance is invite-only. Ask the person who runs it for the code.
          </p>
          <FieldError id="invite-error" message={errors.inviteCode?.message} />
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="password" className="text-sm font-medium">
          Password
        </label>
        <div className="relative">
          <Input
            id="password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            className="pr-9"
            aria-describedby="password-hint password-error"
            aria-invalid={!!errors.password}
            {...register("password", { onChange: (e) => setPassword(e.target.value) })}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2.5 -translate-y-1/2"
          >
            {showPassword ? (
              <EyeOff className="size-4" aria-hidden="true" />
            ) : (
              <Eye className="size-4" aria-hidden="true" />
            )}
          </button>
        </div>
        <PasswordStrengthMeter password={password} />
        <p id="password-hint" className="text-muted-foreground text-xs">
          {PASSWORD_HINT}
        </p>
        <FieldError id="password-error" message={errors.password?.message} />
      </div>

      <div className="space-y-1">
        <label htmlFor="confirmPassword" className="text-sm font-medium">
          Confirm password
        </label>
        <Input
          id="confirmPassword"
          type="password"
          autoComplete="new-password"
          aria-describedby={errors.confirmPassword ? "confirm-error" : undefined}
          aria-invalid={!!errors.confirmPassword}
          {...register("confirmPassword")}
        />
        <FieldError id="confirm-error" message={errors.confirmPassword?.message} />
      </div>

      <p className="text-muted-foreground text-xs">
        This is your account password. After signing in you&apos;ll choose a separate master
        password that encrypts your vault.
      </p>
      <WhyTwoPasswords />

      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
        {isPending ? "Creating account…" : "Create account"}
      </Button>

      <p className="text-muted-foreground text-center text-xs">
        By creating an account you agree to the{" "}
        <Link href="/terms" className="text-foreground underline-offset-4 hover:underline">
          Terms
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="text-foreground underline-offset-4 hover:underline">
          Privacy Policy
        </Link>
        .
      </p>

      <p className="text-muted-foreground text-center text-sm">
        Already have an account?{" "}
        <Link
          href="/auth/signin"
          className="text-primary font-medium underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}
