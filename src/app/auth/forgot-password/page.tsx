import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/features/auth/forgot-password-form";
import { PASSWORD_RESET_UNAVAILABLE } from "@/lib/action-errors";
import { emailDeliveryAvailable } from "@/lib/email";

export const metadata: Metadata = { title: "Forgot Password" };

// SMTP settings are read per request, never baked into the build.
export const dynamic = "force-dynamic";

export default function ForgotPasswordPage() {
  if (!emailDeliveryAvailable()) {
    return (
      <div className="space-y-4 text-center">
        <h1 className="font-serif text-2xl font-semibold tracking-tight">
          Password reset isn&apos;t available
        </h1>
        <p className="text-muted-foreground text-sm">{PASSWORD_RESET_UNAVAILABLE}</p>
        <p className="text-muted-foreground text-sm">
          This is your account password. A forgotten vault master password is reset with your
          recovery key on the unlock page, after you sign in.
        </p>
        <Link
          href="/auth/signin"
          className="text-primary text-sm font-medium underline-offset-4 hover:underline"
        >
          Back to sign in
        </Link>
      </div>
    );
  }
  return <ForgotPasswordForm />;
}
