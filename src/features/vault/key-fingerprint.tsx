"use client";

import { useEffect, useState } from "react";
import { sharingKeyFingerprint } from "@/lib/crypto";
import { cn } from "@/lib/utils";

/**
 * A sharing public key's fingerprint (SHA-256, 16 groups of 4 hex digits), for
 * comparing out of band: the server hands out public keys, so only a matching
 * fingerprint shows it handed out the right one.
 */
export function KeyFingerprint({
  publicKey,
  label,
  className,
}: {
  publicKey: string;
  label: string;
  className?: string;
}) {
  const [fingerprint, setFingerprint] = useState<{ key: string; value: string } | null>(null);

  useEffect(() => {
    let active = true;
    void sharingKeyFingerprint(publicKey).then((value) => {
      if (active) setFingerprint({ key: publicKey, value });
    });
    return () => {
      active = false;
    };
  }, [publicKey]);

  const value = fingerprint?.key === publicKey ? fingerprint.value : null;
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
