// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WhyTwoPasswords } from "../why-two-passwords";

afterEach(cleanup);

describe("WhyTwoPasswords", () => {
  it("starts collapsed and opens to explain both passwords", async () => {
    const { container } = render(<WhyTwoPasswords />);
    const details = container.querySelector("details");
    expect(details?.open).toBe(false);

    await userEvent.setup().click(screen.getByText("Why two passwords?"));
    expect(details?.open).toBe(true);
    const text = details?.textContent ?? "";
    expect(text).toMatch(/account password.+signs you in/i);
    expect(text).toMatch(/master password.+never sent anywhere/i);
    expect(text).toMatch(/only your\s+recovery key can replace it/i);
  });
});
