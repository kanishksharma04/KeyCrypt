import { z } from "zod";
import { estimatePasswordStrength, loadPasswordStrengthEstimator } from "@/lib/crypto";

// One rule for every password a person chooses: the account password (sign-up,
// reset) and the master password (setup, change, recovery). Length plus a
// strength estimate, not character classes: "Password123!" has every class
// and is among the first guesses any cracker tries, while a long passphrase of
// random words is strong without a symbol.
//
// The check waits for zxcvbn (loadPasswordStrengthEstimator). If it can't load,
// estimatePasswordStrength falls back to the character-class estimate. Because
// it is async, parse these schemas with parseAsync / safeParseAsync (the
// react-hook-form resolver already does).

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
/** estimatePasswordStrength level required: 3 = "Strong" (zxcvbn score 4, about 10^10+ guesses). */
export const REQUIRED_STRENGTH_LEVEL = 3;

export const WEAK_PASSWORD_MESSAGE =
  "Too easy to guess. Try a longer passphrase, such as four or five random words.";

/** The hint shown under every password-choosing field. */
export const PASSWORD_HINT =
  "At least 12 characters and rated Strong. A passphrase of four or five random words works well.";

/** Whether `password` is rated Strong. Waits for zxcvbn; uses the fallback estimate if it can't load. */
export async function isStrongPassword(password: string): Promise<boolean> {
  try {
    await loadPasswordStrengthEstimator();
  } catch {
    // estimatePasswordStrength falls back to the character-class estimate.
  }
  return estimatePasswordStrength(password).level >= REQUIRED_STRENGTH_LEVEL;
}

export const strongPasswordRules = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `At least ${MIN_PASSWORD_LENGTH} characters`)
  .max(MAX_PASSWORD_LENGTH, `Maximum ${MAX_PASSWORD_LENGTH} characters`)
  .refine(isStrongPassword, { message: WEAK_PASSWORD_MESSAGE });
