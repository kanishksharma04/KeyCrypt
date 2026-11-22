import type { Metadata } from "next";
import { ConfirmEmailChange } from "@/features/auth/confirm-email-change";
import { EMAIL_CHANGE_LINK_INVALID } from "@/lib/action-errors";

export const metadata: Metadata = { title: "Confirm new email" };

export default async function ChangeEmailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const userId = one(params.uid);
  const email = one(params.email);
  const token = one(params.token);
  if (!userId || !email || !token) {
    return (
      <p role="alert" className="text-sm">
        {EMAIL_CHANGE_LINK_INVALID}
      </p>
    );
  }
  return <ConfirmEmailChange userId={userId} email={email} token={token} />;
}
