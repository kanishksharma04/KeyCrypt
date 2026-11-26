"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, Share, X } from "lucide-react";
import { Button } from "@/components/ui/button";

// Phones: offer to install KeyCrypt to the home screen (it's a PWA with a
// read-only offline copy). Chrome and Android browsers fire
// `beforeinstallprompt`; iOS Safari has no prompt, so it gets the steps.
// Hidden once installed, on larger screens, and after "Not now".

const DISMISSED_KEY = "keycrypt:install-prompt-dismissed";

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};

/** What the browser allows: "hidden", "ios" (show steps) or "prompt" (wait for the event). */
function snapshot(): "hidden" | "ios" | "prompt" {
  try {
    if (window.localStorage.getItem(DISMISSED_KEY)) return "hidden";
  } catch {
    // no storage: still offer it
  }
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  if (standalone) return "hidden";
  const ua = navigator.userAgent;
  const iosSafari = /iPhone|iPad|iPod/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return iosSafari ? "ios" : "prompt";
}

export function InstallPrompt() {
  const mode = useSyncExternalStore(subscribe, snapshot, () => "hidden" as const);
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault(); // show our own banner instead of the browser's mini-infobar
      setEvent(e as InstallEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // only for this page then
    }
  }

  if (dismissed || mode === "hidden" || (mode === "prompt" && !event)) return null;

  return (
    <aside
      aria-label="Install KeyCrypt"
      className="bg-card mx-4 mt-4 flex items-start gap-3 rounded-xl border p-3 shadow-xs sm:hidden"
    >
      {mode === "ios" ? (
        <Share className="text-brand mt-0.5 size-5 shrink-0" aria-hidden="true" />
      ) : (
        <Download className="text-brand mt-0.5 size-5 shrink-0" aria-hidden="true" />
      )}
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">Install KeyCrypt on this phone</p>
        <p className="text-muted-foreground">
          {mode === "ios"
            ? "Tap Share, then “Add to Home Screen”. It opens full screen and keeps a read-only offline copy."
            : "It opens full screen from your home screen and keeps a read-only offline copy."}
        </p>
        {event && (
          <Button
            size="sm"
            className="mt-2"
            onClick={async () => {
              await event.prompt();
              const { outcome } = await event.userChoice;
              if (outcome === "accepted") dismiss();
              setEvent(null);
            }}
          >
            Install
          </Button>
        )}
      </div>
      <Button variant="ghost" size="icon-sm" onClick={dismiss} aria-label="Not now">
        <X className="size-4" aria-hidden="true" />
      </Button>
    </aside>
  );
}
