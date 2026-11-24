"use client";

import { useEffect, useState } from "react";
import { sharingKeyFingerprint } from "@/lib/crypto";
import { cn } from "@/lib/utils";

/**
 * A user's sharing fingerprint (SHA-256 of the encryption public key and, when
 * there is one, the signing public key; 16 groups of 4 hex digits), for
 * comparing out of band: the server hands out public keys, so only a matching
 * fingerprint shows it handed out the right ones.
 */
export function KeyFingerprint({
  publicKey,
  signingPublicKey,
  label,
  className,
}: {
  publicKey: string;
  signingPublicKey?: string | null;
  label: string;
  className?: string;
}) {
  const keys = `${publicKey}|${signingPublicKey ?? ""}`;
  const [fingerprint, setFingerprint] = useState<{ keys: string; value: string } | null>(null);

  useEffect(() => {
    let active = true;
    void sharingKeyFingerprint(publicKey, signingPublicKey ?? undefined).then((value) => {
      if (active) setFingerprint({ keys, value });
    });
    return () => {
      active = false;
    };
  }, [publicKey, signingPublicKey, keys]);

  const value = fingerprint?.keys === keys ? fingerprint.value : null;
  return (
    <p
      role="note"
      aria-label={label}
      className={cn(
        "bg-secondary grid grid-cols-4 gap-x-3 gap-y-1 rounded-[10px] border px-3.5 py-3 font-mono text-[13px] tracking-wide sm:grid-cols-8",
        className
      )}
    >
      {value
        ? value.split(" ").map((group, i) => <span key={i}>{group}</span>)
        : "Computing fingerprint…"}
    </p>
  );
}
