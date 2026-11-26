import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { listSharedVaultsAction } from "@/server/shared-vault-actions";
import { getSharingKeyPairAction } from "@/server/sharing-actions";
import { SharedVaults } from "@/features/vault/shared-vaults-view";

export const metadata: Metadata = { title: "Shared vaults" };

export default async function FamiliesPage() {
  const [vaults, keyPair] = await Promise.all([
    listSharedVaultsAction(),
    getSharingKeyPairAction(),
  ]);
  if ("error" in vaults) redirect("/auth/signin");
  const sharingReady = !!keyPair && !("error" in keyPair) && !!keyPair.signingPublicKey;

  return (
    <div className="mx-auto max-w-[1120px] space-y-6 px-4 py-6 sm:p-7">
      <PageHeader
        heading="Shared vaults"
        subheading="Vaults for your family or team. Everyone in a vault sees its items; editors can change them. Encrypted in each member's browser."
      />
      <SharedVaults vaults={vaults} sharingReady={sharingReady} />
    </div>
  );
}
