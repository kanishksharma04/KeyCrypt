import { describe, expect, it } from "vitest";
import {
  cardBrand,
  formatCardNumber,
  isExpired,
  luhnValid,
  maskCardNumber,
  normalizeExpiry,
} from "../payment-card";

// Test card numbers published by the networks / payment processors.
const CARDS: Array<[string, ReturnType<typeof cardBrand>]> = [
  ["4242 4242 4242 4242", "Visa"],
  ["4000056655665556", "Visa"],
  ["5555 5555 5555 4444", "Mastercard"],
  ["2223003122003222", "Mastercard"],
  ["3782 822463 10005", "American Express"],
  ["371449635398431", "American Express"],
  ["6011111111111117", "Discover"],
  ["6445644564456445", "Discover"],
  ["3056930009020004", "Diners Club"],
  ["36227206271667", "Diners Club"],
  ["3566002020360505", "JCB"],
  ["6200000000000005", "UnionPay"],
  ["6759649826438453", "Maestro"],
];

describe("cardBrand", () => {
  it.each(CARDS)("%s is %s", (number, brand) => {
    expect(cardBrand(number)).toBe(brand);
  });

  it("is empty for unknown or missing numbers", () => {
    expect(cardBrand("")).toBe("");
    expect(cardBrand("1234 5678")).toBe("");
    expect(cardBrand("not a number")).toBe("");
  });
});

describe("luhnValid", () => {
  it("accepts the test numbers and rejects a changed digit", () => {
    for (const [number] of CARDS) expect(luhnValid(number)).toBe(true);
    expect(luhnValid("4242 4242 4242 4241")).toBe(false);
    expect(luhnValid("4242")).toBe(false);
  });
});

describe("display", () => {
  it("masks all but the last four digits", () => {
    expect(maskCardNumber("4242 4242 4242 4242")).toBe("•••• 4242");
    expect(maskCardNumber("")).toBe("");
  });

  it("groups digits (4-6-5 for American Express)", () => {
    expect(formatCardNumber("4242424242424242")).toBe("4242 4242 4242 4242");
    expect(formatCardNumber("378282246310005")).toBe("3782 822463 10005");
  });
});

describe("expiry", () => {
  it("normalises common spellings to MM/YY", () => {
    expect(normalizeExpiry("4/29")).toBe("04/29");
    expect(normalizeExpiry("04/2029")).toBe("04/29");
    expect(normalizeExpiry("0429")).toBe("04/29");
    expect(normalizeExpiry(" 12-2031 ")).toBe("12/31");
    expect(normalizeExpiry("")).toBe("");
    expect(normalizeExpiry("13/29")).toBe("13/29"); // left for the form to reject
    expect(normalizeExpiry("soon")).toBe("soon");
  });

  it("knows when a card has expired (valid through its expiry month)", () => {
    const now = new Date(2026, 10, 12); // November 2026
    expect(isExpired("10/26", now)).toBe(true);
    expect(isExpired("11/26", now)).toBe(false);
    expect(isExpired("01/27", now)).toBe(false);
    expect(isExpired("", now)).toBe(false);
  });
});
