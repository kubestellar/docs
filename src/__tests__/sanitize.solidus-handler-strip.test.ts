import { describe, it, expect } from "vitest";
import { sanitizeHtmlForMdx } from "../lib/sanitizeHtml";
import { convertHtmlScriptsToJsxComments } from "../lib/transformMdx";

/**
 * Regression: the solidus-separator class the #8101 fix closed for the
 * navigational-attribute scheme check survived everywhere else that keyed
 * an attribute name on a whitespace prefix. HTML treats a solidus (`/`)
 * inside a tag as an attribute separator exactly like whitespace, so
 * `<img/src="x"/onerror="alert(1)">` is a well-formed img whose onerror
 * no whitespace-keyed strip ever matched: the event-handler strip in
 * stripDangerousPatterns, the img normalizer, the style strip, the
 * presentation-attribute strips, and transformMdx's own handler strip
 * all left the payload verbatim (issue #8105, the fifth bypass of this
 * defense after #7256/#7580/#8058/#8101 — each fix hardened one site
 * while sibling sites kept the same whitespace keying).
 */
describe("sanitizeHtmlForMdx — solidus-separated event handlers", () => {
  it("strips a solidus-separated onerror from an img", () => {
    const result = sanitizeHtmlForMdx('<img/src="x"/onerror="alert(1)">');
    expect(result).not.toContain("onerror");
    expect(result).not.toContain("alert");
  });

  it("strips a solidus-separated onclick from an anchor", () => {
    const result = sanitizeHtmlForMdx(
      '<a/href="ok"/onclick="evil()">click</a>'
    );
    expect(result).not.toContain("onclick");
    expect(result).not.toContain("evil");
    expect(result).toContain(">click</a>");
  });

  it("strips a solidus-separated onmouseover with an unquoted value", () => {
    const result = sanitizeHtmlForMdx("<div/onmouseover=alert(1)>hover</div>");
    expect(result).not.toContain("onmouseover");
    expect(result).not.toContain("alert");
  });

  it("still strips the whitespace-separated form (guard against prefix regression)", () => {
    const result = sanitizeHtmlForMdx(
      '<div onclick="alert(1)" onload>hi</div>'
    );
    expect(result).not.toMatch(/onclick|onload/i);
    expect(result).toContain("hi");
  });
});

describe("sanitizeHtmlForMdx — solidus-separated img attributes reach the normalizer", () => {
  it("runs a solidus-opened img through the src/alt/title re-emission", () => {
    // The whitespace-only opener `<img\s+` never matched this form, so every
    // raw attribute survived untouched. The normalizer now rewrites the tag:
    // attributes other than src/alt/title are dropped (an onerror cannot
    // survive), and src is re-emitted through the same escapeAngle path the
    // whitespace form takes. Note the src scheme itself is NOT checked here
    // (neither form ever did that — the scheme check is the navigational
    // pass over href/xlink:href/action/formaction/values/from/to/by, and
    // src is not in that set); the parity this test pins is shape, not scheme.
    const result = sanitizeHtmlForMdx('<img/src="javascript:alert(1)">');
    expect(result).toBe('<img src="javascript:alert(1)" alt="" />');
    expect(result.toLowerCase()).not.toContain("onerror");
  });

  it("drops a solidus-separated img with no src (same as the whitespace form)", () => {
    expect(sanitizeHtmlForMdx('<img/alt="only">')).toBe("");
  });

  it("re-emits a safe solidus-separated img src through the normalizer", () => {
    const result = sanitizeHtmlForMdx('<img/src="https://example.com/a.png">');
    expect(result).toContain('src="https://example.com/a.png"');
    expect(result).toContain("/>");
  });
});

describe("sanitizeHtmlForMdx — solidus-separated style and presentation attributes", () => {
  it("strips a solidus-separated style attribute", () => {
    const result = sanitizeHtmlForMdx('<p/style="color:red">styled</p>');
    expect(result).not.toContain("style=");
    expect(result).toContain("styled");
  });

  it("strips solidus-separated presentation attributes", () => {
    const result = sanitizeHtmlForMdx(
      '<table/width="100%"/align="left"><tr><td>x</td></tr></table>'
    );
    expect(result).not.toContain("width=");
    expect(result).not.toContain("align=");
  });
});

describe("convertHtmlScriptsToJsxComments — solidus-separated event handlers", () => {
  it("strips a solidus-separated onerror from an img", () => {
    const result = convertHtmlScriptsToJsxComments(
      '<img/src="x"/onerror="alert(1)">'
    );
    expect(result).not.toContain("onerror");
    expect(result).not.toContain("alert");
  });

  it("strips a solidus-separated onclick from an anchor", () => {
    const result = convertHtmlScriptsToJsxComments(
      '<a/href="ok"/onclick="evil()">click</a>'
    );
    expect(result).not.toContain("onclick");
    expect(result).toContain("click");
  });

  it("still strips the whitespace-separated form (guard against prefix regression)", () => {
    const result = convertHtmlScriptsToJsxComments(
      '<div onclick="alert(1)">Click</div>'
    );
    expect(result).not.toContain("onclick");
    expect(result).toContain("Click");
  });
});
