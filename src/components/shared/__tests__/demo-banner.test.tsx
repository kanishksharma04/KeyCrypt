import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_BANNER_TEXT } from "@/lib/demo";
import { DemoBanner } from "../demo-banner";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("DemoBanner", () => {
  it("warns against storing real passwords when DEMO_MODE is on", () => {
    vi.stubEnv("DEMO_MODE", "1");
    const html = renderToStaticMarkup(<DemoBanner />);
    expect(html).toContain('role="note"');
    expect(html).toContain("This is a demo instance.");
    expect(DEMO_BANNER_TEXT).toBe(
      "This is a demo instance. Don't store real passwords; data may be deleted at any time."
    );
  });

  it("renders nothing otherwise", () => {
    vi.stubEnv("DEMO_MODE", "");
    expect(renderToStaticMarkup(<DemoBanner />)).toBe("");
  });
});
