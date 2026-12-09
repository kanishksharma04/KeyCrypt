import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { headingId, Markdown, parseBlocks, resolvePostLink } from "../markdown";

const html = (source: string) => renderToStaticMarkup(<Markdown source={source} />);

describe("resolvePostLink", () => {
  it("sends repository files to GitHub and other posts to /blog", () => {
    expect(resolvePostLink("../threat-model.md")).toBe(
      "https://github.com/kanishksharma04/KeyCrypt/blob/main/docs/threat-model.md"
    );
    expect(resolvePostLink("../../SECURITY.md")).toBe(
      "https://github.com/kanishksharma04/KeyCrypt/blob/main/SECURITY.md"
    );
    expect(resolvePostLink("../threat-model.md#attacks-not-covered")).toBe(
      "https://github.com/kanishksharma04/KeyCrypt/blob/main/docs/threat-model.md#attacks-not-covered"
    );
    expect(resolvePostLink("./how-to-check-a-keycrypt-deployment.md")).toBe(
      "/blog/how-to-check-a-keycrypt-deployment"
    );
    expect(resolvePostLink("https://www.sigstore.dev/")).toBe("https://www.sigstore.dev/");
    expect(resolvePostLink("#what-you-need")).toBe("#what-you-need");
  });

  it("drops other schemes", () => {
    expect(resolvePostLink("javascript:alert(1)")).toBeNull();
    expect(resolvePostLink("JavaScript:alert(1)")).toBeNull();
    expect(resolvePostLink("data:text/html,x")).toBeNull();
    expect(resolvePostLink("//evil.example/x")).toBeNull();
  });
});

describe("Markdown", () => {
  it("renders headings with ids, paragraphs and inline formatting", () => {
    expect(headingId("1. Ask the deployment what it is")).toBe("1-ask-the-deployment-what-it-is");
    expect(html("## What `it` proves\n\nSome **bold**, _italic_ and `code`\nacross lines.")).toBe(
      '<h2 id="what-it-proves">What <code>it</code> proves</h2>' +
        "<p>Some <strong>bold</strong>, <em>italic</em> and <code>code</code> across lines.</p>"
    );
  });

  it("keeps snake_case words and code contents literal", () => {
    expect(html("Set AUDIT_RETENTION_DAYS and `**not bold**`.")).toBe(
      "<p>Set AUDIT_RETENTION_DAYS and <code>**not bold**</code>.</p>"
    );
  });

  it("renders lists with continuation lines, quotes and code blocks", () => {
    const source = [
      "1. First step, which",
      "   goes on here.",
      "2. Second step.",
      "",
      "- a bullet",
      "",
      "> A quote",
      "> continues.",
      "",
      "```bash",
      "echo <not html> && cd KeyCrypt",
      "```",
    ].join("\n");
    expect(html(source)).toBe(
      "<ol><li>First step, which goes on here.</li><li>Second step.</li></ol>" +
        "<ul><li>a bullet</li></ul>" +
        "<blockquote><p>A quote continues.</p></blockquote>" +
        '<pre data-lang="bash"><code>echo &lt;not html&gt; &amp;&amp; cd KeyCrypt</code></pre>'
    );
  });

  it("never turns text into markup", () => {
    const out = html('<script>alert(1)</script> <img src=x onerror="alert(1)">');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;script&gt;");
  });

  it("renders unsafe links as plain text", () => {
    expect(html("[click](javascript:alert(1))")).toBe("<p><span>click</span>)</p>");
    expect(html("[GitHub](https://github.com)")).toBe(
      '<p><a href="https://github.com">GitHub</a></p>'
    );
  });

  it("splits blocks without merging a heading into a paragraph", () => {
    expect(parseBlocks("Text\n## Heading\nMore").map((b) => b.kind)).toEqual([
      "paragraph",
      "heading",
      "paragraph",
    ]);
  });
});
