import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUDIT_RETENTION_DEFAULT_DAYS } from "@/lib/audit-retention";
import { TRASH_RETENTION_DAYS } from "@/lib/trash-retention";
import PrivacyPage from "../privacy/page";
import TermsPage from "../terms/page";

/** The page as plain text, the way a reader sees it. */
function text(element: React.ReactElement): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;|[“”]/g, '"')
    .replace(/’/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

const threatModel = readFileSync(resolve(__dirname, "../../../docs/threat-model.md"), "utf8");

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/privacy agrees with docs/threat-model.md", () => {
  const page = text(<PrivacyPage />);

  it("lists what the server never receives", () => {
    for (const s of ["master password", "vault key", "recovery key", "decrypted data"]) {
      expect(page).toContain(s);
    }
    expect(threatModel).toMatch(
      /\*\*Never\*\*: the master password, the vault key, the recovery key/
    );
  });

  it("lists what the server stores", () => {
    for (const s of [
      "email address and name",
      "Argon2id hash of your account password",
      "ciphertext",
      "each item's type",
      "favourite",
      "which folder it is in",
      "created and last updated",
      "how many items you have and roughly how large each one is",
      "IP address",
      "browser",
      "Rate-limit keys",
    ]) {
      expect(page).toContain(s);
    }
  });

  it("states the same activity-log retention as the code and the threat model", () => {
    expect(page).toContain(`kept for ${AUDIT_RETENTION_DEFAULT_DAYS} days`);
    expect(threatModel).toContain(
      `kept for **${AUDIT_RETENTION_DEFAULT_DAYS} days** by default (\`AUDIT_RETENTION_DAYS\``
    );
  });

  it("states every retention period", () => {
    for (const s of [
      "How long it's kept",
      "until you delete them or delete your account",
      `Items in Trash: deleted permanently ${TRASH_RETENTION_DAYS} days after`,
      "address-verification links work for 24 hours",
      "password-reset and email-change links for 1 hour",
      "Sign-in sessions: at most 7 days",
      "a confirmation of your account password lasts 5 minutes",
      "a passkey sign-in challenge 5 minutes",
      "rate-limit counters at most an hour",
      "Hosting logs and backups",
      `The activity log (with IP addresses and browsers): ${AUDIT_RETENTION_DEFAULT_DAYS} days`,
    ]) {
      expect(page).toContain(s);
    }
  });

  it("covers the opt-in HIBP check, no analytics or ads, and account deletion", () => {
    expect(page).toContain("opt-in");
    expect(page).toContain("first 5 characters of the hash");
    expect(threatModel).toContain("first 5 hex characters");
    expect(page).toContain("no analytics, no advertising");
    expect(page).toContain("delete your account");
    expect(page).toContain("can't be undone");
  });
});

describe("/privacy follows the instance's settings", () => {
  it("shows AUDIT_RETENTION_DAYS wherever it states the activity-log retention", () => {
    vi.stubEnv("AUDIT_RETENTION_DAYS", "30");
    const page = text(<PrivacyPage />);
    expect(page).toContain("kept for 30 days");
    expect(page).toContain("The activity log (with IP addresses and browsers): 30 days");
    expect(page).not.toContain(`${AUDIT_RETENTION_DEFAULT_DAYS} days`);
  });

  it("names the operator and their contact in its own section", () => {
    vi.stubEnv("OPERATOR_NAME", "Jane Doe");
    vi.stubEnv("OPERATOR_CONTACT", "privacy@example.com");
    expect(text(<PrivacyPage />)).toContain(
      "Who runs this instance This KeyCrypt instance is run by Jane Doe ( privacy@example.com ) , who is responsible for the data it stores"
    );
  });
});

describe("/privacy covers the browser extension", () => {
  const page = text(<PrivacyPage />);
  const listing = readFileSync(resolve(__dirname, "../../../extension/STORE_LISTING.md"), "utf8");

  it("says what it handles and keeps, as the store listing does", () => {
    expect(page).toContain("Browser extension");
    expect(page).toContain("sends this server only ciphertext");
    expect(page).toContain("stores one thing on your device: the address of the KeyCrypt server");
    expect(page).toContain("for up to 5 minutes");
    expect(page).toContain("off by default");
    expect(listing).toContain("up to 5 minutes");
    expect(listing).toContain("https://keycrypt-woad.vercel.app/privacy");
  });
});

describe("/terms", () => {
  it("says the service is provided as is under the MIT license", () => {
    const page = text(<TermsPage />);
    expect(page).toContain("MIT license");
    expect(page).toContain('"as is"');
    expect(page).toContain("without warranty of any kind");
  });

  it("makes the user responsible for the master password and recovery key", () => {
    const page = text(<TermsPage />);
    expect(page).toContain(
      "If you lose both your master password and your recovery key, your vault can't be decrypted or recovered by anyone."
    );
  });
});

describe("operator contact on both pages", () => {
  it("shows a neutral placeholder without OPERATOR_CONTACT", () => {
    vi.stubEnv("OPERATOR_CONTACT", "");
    for (const Page of [PrivacyPage, TermsPage]) {
      expect(text(<Page />)).toContain("the operator of this KeyCrypt instance");
    }
  });

  it("links the configured contact", () => {
    vi.stubEnv("OPERATOR_CONTACT", "privacy@example.com");
    for (const Page of [PrivacyPage, TermsPage]) {
      expect(renderToStaticMarkup(<Page />)).toContain('href="mailto:privacy@example.com"');
    }
  });

  it("names the operator before the contact when OPERATOR_NAME is set", () => {
    vi.stubEnv("OPERATOR_NAME", "Jane Doe");
    vi.stubEnv("OPERATOR_CONTACT", "privacy@example.com");
    expect(text(<TermsPage />)).toContain("run by Jane Doe ( privacy@example.com )");
  });

  it("ignores OPERATOR_NAME without a contact, so there is always a way to reach someone", () => {
    vi.stubEnv("OPERATOR_NAME", "Jane Doe");
    vi.stubEnv("OPERATOR_CONTACT", "");
    const page = text(<TermsPage />);
    expect(page).not.toContain("Jane Doe");
    expect(page).toContain("the operator of this KeyCrypt instance");
  });
});
