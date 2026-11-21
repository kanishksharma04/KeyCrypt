// Random passphrases for the master password ("Suggest a passphrase" on vault
// setup): words picked uniformly at random from the EFF large wordlist with
// crypto.getRandomValues, never Math.random. Six words carry about 77.5 bits.

/** Words in a suggested passphrase. */
export const PASSPHRASE_WORDS = 6;
/** Size of the EFF large wordlist. */
export const PASSPHRASE_LIST_SIZE = 7776;
export const PASSPHRASE_SEPARATOR = "-";

/** Bits of entropy in a passphrase of `words` words from the list. */
export function passphraseBits(words: number = PASSPHRASE_WORDS): number {
  return words * Math.log2(PASSPHRASE_LIST_SIZE);
}

/**
 * A uniform random integer in [0, max), by rejection sampling on 32-bit values
 * (no modulo bias). `random` is injectable for tests.
 */
export function uniformIndex(
  max: number,
  random: (buf: Uint32Array<ArrayBuffer>) => void = (buf) => {
    globalThis.crypto.getRandomValues(buf);
  }
): number {
  if (!Number.isInteger(max) || max < 1 || max > 2 ** 32) throw new RangeError("Invalid range");
  const limit = Math.floor(2 ** 32 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    random(buf);
    const value = buf[0] ?? 0;
    if (value < limit) return value % max;
  }
}

/** `words` random words from the EFF large wordlist, joined with "-". */
export async function generatePassphrase(words: number = PASSPHRASE_WORDS): Promise<string> {
  if (!Number.isInteger(words) || words < 4 || words > 12) {
    throw new RangeError("A passphrase has 4 to 12 words");
  }
  const { EFF_LARGE_WORDLIST } = await import("./eff-large-wordlist");
  const picked: string[] = [];
  for (let i = 0; i < words; i++) {
    const word = EFF_LARGE_WORDLIST[uniformIndex(EFF_LARGE_WORDLIST.length)];
    if (word === undefined) throw new Error("Wordlist index out of range");
    picked.push(word);
  }
  return picked.join(PASSPHRASE_SEPARATOR);
}
