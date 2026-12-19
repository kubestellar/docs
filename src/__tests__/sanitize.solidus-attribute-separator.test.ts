import { describe, it, expect } from "vitest";
import { sanitizeHtmlForMdx } from "../lib/sanitizeHtml";

/**
 * Regression: the navigational-attribute scheme check in
 * src/lib/sanitizeHtml.ts only recognized an attribute name preceded by
 * WHITESPACE (`(\s(?:href|...)=...)`), but HTML also treats a solidus (`/`)
 * as an attribute separator inside a tag, so `<a/href="javascript:...">`
 * was a well-formed anchor whose href the sanitizer never touched. A jsdom
 * parse of the surviving output read the href back as `javascript:alert(1)`.
 * See kubestellar/docs#8101 (the fourth bypass of this defense, after
 * #7256, #7580 and #8058 — each prior fix hardened one side of the same
 * two-level replace while the separator side stayed whitespace-only).
 */
describe("sanitizeHtmlForMdx — solidus-separated attribute separator", () => {
  it("neutralizes a javascript: href written as <a/href=...>", () => {
    const result = sanitizeHtmlForMdx('<a/href="javascript:alert(1)">x</a>');
    expect(result.toLowerCase()).not.toContain("javascript:");
    expect(result).toContain(">x</a>");
  });

  it("neutralizes a data: href written as <a/href=...>", () => {
    const result = sanitizeHtmlForMdx('<a/href="data:text/html,x">x</a>');
    expect(result.toLowerCase()).not.toContain("data:");
  });

  it("neutralizes a vbscript: href written as <a/href=...>", () => {
    const result = sanitizeHtmlForMdx('<a/href="vbscript:x">x</a>');
    expect(result.toLowerCase()).not.toContain("vbscript:");
  });

  it("neutralizes a javascript: form action written as <form/action=...>", () => {
    const result = sanitizeHtmlForMdx(
      '<form/action="javascript:alert(1)"><input type=submit></form>'
    );
    expect(result.toLowerCase()).not.toContain("javascript:");
  });

  it("neutralizes an entity-encoded scheme behind a solidus separator", () => {
    const result = sanitizeHtmlForMdx(
      '<a/href="&#106;avascript:alert(1)">x</a>'
    );
    expect(result.toLowerCase()).not.toContain("javascript:");
  });

  it("preserves a safe https href written with a solidus separator unchanged", () => {
    expect(sanitizeHtmlForMdx('<a/href="https://example.com/path">x</a>')).toBe(
      '<a/href="https://example.com/path">x</a>'
    );
  });

  it("preserves a safe solidus-separated form action unchanged", () => {
    expect(
      sanitizeHtmlForMdx('<form/action="/submit"><input type=submit></form>')
    ).toBe('<form/action="/submit"><input type=submit></form>');
  });

  it("still neutralizes the whitespace-separated form (guard against prefix regression)", () => {
    expect(sanitizeHtmlForMdx('<a href="javascript:alert(1)">x</a>')).toBe(
      '<a href="#">x</a>'
    );
  });
});
