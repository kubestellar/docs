/**
 * HTML sanitization utilities for MDX content.
 *
 * This module is the primary XSS defense for user-supplied markdown content
 * rendered on the docs site. It MUST remain free of JSX/React imports so that
 * it can be unit-tested directly with Vitest without needing a JSX transform.
 */

// Apply a regex removal repeatedly until the output is stable.
// Prevents bypass of multi-character patterns via nested/interleaved input
// (e.g. <scr<script>ipt> → after one pass → <script>; loop catches the remainder).
export function stripUntilStable(content: string, pattern: RegExp): string {
  let prev = "";
  while (content !== prev) {
    prev = content;
    content = content.replace(pattern, "");
  }
  return content;
}

export function removeCommentPatterns(content: string): string {
  let cleaned = content;

  // Remove all HTML comments — loop until stable to prevent partial-comment bypass
  let prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, "");
  }
  // Remove any residual comment openers that were not closed (loop until stable)
  prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/<!--[\s\S]*/g, "");
  }

  // Remove Jinja-style comments
  cleaned = cleaned.replace(/\{#[\s\S]*?#\}/g, "");

  // Remove JSX-style comments that aren't valid
  cleaned = cleaned.replace(/\{\/[^}]*\/\}/g, "");

  return cleaned;
}

// Escape HTML special characters so that extracted attribute values cannot
// re-introduce HTML tags or break out of attribute context.
function escapeAngle(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Named HTML character references that can materialize a scheme separator
// or a scheme-hiding control character once the browser (or the MDX
// compiler, which decodes entities when it emits JSX attributes) resolves
// them. Only these are decoded for the *check*; the original raw value is
// re-emitted when it is safe, so legitimate URLs that contain other
// entities (e.g. `&amp;` in a query string) render unchanged.
const NAMED_URL_ENTITIES: Record<string, string> = {
  amp: "&",
  colon: ":",
  semi: ";",
  tab: "\t",
  newline: "\n",
  sol: "/",
  bsol: "\\",
};

// Decode the character references that matter for scheme detection.
// Numeric forms first (`&#106;` `&#x6A;`), then the named set above.
// Loops until stable so an entity whose *replacement* spells further
// entity syntax (e.g. `&amp;#106;` → `&#106;` → `j`) cannot hide a scheme
// behind a partial decode.
function decodeUrlEntities(u: string): string {
  let prev = "";
  let decoded = u;
  while (decoded !== prev) {
    prev = decoded;
    decoded = decoded
      .replace(/&#x([0-9a-f]+);/gi, (_, h: string) =>
        String.fromCodePoint(parseInt(h, 16))
      )
      .replace(/&#([0-9]+);/g, (_, d: string) =>
        String.fromCodePoint(parseInt(d, 10))
      )
      .replace(/&(amp|colon|semi|tab|newline|sol|bsol);/gi, (m: string) => {
        const name = m.slice(1, -1).toLowerCase();
        return NAMED_URL_ENTITIES[name] ?? m;
      });
  }
  return decoded;
}

// Neutralize dangerous URL schemes in extracted attribute values.
//
// escapeAngle() only escapes markup metacharacters (& < > ") — it does NOT
// touch the URL scheme. Contributor tables are user-supplied MDX; a merged
// `<table>` cell containing e.g. `<a href="javascript:alert(1)">` would pass
// through sanitizeHtmlForMdx unchanged, and — because the site CSP allows
// `script-src 'self' 'unsafe-inline'` — clicking the emitted contributor card
// would execute attacker JavaScript same-origin on docs.kubestellar.io
// (stored XSS). Reject `javascript:`, `data:`, `vbscript:`, `file:`, `blob:`,
// and any URL containing embedded control characters (CVE-style leading-tab
// / newline / NUL scheme-hiding bypass). Returns '' on rejection so the
// caller can drop the entry.
//
// The scheme check runs on the ENTITY-DECODED value, not the raw attribute
// string: the MDX compiler decodes character references when it emits JSX
// attributes (`<a href="&#106;avascript:alert(1)">` compiles to the prop
// `href: "javascript:alert(1)"`), so a scheme spelled with `&#106;`,
// `&#58;` or `&colon;` was invisible to a raw-string check and reached
// React as a live URL (React blocks only `javascript:`; `data:` and
// `vbscript:` pass through untouched). The raw value is returned when the
// decoded one is safe, so entities in benign URLs survive.
function safeUrl(u: string): string {
  const trimmed = u.trim();
  if (!trimmed) return "";
  // Reject any embedded ASCII control character (incl. \t \n \r NUL) —
  // browsers strip these before scheme parsing, so "ja\tvascript:..." would
  // execute as `javascript:` if we did not neutralize it here.
  if (/[\x00-\x1F\x7F]/.test(trimmed)) return "";
  const decoded = decodeUrlEntities(trimmed);
  // Control characters may also arrive encoded (&#9;, &tab;), so re-test
  // after decoding.
  if (/[\x00-\x1F\x7F]/.test(decoded)) return "";
  if (/^(javascript|data|vbscript|file|blob):/i.test(decoded)) return "";
  return trimmed;
}

/**
 * Strip all security-critical patterns in a single pass, looping until the
 * output is stable.
 *
 * Running this as a unified loop — rather than as independent sequential
 * stripUntilStable() calls — prevents "spacer" exploits where one removal
 * operation reconstructs a dangerous pattern that an earlier operation already
 * finished processing.  For example:
 *
 *   <sty<script>…</script>le> → (remove <script>…</script>) → <style>
 *   <scri<iframe …>pt>…</script> → (remove <iframe>) → <script>…</script>
 *   o<script>…</script>nclick="x" → (remove <script>) → onclick="x"
 *
 * A single-loop approach guarantees that newly-created dangerous fragments are
 * always caught in subsequent iterations (Fixes: kubestellar/docs#6233).
 */
/**
 * Remove one category of dangerous tag (identified by `tagName`) until stable.
 *
 * Strategy — two sub-passes per outer iteration, each looped to stability:
 *  1. Remove complete open+close pairs (e.g. <script>…</script>).
 *  2. Remove any remaining lone openers (e.g. <script> with no </script>).
 *
 * Running the pair pass first ensures that intact pairs are fully eliminated
 * before the opener pass executes, preventing the opener pass from stripping
 * only the opening tag and leaving an orphaned </script> in the output.
 */
function stripTagUntilClean(content: string, tagName: string): string {
  const pairRe = new RegExp(
    `<${tagName}[^>]*>[\\s\\S]*?<\\/${tagName}[^>]*>`,
    "gi"
  );
  const openerRe = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  const partialRe = new RegExp(`<${tagName}\\b[^>]*`, "gi");

  let prev = "";
  while (content !== prev) {
    prev = content;
    // Pass 1: remove complete pairs until no more pairs exist
    content = stripUntilStable(content, pairRe);
    // Pass 2: remove lone openers (those with no matching close tag remaining)
    content = stripUntilStable(content, openerRe);
    // Pass 3: remove partial openers that never have a closing > at all
    // (e.g. <script type="tex — truncated at end of string)
    content = stripUntilStable(content, partialRe);
  }
  return content;
}

/**
 * Strip all security-critical patterns in a unified stability loop.
 *
 * Running all removals in a single outer loop — rather than as independent
 * sequential calls — prevents "spacer" exploits where one removal operation
 * reconstructs a dangerous pattern that an earlier operation already finished
 * processing.  For example:
 *
 *   <sty<script>…</script>le> → (remove <script>…</script>) → <style>
 *   <scri<iframe …>pt>…</script> → (remove <iframe>) → <script>…</script>
 *   o<script>…</script>nclick="x" → (remove <script>) → onclick="x"
 *
 * The outer loop guarantees newly-created dangerous fragments are always
 * caught in subsequent iterations (Fixes: kubestellar/docs#6233).
 */
function stripDangerousPatterns(content: string): string {
  let prev = "";
  while (content !== prev) {
    prev = content;

    // Remove <script> tags (complete pairs, then lone openers, then partials).
    content = stripTagUntilClean(content, "script");

    // Remove <style> tags (complete pairs, then lone openers).
    content = stripTagUntilClean(content, "style");

    // Remove <iframe> tags — included here so that iframe-spacer patterns like
    // <scri<iframe …>pt>…</script> are also caught in the same stability loop.
    content = stripUntilStable(content, /<iframe[\s\S]*?<\/iframe>/gi);
    content = stripUntilStable(content, /<iframe\b[^>]*\/?>/gi);

    // Remove <object> and <embed> tags. Like <iframe>, these can load and
    // execute attacker-controlled content (e.g. <object data="javascript:...">
    // or <embed src="data:text/html,<script>...">) and were previously left
    // untouched by this sanitizer while <script>/<style>/<iframe> were
    // stripped — a stored-XSS gap for contributor-supplied MDX.
    content = stripUntilStable(content, /<object[\s\S]*?<\/object>/gi);
    content = stripUntilStable(content, /<object\b[^>]*\/?>/gi);
    content = stripUntilStable(content, /<embed[\s\S]*?<\/embed>/gi);
    content = stripUntilStable(content, /<embed\b[^>]*\/?>/gi);

    // Remove inline event handlers. The attribute-name prefix accepts
    // whitespace OR a solidus: HTML treats `/` inside a tag as an attribute
    // separator, so `<img/src="x"/onerror="alert(1)">` is a well-formed img
    // whose onerror a whitespace-only prefix never matches (issue #8105,
    // the same separator family as #8101's navigational fix).
    content = stripUntilStable(
      content,
      /[\s/]+on\w+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>'"]+))?/gi
    );
  }
  return content;
}

// Sanitize HTML for MDX compatibility
export function sanitizeHtmlForMdx(content: string): string {
  let sanitized = content;

  // Strip null bytes and control characters (except \t, \n, \r)
  sanitized = sanitized.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/gu, "");

  // Convert contributors table to a grid of contributor cards
  sanitized = sanitized.replace(/<table>[\s\S]*?<\/table>/gi, tableMatch => {
    const contributors: Array<{
      name: string;
      github: string;
      avatar: string;
      profileUrl: string;
    }> = [];
    const tdRegex =
      /<td[^>]*>[\s\S]*?<a href="([^"]+)"[^>]*><img src="([^"]+)"[^>]*\/?><br\s*\/?><sub><b>([^<]+)<\/b><\/sub><\/a>[\s\S]*?<\/td>/gi;

    let tdMatch;
    while ((tdMatch = tdRegex.exec(tableMatch)) !== null) {
      const profileUrl = safeUrl(tdMatch[1]);
      const avatar = safeUrl(tdMatch[2]);
      const name = tdMatch[3];
      // Drop contributor entries whose profile URL uses a rejected scheme
      // (javascript:, data:, vbscript:, file:, blob:, or contains embedded
      // control chars): rendering them as an anchor would give attacker
      // JavaScript same-origin execution on docs.kubestellar.io. An empty
      // avatar URL also drops the row — a broken <img> in the grid is a
      // less useful attacker gadget but still not something we want to
      // pass through unchecked.
      if (!profileUrl || !avatar) continue;
      const githubMatch = profileUrl.match(/github\.com\/([^/]+)/);
      const github = githubMatch ? githubMatch[1] : "";

      // No `name && avatar` guard here: every capture group in tdRegex is
      // `+`-quantified (`[^"]+` for href and src, `[^<]+` for the name), so a cell
      // with an empty href, src or name fails to match and never reaches this line.
      // A guard would be unreachable, and coverage would flag it as such.
      contributors.push({ name, github, avatar, profileUrl });
    }

    if (contributors.length === 0) return "";

    const cards = contributors
      .map(
        c =>
          `<a href="${escapeAngle(c.profileUrl)}" className="contributor-card" target="_blank" rel="noopener noreferrer">
        <img src="${escapeAngle(c.avatar)}" alt="${escapeAngle(c.name)}" />
        <span>${escapeAngle(c.name)}</span>
      </a>`
      )
      .join("\n");

    return `<div className="contributors-grid">\n${cards}\n</div>`;
  });

  // Remove leftover tr/td that aren't part of tables we converted
  sanitized = sanitized.replace(/<tr>[\s\S]*?<\/tr>/gi, "");
  sanitized = sanitized.replace(/<td[^>]*>[\s\S]*?<\/td>/gi, "");

  // Neutralize dangerous URL schemes in any remaining navigational attribute
  // on any tag: href (including SVG's `xlink:href`, used on <a>/<use> for
  // same-document-navigation-equivalent behavior), and <form>'s action /
  // formaction (submitting a form navigates exactly like clicking a link).
  // The previous version of this check only matched a literal `href=`
  // preceded by whitespace, so `<svg><a xlink:href="javascript:...">`,
  // `<form action="javascript:...">`, and `<button formaction="javascript:...">`
  // all bypassed it — the site CSP's `unsafe-inline` script-src does not
  // block `javascript:` navigation (same risk as the contributor-card case;
  // see safeUrl() above and #5842). Replace the attribute value in place
  // rather than dropping the tag, so legitimate markup is preserved.
  //
  // SMIL animation value attributes (`values`, `from`, `to`, `by`) are
  // included: `<animate attributeName="href" values="javascript:...">` sets
  // the target element's href at animation time, and React does not treat
  // them as URL props, so nothing downstream would reject the scheme.
  //
  // Two-level replace: first match each opening tag, then sanitize EVERY
  // navigational attribute inside it. A single flat regex anchored on `<\w+`
  // only handles the first such attribute per tag (after one match the
  // scanner finds no new tag opener before the next attribute), so a decoy
  // like `<svg><a xlink:href="#fine" href="javascript:alert(1)">` would
  // leave the second attribute untouched — and SVG gives `href` precedence.
  // Unquoted values (`<a href=javascript:alert(1)>`) are matched too, since
  // browsers accept them even though they carry no quote character.
  // The tag matcher is quote-aware so a `>` inside a quoted attribute value
  // (e.g. a data: URI embedding markup) does not truncate the tag.
  //
  // The attribute-name prefix accepts whitespace OR a solidus before the
  // name: HTML treats `/` inside a tag as an attribute separator too, so
  // `<a/href="javascript:...">` is a well-formed anchor whose href reaches
  // the browser while a whitespace-only prefix (`\s`) never matches it
  // (issue #8101, the same bypass family as #7256/#7580/#8058 — each fix
  // hardened one side of this same two-level replace while the separator
  // side stayed whitespace-only). The prefix is re-emitted unchanged, so a
  // safe solidus-separated attribute keeps its byte form.
  //
  // Quoted values use per-quote alternatives ("([^"]*)" | '([^']*)') rather
  // than a backreferenced (["'])([^"']*)\2 — the backreferenced form cannot
  // match a value containing the opposite quote char, so mixed-quote payloads
  // like href="javascript:alert('1')" would bypass sanitization entirely.
  sanitized = sanitized.replace(/<\w+\b(?:[^>"']|"[^"]*"|'[^']*')*>/g, tag =>
    tag.replace(
      /([\s/](?:xlink:href|href|action|formaction|values|from|to|by)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*))/gi,
      (match, prefix, dquotedVal, squotedVal, unquotedVal) => {
        // A quoted value cannot contain its own quote char (each alternative
        // excludes it), so re-emitting with the same quote is safe; formerly-
        // unquoted values get re-emitted double-quoted, so escape any
        // quote/markup chars they carry to avoid breaking out of the new
        // attribute context.
        const quote =
          dquotedVal !== undefined
            ? '"'
            : squotedVal !== undefined
              ? "'"
              : undefined;
        const safe =
          quote !== undefined
            ? safeUrl(dquotedVal !== undefined ? dquotedVal : squotedVal)
            : escapeAngle(safeUrl(unquotedVal));
        const q = quote || '"';
        return `${prefix}${q}${safe || "#"}${q}`;
      }
    )
  );

  // Remove all iframe tags — handles closed, self-closing, and unclosed <iframe> forms.
  // Use stripUntilStable for both patterns to prevent multi-character bypass via
  // nested/interleaved input (e.g. <i<iframe>frame ...) — CWE-116.
  // Iframe removal is included in the stripDangerousPatterns loop below so that
  // iframe-spacer patterns like <scri<iframe …>pt>…</script> are also caught.
  sanitized = stripUntilStable(sanitized, /<iframe[\s\S]*?<\/iframe>/gi);
  sanitized = stripUntilStable(sanitized, /<iframe\b[^>]*\/?>/gi);

  // Remove all <object>/<embed> tags up front too, for the same reason as
  // iframe above (also re-stripped in stripDangerousPatterns for spacer
  // resistance).
  sanitized = stripUntilStable(sanitized, /<object[\s\S]*?<\/object>/gi);
  sanitized = stripUntilStable(sanitized, /<object\b[^>]*\/?>/gi);
  sanitized = stripUntilStable(sanitized, /<embed[\s\S]*?<\/embed>/gi);
  sanitized = stripUntilStable(sanitized, /<embed\b[^>]*\/?>/gi);

  // Normalize all img tags - handle both <img ...> and <img ... />.
  // The attribute opener accepts whitespace OR a solidus (issue #8105,
  // same separator family as #8101): `<img/src="...">` is a well-formed
  // img whose attributes a whitespace-only opener never matches, so every
  // raw attribute would survive — including a solidus onerror and an
  // un-scheme-checked src.
  sanitized = sanitized.replace(/<img([\s/][^>]*?)\/?>/gi, (match, attrs) => {
    const srcMatch = attrs.match(/src=["']([^"']+)["']/i);
    const altMatch = attrs.match(/alt=["']([^"']*)["']/i);
    const titleMatch = attrs.match(/title=["']([^"']*)["']/i);

    const src = srcMatch ? srcMatch[1] : "";
    if (!src) return "";
    const alt = altMatch ? altMatch[1] : "";

    return `<img src="${escapeAngle(src)}" alt="${escapeAngle(alt)}"${titleMatch ? ` title="${escapeAngle(titleMatch[1])}"` : ""} />`;
  });

  // Fix self-closing tags
  sanitized = sanitized.replace(/<br\s*\/?>/gi, "<br />");
  sanitized = sanitized.replace(/<hr\s*\/?>/gi, "<hr />");

  // Remove other problematic attributes from remaining tags. Each prefix
  // accepts whitespace OR a solidus: HTML treats `/` inside a tag as an
  // attribute separator too, so a solidus-separated attribute is stripped
  // exactly like a whitespace-separated one (issue #8105, the same
  // separator family as #8101's navigational fix).
  sanitized = sanitized.replace(/[\s/]+align=["']?[^"'\s>]+["']?/gi, "");
  sanitized = sanitized.replace(/[\s/]+width=["']?[^"'\s>]+["']?/gi, "");
  sanitized = sanitized.replace(/[\s/]+height=["']?[^"'\s>]+["']?/gi, "");
  sanitized = sanitized.replace(/[\s/]+frameborder=["']?[^"'\s>]+["']?/gi, "");
  sanitized = sanitized.replace(
    /[\s/]+allowfullscreen(?:=["'][^"']*["'])?/gi,
    ""
  );
  sanitized = sanitized.replace(/[\s/]+scrolling=["']?[^"'\s>]+["']?/gi, "");
  sanitized = sanitized.replace(/\sclass=/gi, " className=");

  // Remove style attributes that might cause issues (same solidus widening
  // as the presentation strips above).
  sanitized = sanitized.replace(/[\s/]+style=["'][^"']*["']/gi, "");

  // Strip all security-critical patterns (script, style tags, event handlers)
  // in a unified stability loop.  This prevents "spacer" exploits where one
  // removal reconstructs a pattern that an earlier removal already finished
  // processing (e.g. iframe or script fragments reassembling dangerous tags).
  sanitized = stripDangerousPatterns(sanitized);

  // Remove <meta>, <link>, <base> tags
  sanitized = sanitized.replace(/<meta\b[^>]*\/?>/gi, "");
  sanitized = sanitized.replace(/<link\b[^>]*\/?>/gi, "");
  sanitized = sanitized.replace(/<base\b[^>]*\/?>/gi, "");

  // Remove CDATA sections
  sanitized = sanitized.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");

  // Remove processing instructions
  sanitized = sanitized.replace(/<\?[\s\S]*?\?>/g, "");

  // Remove DOCTYPE declarations
  sanitized = sanitized.replace(/<!DOCTYPE[^>]*>/gi, "");

  // Remove <sub> and other problematic inline tags that may have issues
  sanitized = sanitized.replace(/<sub>/gi, "");
  sanitized = sanitized.replace(/<\/sub>/gi, "");

  return sanitized;
}
