"use client";

import { useEffect } from "react";

/**
 * Registers public/sw.js?v=<build id> (production only): caches the app shell
 * and the /offline page so an installed app can open the read-only offline
 * vault. The build id versions the worker's caches.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    // The build id names the worker's caches (public/sw.js), and a new script URL
    // per build makes the browser install the new worker, which drops old caches.
    const version = encodeURIComponent(process.env.KEYCRYPT_BUILD_ID ?? "dev");
    navigator.serviceWorker.register(`/sw.js?v=${version}`, { scope: "/" }).catch(() => {
      // Not fatal: the app works online without it.
    });
  }, []);
  return null;
}
