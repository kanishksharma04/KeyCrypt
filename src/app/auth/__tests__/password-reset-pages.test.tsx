// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// The sign-in and forgot-password pages on servers with and without email delivery.

const mocks = vi.hoisted(() => ({ emailDeliveryAvailable: vi.fn() }));
vi.mock("@/lib/email", () => ({ emailDeliveryAvailable: mocks.emailDeliveryAvailable }));
vi.mock("@/server/auth-actions", () => ({ forgotPasswordAction: vi.fn() }));
vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/server/passkey-actions", () => ({ startPasskeySignInAction: vi.fn() }));
vi.mock("@/features/vault/clear-offline-vault", () => ({ ClearOfflineVault: () => null }));

import ForgotPasswordPage from "../forgot-password/page";
import SignInPage from "../signin/page";
import { PASSWORD_RESET_UNAVAILABLE } from "@/lib/action-errors";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

async function renderSignIn() {
  render(await SignInPage({ searchParams: Promise.resolve({}) }));
}

describe("password reset pages", () => {
  it("offer the reset form and link when the server can send email", async () => {
    mocks.emailDeliveryAvailable.mockReturnValue(true);
    await renderSignIn();
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe(
      "/auth/forgot-password"
    );
    cleanup();

    render(ForgotPasswordPage());
    expect(screen.getByRole("button", { name: "Send reset link" })).toBeTruthy();
  });

  it("hide the link and explain why when the server can't send email", async () => {
    mocks.emailDeliveryAvailable.mockReturnValue(false);
    await renderSignIn();
    expect(screen.queryByRole("link", { name: "Forgot password?" })).toBeNull();
    // Signing in itself is unaffected.
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    cleanup();

    render(ForgotPasswordPage());
    expect(screen.getByRole("heading", { name: "Password reset isn't available" })).toBeTruthy();
    expect(screen.getByText(PASSWORD_RESET_UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("link", { name: "Back to sign in" }).getAttribute("href")).toBe(
      "/auth/signin"
    );
  });
});
