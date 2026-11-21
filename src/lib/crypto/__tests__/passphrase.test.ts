import { describe, expect, it } from "vitest";
import { EFF_LARGE_WORDLIST } from "../eff-large-wordlist";
import {
  generatePassphrase,
  passphraseBits,
  PASSPHRASE_LIST_SIZE,
  PASSPHRASE_WORDS,
  uniformIndex,
} from "../passphrase";
import { estimatePasswordStrength, loadPasswordStrengthEstimator } from "..";

describe("EFF large wordlist", () => {
  it("has 7,776 unique lower-case words in the published order", () => {
    expect(EFF_LARGE_WORDLIST).toHaveLength(PASSPHRASE_LIST_SIZE);
    expect(new Set(EFF_LARGE_WORDLIST).size).toBe(PASSPHRASE_LIST_SIZE);
    expect(EFF_LARGE_WORDLIST[0]).toBe("abacus");
    expect(EFF_LARGE_WORDLIST[1]).toBe("abdomen");
    expect(EFF_LARGE_WORDLIST[PASSPHRASE_LIST_SIZE - 1]).toBe("zoom");
    expect(EFF_LARGE_WORDLIST.every((w) => /^[a-z-]{3,9}$/.test(w))).toBe(true);
  });
});

describe("uniformIndex", () => {
  it("rejects values that would bias the low end, then maps the rest", () => {
    // limit = floor(2^32 / 7776) * 7776; anything at or above it is drawn again.
    const limit = Math.floor(2 ** 32 / 7776) * 7776;
    const draws = [2 ** 32 - 1, limit, limit - 1];
    const random = (buf: Uint32Array<ArrayBuffer>) => {
      buf[0] = draws.shift() ?? 0;
    };
    expect(uniformIndex(7776, random)).toBe((limit - 1) % 7776);
    expect(draws).toHaveLength(0);
  });

  it("refuses an invalid range", () => {
    expect(() => uniformIndex(0)).toThrow(RangeError);
    expect(() => uniformIndex(1.5)).toThrow(RangeError);
  });

  it("covers the whole range", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(uniformIndex(6));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("generatePassphrase", () => {
  it("joins six random list words with hyphens", async () => {
    const words = EFF_LARGE_WORDLIST;
    const phrase = await generatePassphrase();
    // Some list words contain a hyphen, so check by reassembling from list words.
    expect(phrase.split("-").length).toBeGreaterThanOrEqual(PASSPHRASE_WORDS);
    expect(phrase).toMatch(/^[a-z-]+$/);
    expect(new RegExp(`^(${words.join("|")})(-(${words.join("|")})){5}$`).test(phrase)).toBe(true);
    expect(await generatePassphrase()).not.toBe(phrase);
  });

  it("supports 4 to 12 words and refuses others", async () => {
    expect((await generatePassphrase(5)).length).toBeGreaterThan(10);
    await expect(generatePassphrase(3)).rejects.toThrow(RangeError);
    await expect(generatePassphrase(13)).rejects.toThrow(RangeError);
  });

  it("has about 77.5 bits for six words and is rated Strong", async () => {
    expect(passphraseBits()).toBeCloseTo(77.55, 1);
    await loadPasswordStrengthEstimator();
    for (let i = 0; i < 20; i++) {
      expect(estimatePasswordStrength(await generatePassphrase()).level).toBe(3);
    }
  });
});
