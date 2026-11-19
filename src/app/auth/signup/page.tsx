import type { Metadata } from "next";
import Link from "next/link";
import { SignUpForm } from "@/features/auth/sign-up-form";
import { signupMode, SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";

export const metadata: Metadata = { title: "Create Account" };

// SIGNUPS is read per request (src/lib/signups.ts), never baked into the build.
export const dynamic = "force-dynamic";

export default function SignUpPage() {
  const mode = signupMode();
  if (mode === "closed") {
    return (
      <div className="space-y-4 text-center">
        <h1 className="font-serif text-2xl font-semibold tracking-tight">
          {SIGNUPS_CLOSED_MESSAGE}
        </h1>
        <p className="text-muted-foreground text-sm">
          New accounts can&apos;t be created here. If you already have an account, sign in.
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
  return <SignUpForm requireInvite={mode === "invite"} />;
}
