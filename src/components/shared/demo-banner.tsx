import { TriangleAlert } from "lucide-react";
import { DEMO_BANNER_TEXT, isDemoMode } from "@/lib/demo";

/** Site-wide notice on demo instances (DEMO_MODE=1). Renders nothing otherwise. */
export function DemoBanner() {
  if (!isDemoMode()) return null;
  return (
    <div
      role="note"
      aria-label="Demo instance"
      className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-50"
    >
      <p className="mx-auto flex max-w-3xl items-center justify-center gap-2">
        <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
        <span>{DEMO_BANNER_TEXT}</span>
      </p>
    </div>
  );
}
