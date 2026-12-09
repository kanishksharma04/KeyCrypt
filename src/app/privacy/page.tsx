import type { Metadata } from "next";
import Link from "next/link";
import { auditRetentionDays } from "@/lib/audit-retention";
import { SESSION_MAX_AGE_S } from "@/lib/auth.config";
import { REAUTH_TTL_MS } from "@/lib/reauth";
import { TOKEN_EXPIRY_MINUTES } from "@/lib/tokens";
import { TRASH_RETENTION_DAYS } from "@/lib/trash-retention";
import { CHALLENGE_TTL_MS } from "@/lib/webauthn";
import { LegalPage, LegalSection, OperatorContactText } from "@/features/legal/legal-page";

// Keep in step with docs/threat-model.md ("What the server sees"), README's
// security table and the landing page's "What the server can see" note. Every
// retention period comes from the constant or setting the code uses.

/** "5 minutes", "1 hour", "24 hours", "7 days" (whole days only from 2 days up). */
function duration(minutes: number): string {
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes > 60 * 24 && minutes % (60 * 24) === 0) return plural(minutes / (60 * 24), "day");
  if (minutes % 60 === 0) return plural(minutes / 60, "hour");
  return plural(minutes, "minute");
}

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What KeyCrypt stores, what it never sees, and how to delete your account.",
};

export default function PrivacyPage() {
  const auditDays = auditRetentionDays();
  return (
    <LegalPage
      label="Privacy"
      title="Privacy policy"
      updated="9 December 2026"
      intro={
        <p>
          KeyCrypt is a zero-knowledge password manager: your vault is encrypted and decrypted in
          your browser, and the server stores it only as ciphertext. This page lists everything the
          server stores or sees, what it never receives, and how long it keeps each thing.
        </p>
      }
    >
      <LegalSection n="01" title="Who runs this instance">
        <p>
          This KeyCrypt instance is run by <OperatorContactText />, who is responsible for the data
          it stores and is the person to contact about it.
        </p>
      </LegalSection>

      <LegalSection n="02" title="What the server never receives">
        <ul>
          <li>
            Your <strong>master password</strong>. It never leaves your browser, not even hashed.
          </li>
          <li>
            Your <strong>vault key</strong> and your <strong>recovery key</strong>.
          </li>
          <li>
            Your <strong>decrypted data</strong>: item names, usernames, passwords, URLs, notes, API
            keys, Wi-Fi passwords, authenticator (TOTP) secrets, SSH keys, payment card numbers and
            CVVs, identity details, folder names and the contents of items shared with you or by
            you. All of these are encrypted in your browser with AES-256-GCM before they are
            uploaded.
          </li>
        </ul>
      </LegalSection>

      <LegalSection n="03" title="What the server stores">
        <ul>
          <li>
            <strong>Your account:</strong> your email address and name, and an Argon2id hash of your
            account password. The account password itself reaches the server only while you sign up,
            sign in, reset it or confirm it, and is not stored.
          </li>
          <li>
            <strong>Your vault, as ciphertext:</strong> the encrypted contents and names of your
            items and folders with their random IVs, plus the vault&apos;s salt, key-derivation
            settings, wrapped vault key (a second copy if you created a recovery key), a
            verification blob, and an encrypted record of your items (the vault manifest) with a
            counter of how many times you&apos;ve changed them.
          </li>
          <li>
            <strong>Plain-text metadata:</strong> each item&apos;s type (for example &ldquo;a
            login&rdquo; or &ldquo;a payment card&rdquo;), whether it is a favourite, which folder
            it is in (not the folder&apos;s name), when it was created and last updated, and when it
            was moved to Trash. From the ciphertext the server can also tell how many items you have
            and roughly how large each one is.
          </li>
          <li>
            <strong>Two-factor sign-in</strong> (if you turn it on): your authenticator secret,
            encrypted with a key the server holds, and hashes of your backup codes.
          </li>
          <li>
            <strong>Passkeys</strong> (if you add any): each passkey&apos;s public key, its name and
            when it was added and last used. The private key never leaves your device. If you let a
            passkey unlock your vault, we also store a copy of your vault key encrypted with a key
            only that passkey can produce.
          </li>
          <li>
            <strong>Sharing</strong> (if you turn it on): your sharing and signing public keys, and
            your private keys encrypted with your vault key. For each item you share, or that is
            shared with you: who shared it with whom, the item&apos;s type and when, plus an
            encrypted copy only the recipient can open and the sender&apos;s signature. For shared
            vaults: who is in each vault and their role, and the vault&apos;s items as ciphertext
            only its members can open. Anyone signed in to KeyCrypt can find out whether an email
            belongs to an account with sharing turned on.
          </li>
          <li>
            <strong>An activity log</strong> of account events (for example sign-ins, item changes,
            exports) with the time, your <strong>IP address</strong> and your{" "}
            <strong>browser</strong> (user agent), the item type when an item is created and the
            format of an export. It is kept for <strong>{auditDays} days</strong> and you can see it
            under Settings → Recent activity.
          </li>
          <li>
            <strong>Rate-limit keys:</strong> IP addresses, email addresses and account ids are used
            to count sign-in, sign-up, password-reset and confirmation attempts, and are kept only
            for the length of each limit&apos;s window (at most an hour).
          </li>
          <li>
            <strong>Sessions and logs:</strong> a session cookie while you are signed in, normal
            request logs kept by the hosting infrastructure, and one line per failed server request
            (the route, an error name and a message with emails, tokens and ciphertext redacted;
            never request bodies, cookies or form data).
          </li>
        </ul>
      </LegalSection>

      <LegalSection n="04" title="How long it's kept">
        <ul>
          <li>
            <strong>Your account and your vault</strong> (email address, name, password hash,
            two-factor and passkey records, sharing keys, encrypted items and folders and their
            metadata): until you delete them or delete your account.
          </li>
          <li>
            <strong>Items in Trash:</strong> deleted permanently{" "}
            <strong>{TRASH_RETENTION_DAYS} days</strong> after you move them there, or straight away
            if you choose &ldquo;Delete forever&rdquo;.
          </li>
          <li>
            <strong>Shared items and shared vaults:</strong> until the sender revokes the share or
            the recipient removes it, until a vault&apos;s owner removes a member or deletes the
            vault, or until either account is deleted.
          </li>
          <li>
            <strong>The activity log</strong> (with IP addresses and browsers):{" "}
            <strong>{auditDays} days</strong>, then deleted by a daily clean-up.
          </li>
          <li>
            <strong>Email links:</strong> address-verification links work for{" "}
            {duration(TOKEN_EXPIRY_MINUTES.verify)}, password-reset and email-change links for{" "}
            {duration(TOKEN_EXPIRY_MINUTES.reset)}. Each is deleted when it is used, when a new one
            is sent, or with your account.
          </li>
          <li>
            <strong>Sign-in sessions:</strong> at most {duration(SESSION_MAX_AGE_S / 60)}, and ended
            sooner when you sign out or sign out of all devices.
          </li>
          <li>
            <strong>Short-lived records:</strong> a confirmation of your account password lasts{" "}
            {duration(REAUTH_TTL_MS / 60_000)}; a passkey sign-in challenge{" "}
            {duration(CHALLENGE_TTL_MS / 60_000)}; rate-limit counters at most an hour.
          </li>
          <li>
            <strong>Hosting logs and backups:</strong> request logs are kept by the hosting
            infrastructure for its own retention period, and database backups until the operator
            replaces them; your vault stays encrypted in both.
          </li>
          <li>
            <strong>On your device:</strong> the encrypted offline copy until you sign out there,
            and the browser extension&apos;s unlocked key only in memory, until it locks.
          </li>
        </ul>
      </LegalSection>

      <LegalSection n="05" title="Breached-password check">
        <p>
          The &ldquo;Check for breached passwords&rdquo; button in vault health is{" "}
          <strong>opt-in</strong>. When you use it, your browser asks{" "}
          <a
            href="https://haveibeenpwned.com/Passwords"
            className="text-foreground underline underline-offset-4"
          >
            Have I Been Pwned
          </a>{" "}
          directly, using k-anonymity: each password is hashed with SHA-1 in your browser and only
          the first 5 characters of the hash are sent. Have I Been Pwned sees those prefixes and
          your IP address; your passwords and their full hashes never leave your browser, and
          KeyCrypt&apos;s server is not involved.
        </p>
      </LegalSection>

      <LegalSection n="06" title="No analytics, no ads">
        <p>
          If you use KeyCrypt as an installed app, your browser keeps an <strong>encrypted</strong>{" "}
          copy of your vault on your device so it can be read offline; it holds no keys or decrypted
          data and is removed when you sign out. KeyCrypt has no analytics, no advertising and no
          third-party trackers, and it doesn&apos;t sell or share your data. The only cookies are
          the ones needed to keep you signed in and to confirm sensitive actions. Your theme choice
          is stored in your browser. Errors that happen in your browser are never reported anywhere,
          since they could contain decrypted data. Emails (address verification and password resets)
          are sent through the operator&apos;s email provider, which sees your email address. The
          operator can also see your account&apos;s email, name and sign-up date on the admin page,
          and can disable your account; they can&apos;t see your vault.
        </p>
      </LegalSection>

      <LegalSection n="07" title="Browser extension">
        <p>
          The KeyCrypt browser extension (Chrome, Edge and Firefox) follows the same rules. It
          unlocks your vault <strong>on your device</strong>: your master password, vault key and
          decrypted logins never leave your browser, and the extension sends this server only
          ciphertext, using your existing KeyCrypt session. The unlocked key is kept in memory only
          and dropped when the time you chose runs out, when you lock it or sign out, or when the
          browser closes. The extension stores one thing on your device: the address of the KeyCrypt
          server you chose. With &ldquo;Offer to save new logins&rdquo; turned on (it is off by
          default), a login you submit on a website is held in the extension&apos;s memory for up to
          5 minutes until you save it (encrypted on your device) or dismiss it. The extension has no
          analytics and talks to no server but the KeyCrypt server you chose.
        </p>
      </LegalSection>

      <LegalSection n="08" title="Exporting and deleting your data">
        <p>
          You can export your vault at any time from Settings → Export, as an encrypted file or a
          plain CSV. You can <strong>delete your account</strong> from Settings: this immediately
          and permanently deletes your account, your vault and folders, items you shared or were
          shared with you, your activity log and any pending email links. It can&apos;t be undone.
          Database backups kept by the operator may still contain your data until they are replaced;
          your vault stays encrypted in them.
        </p>
      </LegalSection>

      <LegalSection n="09" title="Contact and changes">
        <p>
          Questions about your data go to <OperatorContactText />. Security issues can be reported
          as described in the{" "}
          <a
            href="https://github.com/kanishksharma04/KeyCrypt/blob/main/SECURITY.md"
            className="text-foreground underline underline-offset-4"
          >
            security policy
          </a>
          . If this policy changes, the date above changes with it. The technical details are in the{" "}
          <a
            href="https://github.com/kanishksharma04/KeyCrypt/blob/main/docs/threat-model.md"
            className="text-foreground underline underline-offset-4"
          >
            threat model
          </a>
          ; see also the <Link href="/terms">terms of use</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
