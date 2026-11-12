import { describe, expect, it } from "vitest";
import { relyingParty } from "../webauthn";

describe("relyingParty", () => {
  it("uses NEXT_PUBLIC_APP_URL's host as the rpID and its exact origin", () => {
    expect(relyingParty({ NEXT_PUBLIC_APP_URL: "https://vault.example.com/some/path" })).toEqual({
      rpID: "vault.example.com",
      origin: "https://vault.example.com",
      rpName: "KeyCrypt",
    });
    expect(relyingParty({ NEXT_PUBLIC_APP_URL: "http://localhost:3212" })).toMatchObject({
      rpID: "localhost",
      origin: "http://localhost:3212",
    });
  });

  it("falls back to http://localhost:3000", () => {
    expect(relyingParty({})).toMatchObject({ rpID: "localhost", origin: "http://localhost:3000" });
  });
});
