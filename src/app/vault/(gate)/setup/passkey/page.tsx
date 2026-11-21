import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { PasskeyOnboardingStep } from "@/features/vault/passkey-onboarding";

export const metadata: Metadata = { title: "Add a passkey" };

// The last vault-setup step (after the recovery kit). Its own route because
// /vault/setup redirects once a vault exists, and the passkey actions refresh
// the current route.
export default async function VaultSetupPasskeyPage() {
  const session = await auth();
  if (!session) redirect("/auth/signin");
  const vault = await db.vaultMeta.findUnique({
    where: { userId: session.user.id },
    select: { id: true },
  });
  if (!vault) redirect("/vault/setup");
  return <PasskeyOnboardingStep userId={session.user.id} />;
}
