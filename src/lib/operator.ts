// Who runs this KeyCrypt instance, for the privacy policy and terms. Set
// OPERATOR_CONTACT to an email address or an https:// URL, and optionally
// OPERATOR_NAME to the person or organisation; self-hosted instances without a
// contact show a neutral placeholder.

export type OperatorContact =
  | { kind: "email"; value: string; href: string }
  | { kind: "url"; value: string; href: string }
  | { kind: "text"; value: string }
  | { kind: "unset" };

const EMAIL = /^[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[a-z]{2,}$/i;

/** OPERATOR_NAME, trimmed and capped at 100 characters, or null when unset. */
export function operatorName(raw: string | undefined = process.env.OPERATOR_NAME): string | null {
  const value = raw?.trim().slice(0, 100) ?? "";
  return value || null;
}

export function operatorContact(
  raw: string | undefined = process.env.OPERATOR_CONTACT
): OperatorContact {
  const value = raw?.trim().slice(0, 200) ?? "";
  if (!value) return { kind: "unset" };
  if (EMAIL.test(value)) return { kind: "email", value, href: `mailto:${value}` };
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return { kind: "url", value, href: url.href };
  } catch {
    // Not a URL: shown as plain text.
  }
  return { kind: "text", value };
}
