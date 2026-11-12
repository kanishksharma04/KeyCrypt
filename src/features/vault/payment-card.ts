// Payment card helpers (pure, browser-side): the brand is derived from the
// number, numbers are shown masked, and expiry dates are normalised to MM/YY.

export type CardBrand =
  | "Visa"
  | "Mastercard"
  | "American Express"
  | "Discover"
  | "Diners Club"
  | "JCB"
  | "UnionPay"
  | "Maestro"
  | "";

/** The number's digits only. */
export function cardDigits(number: string): string {
  return number.replace(/\D/g, "");
}

const inRange = (digits: string, length: number, lo: number, hi: number) => {
  const prefix = Number(digits.slice(0, length));
  return digits.length >= length && prefix >= lo && prefix <= hi;
};

/** The card network, from the number's leading digits (IIN ranges); "" if unknown. */
export function cardBrand(number: string): CardBrand {
  const d = cardDigits(number);
  if (!d) return "";
  if (/^3[47]/.test(d)) return "American Express";
  if (/^4/.test(d)) return "Visa";
  if (inRange(d, 2, 51, 55) || inRange(d, 4, 2221, 2720)) return "Mastercard";
  if (
    /^6011/.test(d) ||
    /^65/.test(d) ||
    inRange(d, 3, 644, 649) ||
    inRange(d, 6, 622126, 622925)
  ) {
    return "Discover";
  }
  if (inRange(d, 4, 3528, 3589)) return "JCB";
  if (/^3(0[0-5]|[689])/.test(d)) return "Diners Club";
  if (/^62/.test(d)) return "UnionPay";
  if (/^(5018|5020|5038|5893|6304|6759|676[1-3])/.test(d)) return "Maestro";
  return "";
}

/** Luhn checksum (most card numbers pass it); false for fewer than 12 digits. */
export function luhnValid(number: string): boolean {
  const d = cardDigits(number);
  if (d.length < 12 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/** "•••• 4242": only the last four digits (or "" for an empty number). */
export function maskCardNumber(number: string): string {
  const d = cardDigits(number);
  if (!d) return "";
  return `•••• ${d.slice(-4)}`;
}

/** Digits in groups for display: 4-6-5 for American Express, groups of 4 otherwise. */
export function formatCardNumber(number: string): string {
  const d = cardDigits(number);
  if (cardBrand(d) === "American Express") {
    return [d.slice(0, 4), d.slice(4, 10), d.slice(10)].filter(Boolean).join(" ");
  }
  return (d.match(/.{1,4}/g) ?? []).join(" ");
}

/**
 * "MM/YY" from "MM/YY", "MM/YYYY", "M/YY", "MMYY" or "MM-YYYY"; "" for empty
 * input; the trimmed input unchanged if it isn't a date (the form then rejects it).
 */
export function normalizeExpiry(value: string): string {
  const v = value.trim();
  if (!v) return "";
  const m = /^(\d{1,2})\s*[/\-.]?\s*(\d{2}|\d{4})$/.exec(v);
  if (!m) return v;
  const month = Number(m[1]);
  if (month < 1 || month > 12) return v;
  const year = (m[2] ?? "").slice(-2);
  return `${String(month).padStart(2, "0")}/${year}`;
}

/** Whether an "MM/YY" expiry is in the past (a card is valid through its expiry month). */
export function isExpired(expiry: string, now: Date = new Date()): boolean {
  const m = /^(\d{2})\/(\d{2})$/.exec(expiry);
  if (!m) return false;
  const month = Number(m[1]);
  const year = 2000 + Number(m[2]);
  return year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1);
}
