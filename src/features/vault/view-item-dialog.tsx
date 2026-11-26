"use client";

import { useState } from "react";
import { ArrowUpRight, Copy, Eye, EyeOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { CopyButton } from "@/components/shared/copy-button";
import type { DecryptedVaultItem, PasswordHistoryEntry } from "@/types/vault";
import { TYPE_META, copyToClipboard } from "./vault-item-meta";
import { cn } from "@/lib/utils";
import { loginTotpParams, TotpCode } from "./totp-code";
import { cardDigits, formatCardNumber, isExpired, maskCardNumber } from "./payment-card";
import { formatAddress } from "./identity";

// ─── ViewItemDialog ───────────────────────────────────────────────────────────
// The design's detail panel: a 420px sheet sliding in from the right, with each
// field in its own box.

const FIELD_BOX =
  "bg-secondary flex min-h-[44px] items-center gap-2 rounded-[10px] border py-1.5 pr-2 pl-3.5";
const FIELD_ICON_BUTTON = "text-faint hover:text-foreground [&_svg]:size-[15px]";

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-faint mb-1.5 text-xs font-semibold">{children}</p>;
}

function RevealField({
  label,
  value,
  masked,
  display,
  multiline = false,
}: {
  label: string;
  value: string;
  /** Shown while hidden instead of dots (e.g. "•••• 4242" for a card number). */
  masked?: string;
  /** Shown when revealed instead of the raw value (the copy button still copies `value`). */
  display?: string;
  /** Keep line breaks when revealed (an SSH private key). */
  multiline?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div className={cn(FIELD_BOX, multiline && revealed && "items-start")}>
        <p
          className={cn(
            "flex-1 font-mono text-sm tracking-[0.02em] break-all",
            multiline && revealed && "max-h-60 overflow-y-auto text-xs whitespace-pre-wrap"
          )}
        >
          {value ? (revealed ? (display ?? value) : (masked ?? "•".repeat(12))) : "—"}
        </p>
        {value && (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              className={FIELD_ICON_BUTTON}
              onClick={() => setRevealed((r) => !r)}
              title={revealed ? "Hide" : "Reveal"}
            >
              {revealed ? (
                <EyeOff strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <Eye strokeWidth={1.6} aria-hidden="true" />
              )}
            </Button>
            <CopyButton
              value={value}
              label={label}
              size="icon-sm"
              resetMs={1500}
              className={FIELD_ICON_BUTTON}
            />
          </>
        )}
      </div>
    </div>
  );
}

function TextField({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div className={FIELD_BOX}>
        <p className={cn("flex-1 text-sm break-all", mono && "font-mono")}>{value || "—"}</p>
        {value && (
          <CopyButton
            value={value}
            label={label}
            size="icon-sm"
            resetMs={1500}
            className={FIELD_ICON_BUTTON}
          />
        )}
      </div>
    </div>
  );
}

/** Multi-line text (a secure note's content, or any item's notes) with a copy button. */
function LongTextField({
  label,
  value,
  tall = false,
}: {
  label: string;
  value: string;
  tall?: boolean;
}) {
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div className="bg-secondary relative rounded-[10px] border px-3.5 py-3">
        <pre
          className={cn(
            "text-muted-foreground overflow-y-auto pr-8 font-sans text-[13.5px] leading-[1.6] wrap-break-word whitespace-pre-wrap",
            tall ? "max-h-80" : "max-h-[140px]"
          )}
        >
          {value || "—"}
        </pre>
        {value && (
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn("absolute top-2 right-2", FIELD_ICON_BUTTON)}
            onClick={() => void copyToClipboard(value)}
            title={`Copy ${label.toLowerCase()}`}
          >
            <Copy strokeWidth={1.6} aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );
}

const HISTORY_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Earlier passwords of a login, newest first, each with its own reveal and copy. */
function PasswordHistory({ entries }: { entries: PasswordHistoryEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <section aria-label="Password history" className="space-y-3 border-t pt-4">
      <p className="text-sm font-semibold">Password history</p>
      {entries.map((entry, i) => (
        <RevealField
          key={`${entry.changedAt}-${i}`}
          label={`Used until ${HISTORY_DATE.format(new Date(entry.changedAt))}`}
          value={entry.password}
        />
      ))}
    </section>
  );
}

/** The item's notes, if it has any (secure notes show theirs as content instead). */
function notesOf(item: DecryptedVaultItem): string {
  return item.type === "SECURE_NOTE" ? "" : item.secret.notes;
}

function ItemFields({ item }: { item: DecryptedVaultItem }) {
  if (item.type === "LOGIN") {
    const totp = loginTotpParams(item.secret.totp);
    // Only web links are opened (imported items can hold any string here).
    const webUrl = /^https?:\/\//i.test(item.secret.url) ? item.secret.url : "";
    return (
      <>
        <TextField label="Username" value={item.secret.username} />
        <RevealField label="Password" value={item.secret.password} />
        {totp && <TotpCode params={totp} label="Authenticator code" />}
        {webUrl ? (
          <a
            href={webUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand flex w-fit max-w-full items-center gap-2 rounded text-[13.5px] font-medium underline-offset-4 hover:underline"
            title={webUrl}
          >
            Open website
            <ArrowUpRight className="size-[13px] shrink-0" strokeWidth={1.6} aria-hidden="true" />
          </a>
        ) : (
          item.secret.url && <TextField label="Website" value={item.secret.url} />
        )}
        <PasswordHistory entries={item.secret.passwordHistory ?? []} />
      </>
    );
  }

  if (item.type === "SECURE_NOTE") {
    return <LongTextField label="Content" value={item.secret.content} tall />;
  }

  if (item.type === "API_KEY") {
    return (
      <>
        <RevealField label="API Key" value={item.secret.key} />
        {item.secret.description && (
          <TextField label="Description" value={item.secret.description} />
        )}
      </>
    );
  }

  if (item.type === "WIFI_PASSWORD") {
    return (
      <>
        {item.secret.ssid && <TextField label="Network (SSID)" value={item.secret.ssid} />}
        <RevealField label="Password" value={item.secret.password} />
        <TextField label="Security" value={item.secret.securityType} />
      </>
    );
  }

  if (item.type === "SSH_KEY") {
    const s = item.secret;
    return (
      <>
        {s.publicKey && <LongTextField label="Public key" value={s.publicKey} />}
        {s.fingerprint && <TextField label="Fingerprint" value={s.fingerprint} mono />}
        <RevealField label="Private key" value={s.privateKey} multiline />
        {s.passphrase && <RevealField label="Passphrase" value={s.passphrase} />}
      </>
    );
  }

  if (item.type === "PAYMENT_CARD") {
    const s = item.secret;
    const expired = isExpired(s.expiry);
    return (
      <>
        {s.cardholder && <TextField label="Cardholder" value={s.cardholder} />}
        <RevealField
          label="Card number"
          value={cardDigits(s.number)}
          masked={maskCardNumber(s.number)}
          display={formatCardNumber(s.number)}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField label={expired ? "Expiry (expired)" : "Expiry"} value={s.expiry} mono />
          <RevealField label="CVV" value={s.cvv} masked={s.cvv ? "•••" : undefined} />
        </div>
        {s.brand && <TextField label="Brand" value={s.brand} />}
      </>
    );
  }

  if (item.type === "IDENTITY") {
    const s = item.secret;
    const address = formatAddress(s);
    return (
      <>
        {s.fullName && <TextField label="Full name" value={s.fullName} />}
        {s.email && <TextField label="Email" value={s.email} />}
        {s.phone && <TextField label="Phone" value={s.phone} />}
        {address && <LongTextField label="Address" value={address} />}
        {!s.fullName && !s.email && !s.phone && !address && (
          <p className="text-muted-foreground text-sm">No details saved.</p>
        )}
      </>
    );
  }

  return (
    <>
      <TotpCode params={item.secret} label="Authenticator code" />
      {item.secret.issuer && <TextField label="Issuer" value={item.secret.issuer} />}
      {item.secret.account && <TextField label="Account" value={item.secret.account} />}
      <RevealField label="Secret key" value={item.secret.secret} />
    </>
  );
}

function ViewItemContent({
  item,
  notice,
  onEdit,
  onShare,
  onDelete,
}: {
  item: DecryptedVaultItem;
  notice?: React.ReactNode;
  onEdit?: () => void;
  onShare?: () => void;
  onDelete?: () => void;
}) {
  const notes = notesOf(item);
  const { Icon, iconBg, iconColor, label } = TYPE_META[item.type];

  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b px-5 py-5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className={cn(
              "flex size-[34px] shrink-0 items-center justify-center rounded-[9px]",
              iconBg
            )}
          >
            <Icon className={cn("size-4", iconColor)} strokeWidth={1.6} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <DialogTitle className="truncate text-[15.5px] leading-snug font-semibold">
              {item.name}
            </DialogTitle>
            <DialogDescription className="text-faint text-xs">{label}</DialogDescription>
          </div>
        </div>
        <DialogClose
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-faint hover:text-foreground size-8 shrink-0 rounded-lg"
            />
          }
        >
          <X className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
          <span className="sr-only">Close</span>
        </DialogClose>
      </div>

      <div className="flex flex-col gap-5 p-5 sm:p-6">
        {notice && (
          <p className="bg-secondary text-muted-foreground rounded-[10px] border px-3.5 py-2.5 text-[13px]">
            {notice}
          </p>
        )}
        <ItemFields item={item} />
        {notes && <LongTextField label="Notes" value={notes} />}

        {(onEdit || onShare || onDelete) && (
          <div className="flex gap-2.5 border-t pt-4">
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="bg-secondary hover:border-ring/40 flex-1 rounded-[10px] border p-[11px] text-[13.5px] font-semibold transition-colors"
              >
                Edit
              </button>
            )}
            {onShare && (
              <button
                type="button"
                onClick={onShare}
                className="bg-secondary hover:border-ring/40 flex-1 rounded-[10px] border p-[11px] text-[13.5px] font-semibold transition-colors"
              >
                Share
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={onDelete}
                className="text-destructive hover:bg-destructive/10 flex-1 rounded-[10px] border p-[11px] text-[13.5px] font-semibold transition-colors"
              >
                Move to Trash
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export function ViewItemDialog({
  item,
  notice,
  onOpenChange,
  onEdit,
  onShare,
  onDelete,
}: {
  item: DecryptedVaultItem | null;
  /** A line above the fields (e.g. who shared a read-only item). */
  notice?: React.ReactNode;
  onOpenChange: (open: boolean) => void;
  /** Shows an "Edit" button at the bottom of the panel. */
  onEdit?: (item: DecryptedVaultItem) => void;
  /** Shows a "Share" button at the bottom of the panel. */
  onShare?: (item: DecryptedVaultItem) => void;
  /** Shows a "Move to Trash" button at the bottom of the panel. */
  onDelete?: (item: DecryptedVaultItem) => void;
}) {
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "bg-card top-0 right-0 left-auto block h-dvh w-full max-w-[min(420px,100%)] translate-x-0 translate-y-0 gap-0 overflow-y-auto rounded-none border-l p-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] ring-0 sm:max-w-[420px]",
          "shadow-[-30px_0_60px_-30px_rgb(0_0_0/0.5)] duration-300",
          "data-open:slide-in-from-right data-closed:slide-out-to-right data-closed:zoom-out-100 data-open:zoom-in-100"
        )}
      >
        {item && (
          <ViewItemContent
            item={item}
            notice={notice}
            onEdit={onEdit && (() => onEdit(item))}
            onShare={onShare && (() => onShare(item))}
            onDelete={onDelete && (() => onDelete(item))}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
