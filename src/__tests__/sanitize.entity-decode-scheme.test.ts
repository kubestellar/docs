import { describe, it, expect } from "vitest";
import { sanitizeHtmlForMdx } from "@/lib/sanitizeHtml";

/**
 * Regression: safeUrl() in src/lib/sanitizeHtml.ts matched dangerous URL
 * schemes against the RAW attribute string, but the MDX compiler decodes
 * HTML character references when it emits JSX attributes — `<a
 * href="&#106;avascript:alert(1)">` compiles to the prop
 * `href: "javascript:alert(1)"` — so a scheme spelled with `&#106;`,
 * `&#58;`, `&#x6A;` or `&colon;` was invisible to the check and reached
 * React as a live URL. React blocks only `javascript:` on href; `data:`
 * and `vbscript:` pass through untouched, and the site CSP's
 * `script-src 'unsafe-inline'` does not block navigation either.
 * See kubestellar/docs#8058.
 */
describe("sanitizeHtmlForMdx — entity-decoded URL scheme neutralization", () => {
  it("neutralizes an entity-encoded javascript scheme (&#106;)", () => {
    const out = sanitizeHtmlForMdx('<a href="&#106;avascript:alert(1)">x</a>');
    expect(out).toBe('<a href="#">x</a>');
  });

  it("neutralizes an entity-encoded colon (&#58;)", () => {
    const out = sanitizeHtmlForMdx('<a href="javascript&#58;alert(1)">x</a>');
    expect(out).toBe('<a href="#">x</a>');
  });

  it("neutralizes a named colon entity (&colon;)", () => {
    const out = sanitizeHtmlForMdx('<a href="javascript&colon;alert(1)">x</a>');
    expect(out).toBe('<a href="#">x</a>');
  });

  it("neutralizes an entity-encoded data scheme (&#100;)", () => {
    const out = sanitizeHtmlForMdx('<a href="&#100;ata:text/html,x">x</a>');
    expect(out).toBe('<a href="#">x</a>');
  });

  it("neutralizes an entity-encoded vbscript scheme (&#118;)", () => {
    const out = sanitizeHtmlForMdx('<a href="&#118;bscript:x">x</a>');
    expect(out).toBe('<a href="#">x</a>');
  });

  it("neutralizes an uppercase-hex entity (&#X6A;)", () => {
    const out = sanitizeHtmlForMdx('<a href="&#X6A;avascript:alert(1)">x</a>');
    expect(out).toBe('<a href="#">x</a>');
  });

  it("neutralizes an entity-encoded control character hiding the scheme (&#9; tab)", () => {
    // Browsers strip control characters before scheme parsing, so
    // "jav&#9;ascript:" decodes to "jav\tascript:" and executes as
    // javascript: — the raw-string control-character check could not see
    // it because the character arrived encoded.
    const out = sanitizeHtmlForMdx('<a href="jav&#9;ascript:alert(1)">x</a>');
    expect(out).toBe('<a href="#">x</a>');
  });

  it("neutralizes a double-encoded entity (&amp;#106;)", () => {
    // One decode pass yields "&#106;" — a second yields "javascript:".
    // The decode loop must be stable, not single-pass.
    const out = sanitizeHtmlForMdx(
      '<a href="&amp;#106;avascript:alert(1)">x</a>'
    );
    expect(out).toBe('<a href="#">x</a>');
  });

  it("neutralizes an entity-encoded scheme in an unquoted attribute value", () => {
    const out = sanitizeHtmlForMdx("<a href=&#106;avascript:alert(1)>x</a>");
    expect(out).toContain('href="#"');
  });

  it("neutralizes entity-encoded schemes in xlink:href, action and formaction", () => {
    expect(
      sanitizeHtmlForMdx(
        '<svg><a xlink:href="&#106;avascript:alert(1)">x</a></svg>'
      )
    ).toBe('<svg><a xlink:href="#">x</a></svg>');
    expect(
      sanitizeHtmlForMdx('<form action="javascript&#58;alert(1)">x</form>')
    ).toBe('<form action="#">x</form>');
    expect(
      sanitizeHtmlForMdx(
        '<button formaction="&#100;ata:text/html,x">x</button>'
      )
    ).toBe('<button formaction="#">x</button>');
  });

  it("preserves a safe URL containing &amp; in the query string", () => {
    // The fix decodes entities only for the CHECK; the raw value is
    // re-emitted when the decoded form is safe, so benign entity use in
    // real URLs must survive unchanged.
    const input = '<a href="https://example.com/?a=1&amp;b=2">x</a>';
    expect(sanitizeHtmlForMdx(input)).toBe(input);
  });

  it("preserves safe http(s)/relative/anchor/mailto URLs unchanged", () => {
    expect(sanitizeHtmlForMdx('<a href="https://example.com/path">x</a>')).toBe(
      '<a href="https://example.com/path">x</a>'
    );
    expect(sanitizeHtmlForMdx('<a href="#section">x</a>')).toBe(
      '<a href="#section">x</a>'
    );
    expect(sanitizeHtmlForMdx('<a href="mailto:a@b.example">x</a>')).toBe(
      '<a href="mailto:a@b.example">x</a>'
    );
  });
});

/**
 * SMIL animation value attributes (`values`/`from`/`to`/`by`) set the
 * target element's `href` at animation time (`<animate
 * attributeName="href" values="javascript:...">`), and React does not
 * treat them as URL props, so nothing downstream rejects the scheme. No
 * current docs/content file uses SMIL; these are defense-in-depth.
 */
describe("sanitizeHtmlForMdx — SMIL animation value attributes", () => {
  it("neutralizes javascript:/data:/vbscript: in values/to/from/by", () => {
    expect(sanitizeHtmlForMdx('<animate values="javascript:alert(1)" />')).toBe(
      '<animate values="#" />'
    );
    expect(sanitizeHtmlForMdx('<animate to="data:text/html,x" />')).toBe(
      '<animate to="#" />'
    );
    expect(sanitizeHtmlForMdx('<animate from="vbscript:x" />')).toBe(
      '<animate from="#" />'
    );
    expect(sanitizeHtmlForMdx('<animate by="javascript:x" />')).toBe(
      '<animate by="#" />'
    );
  });

  it("neutralizes an entity-encoded scheme in a SMIL values attribute", () => {
    const out = sanitizeHtmlForMdx(
      '<animate values="&#106;avascript:alert(1)" />'
    );
    expect(out).toBe('<animate values="#" />');
  });

  it("preserves safe non-URL values in SMIL and from/to attributes", () => {
    expect(
      sanitizeHtmlForMdx(
        '<animate attributeName="opacity" values="0;1" dur="2s" />'
      )
    ).toBe('<animate attributeName="opacity" values="0;1" dur="2s" />');
    expect(sanitizeHtmlForMdx('<input type="range" from="0" to="100">')).toBe(
      '<input type="range" from="0" to="100">'
    );
  });
});
