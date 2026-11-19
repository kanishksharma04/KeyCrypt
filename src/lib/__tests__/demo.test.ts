import { describe, expect, it } from "vitest";
import { isDemoMode } from "../demo";
import { operatorName } from "../operator";

describe("isDemoMode (DEMO_MODE)", () => {
  it("is on for 1 or true", () => {
    expect(isDemoMode({ DEMO_MODE: "1" })).toBe(true);
    expect(isDemoMode({ DEMO_MODE: " TRUE " })).toBe(true);
  });

  it("is off when unset, empty, 0 or false", () => {
    expect(isDemoMode({})).toBe(false);
    expect(isDemoMode({ DEMO_MODE: "" })).toBe(false);
    expect(isDemoMode({ DEMO_MODE: "0" })).toBe(false);
    expect(isDemoMode({ DEMO_MODE: "false" })).toBe(false);
  });
});

describe("operatorName (OPERATOR_NAME)", () => {
  it("is trimmed, capped at 100 characters, and null when unset", () => {
    expect(operatorName(undefined)).toBeNull();
    expect(operatorName("   ")).toBeNull();
    expect(operatorName("  Jane Doe ")).toBe("Jane Doe");
    expect(operatorName("x".repeat(150))).toHaveLength(100);
  });
});
