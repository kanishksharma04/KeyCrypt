import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { getSharingKeyPairAction, listSharedWithMeAction } from "@/server/sharing-actions";
import { SharedWithMe } from "@/features/vault/shared-with-me";

export const metadata: Metadata = { title: "Shared with me" };

export default async function SharedWithMePage() {
  const [rows, keyPair] = await Promise.all([listSharedWithMeAction(), getSharingKeyPairAction()]);
  if ("error" in rows || (keyPair && "error" in keyPair)) redirect("/auth/signin");

  return (
    <div className="mx-auto max-w-[1120px] space-y-6 px-4 py-6 sm:p-7">
      <PageHeader
        heading="Shared with me"
        subheading="Read-only items other KeyCrypt users have shared with you, decrypted in this browser."
      />
      <SharedWithMe rows={rows} keyPair={keyPair} />
    </div>
  );
}
