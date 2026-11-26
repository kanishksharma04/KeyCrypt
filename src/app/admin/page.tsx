import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { isAdminAction } from "@/server/admin-actions";
import { AdminConsole } from "@/features/admin/admin-console";

export const metadata: Metadata = { title: "Admin" };

/**
 * Operator page: accounts and configuration health. Only for ADMIN_EMAILS;
 * everyone else gets a 404. The data loads after a password confirmation.
 */
export default async function AdminPage() {
  const session = await auth();
  if (!session) redirect("/auth/signin?callbackUrl=/admin");
  if (!(await isAdminAction())) notFound();

  return (
    <main className="mx-auto max-w-[1000px] space-y-6 px-4 py-8 sm:px-7">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-semibold tracking-tight">Admin</h1>
          <p className="text-muted-foreground text-sm">
            Accounts and configuration for this KeyCrypt server. Vault contents are end-to-end
            encrypted and never shown here.
          </p>
        </div>
        <Link href="/vault" className="text-sm underline underline-offset-4">
          Back to the vault
        </Link>
      </div>
      <AdminConsole currentUserId={session.user.id} />
    </main>
  );
}
