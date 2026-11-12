import type { IdentitySecret } from "@/types/vault";

// Identity helpers (pure).

/** The address as lines: street lines, "City Region Postcode", country. "" if empty. */
export function formatAddress(
  s: Pick<IdentitySecret, "address1" | "address2" | "city" | "region" | "postalCode" | "country">
): string {
  const locality = [s.city, [s.region, s.postalCode].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return [s.address1, s.address2, locality, s.country]
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}
