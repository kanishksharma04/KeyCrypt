import { describe, expect, it } from "vitest";
import {
  fromBase64,
  parseSshPublicKey,
  SshKeyFormatError,
  sshKeyFingerprint,
  sshPublicKeyFromPrivateKey,
  toBase64,
} from "../index";

// Vectors from `ssh-keygen -t ed25519|rsa` and `ssh-keygen -lf key.pub -E sha256`
// (throwaway keys; only their public halves are kept here).
const ED25519 = {
  pub: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHsWSZklbBUMUnxGPjDjMlwUAH4sX1kffb1/9Y5fv0bJ test@keycrypt",
  fingerprint: "SHA256:BZs87rCBW24P5wETnuzfGAve7N+V4TxbUAU9Ler+f4U",
};
const RSA = {
  pub: "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDb2bHclXjZJM21mKWk8q+KuXsQuRdTzWbuKIvHm8Qj+72bkAeIkzI5FGc8yVVn27OMP9rroketMuDI//N+HWQGlyQxETJC2ORluCbWeGUWcT0Ke6kGi3Yxn9HDsd6TlUfbJqGziEq8llo4nk3PpN1uc411DE+P2pueQ+ZN6fYxD92Bd1Qp8ZQd1zO99GAin6OOFzpFl9edmVMT3jngJ4m1YgGb+NqnUmBNZ0Oq7GRiawrlEaEbIjIdgVPBRCOvDghWtYjcqyK4IpOYnHkUKcn9yOjWRRbDZ3TLM7IjaonNz1HE/SQe9FnDO1V9D323ATPlYOzoY7GPt4A1IiFeVPqH rsa@keycrypt",
  fingerprint: "SHA256:MeXFGpXuGlV3YRYxOuQJH3tS7Mj9OfNff98L47zg3zw",
};

/** SSH wire string: uint32 length + bytes. */
function sshString(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, bytes.length);
  out.set(bytes, 4);
  return out;
}
const text = (s: string) => new TextEncoder().encode(s);

/**
 * An openssh-key-v1 container holding `publicBlob`, built here rather than
 * committing a real private key. The private section is filler: only the
 * (always unencrypted) header is read.
 */
function opensshPrivateKey(publicBlob: Uint8Array, cipher = "none", kdf = "none"): string {
  return pem(
    concat(
      text("openssh-key-v1\0"),
      sshString(text(cipher)),
      sshString(text(kdf)),
      sshString(kdf === "none" ? new Uint8Array() : new Uint8Array(24)),
      new Uint8Array([0, 0, 0, 1]),
      sshString(publicBlob),
      sshString(new Uint8Array(64))
    )
  );
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    all.set(p, offset);
    offset += p.length;
  }
  return all;
}

function pem(bytes: Uint8Array<ArrayBuffer>): string {
  const b64 = toBase64(bytes).replace(/.{70}/g, "$&\n");
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${b64}\n-----END OPENSSH PRIVATE KEY-----\n`;
}

/** A public key line "<type> <base64 blob>" with the blob built from raw fields. */
const keyLine = (type: string, ...fields: Uint8Array[]) =>
  `${type} ${toBase64(concat(sshString(text(type)), ...fields.map(sshString)))}`;

const blobOf = (pub: string) => fromBase64(pub.split(" ")[1]!);

describe("sshKeyFingerprint", () => {
  it("matches ssh-keygen for ed25519 and RSA keys", async () => {
    expect(await sshKeyFingerprint(ED25519.pub)).toBe(ED25519.fingerprint);
    expect(await sshKeyFingerprint(RSA.pub)).toBe(RSA.fingerprint);
  });

  it("ignores the comment and surrounding whitespace", async () => {
    const [type, b64] = ED25519.pub.split(" ");
    expect(await sshKeyFingerprint(`  ${type} ${b64}\n`)).toBe(ED25519.fingerprint);
  });

  it("rejects text that isn't a public key", async () => {
    for (const bad of [
      "",
      "hello world",
      "ssh-ed25519 not-base64!",
      // The blob says ssh-rsa, the line says ssh-ed25519.
      `ssh-ed25519 ${RSA.pub.split(" ")[1]}`,
      // Truncated blob.
      `ssh-ed25519 ${ED25519.pub.split(" ")[1]!.slice(0, 20)}`,
    ]) {
      await expect(sshKeyFingerprint(bad)).rejects.toBeInstanceOf(SshKeyFormatError);
    }
  });

  it("rejects malformed key blobs", async () => {
    const key32 = new Uint8Array(32).fill(7);
    // Sanity check: the hand-built blob is accepted when well formed.
    expect(parseSshPublicKey(keyLine("ssh-ed25519", key32)).type).toBe("ssh-ed25519");
    for (const bad of [
      // The line type is known but the blob's type isn't.
      `ssh-ed25519 ${toBase64(concat(sshString(text("ssh-foo")), sshString(key32)))}`,
      // An empty field.
      keyLine("ssh-rsa", text("e"), new Uint8Array()),
      // An ed25519 key that isn't 32 bytes.
      keyLine("ssh-ed25519", new Uint8Array(31)),
      // Trailing bytes after the last field.
      `ssh-ed25519 ${toBase64(concat(sshString(text("ssh-ed25519")), sshString(key32), new Uint8Array([0])))}`,
    ]) {
      await expect(sshKeyFingerprint(bad)).rejects.toBeInstanceOf(SshKeyFormatError);
    }
  });

  it("parseSshPublicKey returns the type and comment", () => {
    expect(parseSshPublicKey(ED25519.pub)).toMatchObject({
      type: "ssh-ed25519",
      comment: "test@keycrypt",
    });
  });
});

describe("sshPublicKeyFromPrivateKey", () => {
  it("reads the public key from an OpenSSH private key", async () => {
    const pem = opensshPrivateKey(blobOf(ED25519.pub));
    const pub = sshPublicKeyFromPrivateKey(pem);
    expect(pub).toBe(ED25519.pub.split(" ").slice(0, 2).join(" "));
    expect(await sshKeyFingerprint(pub!)).toBe(ED25519.fingerprint);
  });

  it("works for passphrase-protected keys (the header isn't encrypted)", () => {
    const pem = opensshPrivateKey(blobOf(RSA.pub), "aes256-ctr", "bcrypt");
    expect(sshPublicKeyFromPrivateKey(pem)).toBe(RSA.pub.split(" ").slice(0, 2).join(" "));
  });

  it("returns null for other formats and damaged keys", () => {
    expect(sshPublicKeyFromPrivateKey("")).toBeNull();
    expect(
      sshPublicKeyFromPrivateKey(
        "-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----"
      )
    ).toBeNull();
    expect(
      sshPublicKeyFromPrivateKey(
        "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----"
      )
    ).toBeNull();
    // A public key cut short inside the header.
    const cut = blobOf(ED25519.pub).slice(0, 30);
    expect(sshPublicKeyFromPrivateKey(opensshPrivateKey(cut))).toBeNull();
  });

  it("reads a key between other text, and handles adversarial input in linear time", () => {
    const pem = opensshPrivateKey(blobOf(ED25519.pub));
    const expected = ED25519.pub.split(" ").slice(0, 2).join(" ");
    expect(sshPublicKeyFromPrivateKey(`notes before\n${pem}\nnotes after`)).toBe(expected);
    // An END marker before the BEGIN marker doesn't count.
    expect(sshPublicKeyFromPrivateKey("-----END OPENSSH PRIVATE KEY-----\n")).toBeNull();

    // The old regex took seconds on these (one scan to the end per BEGIN marker).
    const begin = "-----BEGIN OPENSSH PRIVATE KEY-----";
    for (const input of [
      begin.repeat(20_000),
      begin + " ".repeat(1_000_000),
      `${begin}\n`.repeat(20_000),
    ]) {
      const started = performance.now();
      expect(sshPublicKeyFromPrivateKey(input)).toBeNull();
      expect(performance.now() - started).toBeLessThan(250);
    }
  });

  it("returns null when the header ends early or holds no keys", () => {
    const header = concat(
      text("openssh-key-v1\0"),
      sshString(text("none")),
      sshString(text("none")),
      sshString(new Uint8Array())
    );
    // Cut off before the key count.
    expect(sshPublicKeyFromPrivateKey(pem(concat(header, new Uint8Array([0, 0]))))).toBeNull();
    // A key count of zero.
    expect(
      sshPublicKeyFromPrivateKey(
        pem(concat(header, new Uint8Array(4), sshString(blobOf(ED25519.pub))))
      )
    ).toBeNull();
  });
});
