import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FEEDBACK_URL } from "@/lib/project-links";
import { Colophon } from "../colophon";

describe("landing page footer", () => {
  it("links 'Send feedback' to the project's GitHub Discussions", () => {
    const html = renderToStaticMarkup(<Colophon />);
    expect(FEEDBACK_URL).toBe("https://github.com/kanishksharma04/KeyCrypt/discussions");
    expect(html).toMatch(
      new RegExp(`<a href="${FEEDBACK_URL}"[^>]*rel="noopener noreferrer"[^>]*>Send feedback</a>`)
    );
  });
});
