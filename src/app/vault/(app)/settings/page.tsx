import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/shared/sign-out-button";
import { ChangeMasterPasswordForm } from "@/features/vault/change-master-password-form";
import { SignOutAllDevicesButton } from "@/features/vault/sign-out-all-devices-button";
import { ExportVault } from "@/features/vault/export-vault";
import { RecoveryKitSettings } from "@/features/vault/recovery-kit-settings";
import { RotateVaultKeySettings } from "@/features/vault/rotate-vault-key-settings";
import { db } from "@/lib/db";
import { getRecentActivityAction } from "@/server/activity-actions";
import { RecentActivity } from "@/features/vault/recent-activity";
import { getTwoFactorStatusAction } from "@/server/two-factor-actions";
import { TwoFactorSettings } from "@/features/vault/two-factor-settings";
import { DeleteAccount } from "@/features/vault/delete-account";
import { ImportVault } from "@/features/vault/import-vault";
import { listPasskeysAction } from "@/server/passkey-actions";
import { getVaultUnlockKeysAction } from "@/server/vault-unlock-key-actions";
import { PasskeySettings } from "@/features/vault/passkey-settings";
import { getSharingKeyPairAction } from "@/server/sharing-actions";
import { SharingSettings } from "@/features/vault/sharing-settings";
import { isAdminAction } from "@/server/admin-actions";
import Link from "next/link";
import { FEEDBACK_URL } from "@/lib/project-links";
import { ChangeEmailForm } from "@/features/vault/change-email-form";
import { auditRetentionDays } from "@/lib/audit-retention";

export default async function SettingsPage() {
  const session = await auth();
  if (!session) redirect("/auth/signin");

  const activity = await getRecentActivityAction();
  const twoFactor = await getTwoFactorStatusAction();
  const passkeys = await listPasskeysAction();
  const unlockKeys = await getVaultUnlockKeysAction();
  const sharingKey = await getSharingKeyPairAction();
  const isAdmin = await isAdminAction();
  const vaultMeta = await db.vaultMeta.findUnique({
    where: { userId: session.user.id },
    select: { recoveryCreatedAt: true },
  });

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-10">
      <h1 className="mb-8 font-serif text-3xl font-semibold tracking-tight">Settings</h1>

      {/* Account info */}
      <section aria-labelledby="account-heading" className="mb-10">
        <h2 id="account-heading" className="mb-1 text-base font-semibold">
          Account
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Signed in as <strong>{session.user.email}</strong>
          {session.user.name ? ` (${session.user.name})` : ""}
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <ChangeEmailForm currentEmail={session.user.email ?? ""} />
        </div>
      </section>

      {/* Change master password */}
      <section aria-labelledby="cmp-heading" className="mb-10">
        <h2 id="cmp-heading" className="mb-1 text-base font-semibold">
          Master password
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Changing your master password re-wraps your vault key in the browser; your items are not
          touched and the vault key itself stays the same. The server never sees your passwords.
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <ChangeMasterPasswordForm />
        </div>
      </section>

      {/* Two-factor sign-in */}
      <section aria-labelledby="two-factor-heading" className="mb-10">
        <h2 id="two-factor-heading" className="mb-1 text-base font-semibold">
          Two-factor sign-in
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Ask for a code from your authenticator app whenever you sign in. This protects your
          account; your vault stays encrypted with your master password either way.
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <TwoFactorSettings
            {...("error" in twoFactor
              ? { enabled: false, backupCodesLeft: 0, available: false }
              : twoFactor)}
          />
        </div>
      </section>

      {/* Passkeys */}
      <section aria-labelledby="passkeys-heading" className="mb-10">
        <h2 id="passkeys-heading" className="mb-1 text-base font-semibold">
          Passkeys
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Sign in with your device&apos;s fingerprint, face or PIN instead of your account password.
          A passkey signs you in to your account. To skip the master password too, choose &ldquo;Use
          to unlock vault&rdquo; (needs a passkey with PRF support); your master password always
          keeps working.
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <PasskeySettings
            passkeys={"error" in passkeys ? [] : passkeys}
            unlockIds={"error" in unlockKeys ? [] : unlockKeys.map((k) => k.credentialId)}
          />
        </div>
      </section>

      {/* Recovery kit */}
      <section aria-labelledby="recovery-heading" className="mb-10">
        <h2 id="recovery-heading" className="mb-1 text-base font-semibold">
          Recovery kit
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          A recovery key lets you unlock your vault and set a new master password if you forget it.
          Store it offline; anyone with it and access to your account can open your vault.
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <RecoveryKitSettings
            recoveryCreatedAt={vaultMeta?.recoveryCreatedAt?.toISOString() ?? null}
          />
        </div>
      </section>

      {/* Vault key rotation */}
      <section aria-labelledby="vault-key-heading" className="mb-10">
        <h2 id="vault-key-heading" className="mb-1 text-base font-semibold">
          Vault key
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Rotate the key that encrypts your vault, for example if you think an old recovery key, a
          device or a backup of your encrypted vault was exposed. Changing your master password
          doesn&apos;t change this key.
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <RotateVaultKeySettings />
        </div>
      </section>

      {/* Sharing */}
      <section aria-labelledby="sharing-heading" className="mb-10">
        <h2 id="sharing-heading" className="mb-1 text-base font-semibold">
          Sharing
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Share an item read-only with another KeyCrypt user from its detail panel. Items are
          encrypted in your browser for the recipient&apos;s key; the server can&apos;t read them.
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <SharingSettings
            publicKey={sharingKey && !("error" in sharingKey) ? sharingKey.publicKey : null}
            signingPublicKey={
              sharingKey && !("error" in sharingKey) ? sharingKey.signingPublicKey : null
            }
          />
        </div>
      </section>

      {/* Export */}
      <section aria-labelledby="export-heading" className="mb-10">
        <h2 id="export-heading" className="mb-1 text-base font-semibold">
          Export
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Download a copy of your vault. The file is built in this browser; nothing decrypted is
          sent to the server.
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <ExportVault />
        </div>
      </section>

      {/* Import */}
      <section aria-labelledby="import-heading" className="mb-10">
        <h2 id="import-heading" className="mb-1 text-base font-semibold">
          Import
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Bring your passwords over from another password manager or browser.
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <ImportVault />
        </div>
      </section>

      {/* Recent activity */}
      <section aria-labelledby="activity-heading" className="mb-10">
        <h2 id="activity-heading" className="mb-1 text-base font-semibold">
          Recent activity
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          The last 50 security events on your account, with the IP address and browser they came
          from. Entries are kept for {auditRetentionDays()} days.
        </p>
        <div className="bg-card rounded-xl border px-4 py-2 shadow-xs">
          <RecentActivity entries={"error" in activity ? [] : activity} />
        </div>
      </section>

      {isAdmin && (
        <section aria-labelledby="operator-heading" className="mb-10">
          <h2 id="operator-heading" className="mb-1 text-base font-semibold">
            Operator
          </h2>
          <p className="text-muted-foreground mb-2 text-sm">
            You run this KeyCrypt server. See accounts and configuration health, and disable
            accounts.
          </p>
          <Link href="/admin" className="text-sm font-medium underline underline-offset-4">
            Open the admin page
          </Link>
        </section>
      )}

      {/* Feedback */}
      <section aria-labelledby="feedback-heading" className="mb-10">
        <h2 id="feedback-heading" className="mb-1 text-base font-semibold">
          Feedback
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Questions, ideas or something that didn&apos;t work? Tell us in the project&apos;s public
          discussions on GitHub. KeyCrypt has no telemetry, so this is how we hear from you. Report
          security issues privately instead (see the security policy).
        </p>
        <div className="bg-card rounded-xl border p-4 shadow-xs">
          <a
            href={FEEDBACK_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary text-sm font-medium underline-offset-4 hover:underline"
          >
            Send feedback
          </a>
        </div>
      </section>

      {/* Sign out */}
      <section aria-labelledby="signout-heading">
        <h2 id="signout-heading" className="mb-1 text-base font-semibold">
          Sign out
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Sign out of this browser, or end every session on every device (for example after using a
          shared computer or losing a device).
        </p>
        <div className="bg-card flex flex-wrap gap-3 rounded-xl border p-4 shadow-xs">
          <SignOutButton
            display="icon-label"
            variant="destructive"
            label="Sign out of this device"
          />
          <SignOutAllDevicesButton />
        </div>
      </section>

      {/* Danger zone */}
      <section aria-labelledby="delete-account-heading" className="mt-10">
        <h2 id="delete-account-heading" className="text-destructive mb-1 text-base font-semibold">
          Danger zone
        </h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Delete your account and everything stored with it.
        </p>
        <div className="border-destructive/40 bg-card rounded-xl border p-4 shadow-xs">
          <DeleteAccount email={session.user.email ?? ""} />
        </div>
      </section>
    </div>
  );
}
