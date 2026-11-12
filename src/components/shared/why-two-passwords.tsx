import { cn } from "@/lib/utils";

// "Why two passwords?" on sign-up, vault setup and unlock. The reasoning (and the
// alternatives that were considered) is in docs/adr/0001-account-and-master-password.md.
// A native <details> disclosure: works without JavaScript and is keyboard accessible.

export function WhyTwoPasswords({ className }: { className?: string }) {
  return (
    <details className={cn("text-muted-foreground text-sm", className)}>
      <summary className="text-foreground hover:text-brand w-fit cursor-pointer font-medium underline-offset-4 hover:underline">
        Why two passwords?
      </summary>
      <div className="mt-2 space-y-2 leading-relaxed">
        <p>
          Your <strong className="text-foreground">account password</strong> signs you in. Our
          server checks it (it stores only a hash), so you can reset it by email if you forget it.
        </p>
        <p>
          Your <strong className="text-foreground">master password</strong> encrypts your vault in
          this browser and is never sent anywhere. We can&apos;t check it or reset it; only your
          recovery key can replace it.
        </p>
        <p>
          Keeping them apart means that nobody who controls our server, and nobody who resets your
          account password, can read your vault. Once you&apos;re in, a passkey (Settings →
          Passkeys) can sign you in and unlock your vault without typing either password.
        </p>
      </div>
    </details>
  );
}
