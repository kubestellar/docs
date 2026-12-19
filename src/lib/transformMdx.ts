export function convertHtmlScriptsToJsxComments(input: string): string {
  let s = input;

  const placeholders: string[] = [];
  const put = (block: string) => {
    const key = `__MDX_PLACEHOLDER_${placeholders.length}__`;
    placeholders.push(block);
    return key;
  };

  s = s.replace(/`{3,}[\s\S]*?`{3,}/g, m => put(m));
  s = s.replace(/~{3,}[\s\S]*?~{3,}/g, m => put(m));
  s = s.replace(/<pre\b[\s\S]*?<\/pre>/gi, m => put(m));
  s = s.replace(/`[^`]*`/g, m => put(m));

  // Strip style attributes BEFORE template-expression removal so that
  // JSX object syntax (style={{...}}) is handled here and not consumed
  // by the {{...}} Jinja2 stripper below (which would leave a bare style=).
  s = s.replace(/\sstyle\s*=\s*\{\{[\s\S]*?\}\}/gi, "");
  s = s.replace(/\sstyle\s*=\s*\{[\s\S]*?\}/gi, "");
  s = s.replace(/\sstyle\s*=\s*(?:"[\s\S]*?"|'[\s\S]*?')/gi, "");

  s = s
    .replace(/\\\{\{/g, "&#123;&#123;")
    .replace(/\\\}\}/g, "&#125;&#125;")
    .replace(/\\\{#/g, "&#123;#")
    .replace(/#}/g, "#&#125;")
    .replace(/\\\{%/g, "&#123;%")
    .replace(/%}/g, "%&#125;");

  s = s.replace(/{%[\s\S]*?%}/g, "");
  s = s.replace(/\{\{[\s\S]*?\}\}/g, "");
  s = s.replace(/\{#[\s\S]*?#\}/g, "");
  const percentEntity = "(?:%|&#37;|&#x25;|&percnt;)";
  s = s.replace(
    new RegExp(`\\{${percentEntity}[\\s\\S]*?${percentEntity}\\}`, "gi"),
    ""
  );

  // Convert HTML comments to JSX comments and protect them from the
  // curly-brace entity-encoding step at the bottom of this function.
  s = s.replace(
    /<!--([\s\S]*?)-->/g,
    (_m, comment) => put(`{/*${comment.trim()}*/}`)
  );

  // Loop until stable to prevent nested-tag bypass (CWE-116 / CodeQL #106-#108).
  // A single-pass replace on a multi-character pattern can be bypassed by crafting
  // input so that one removal reconstitutes the dangerous pattern, e.g.:
  //   <scr<script>ipt>...</scr</script>ipt>
  // Repeating until the string no longer changes closes this gap.
  // Use [^>]* on closing tags to match any closing-tag variant (</script >,
  // </script\t\n bar>, etc.) that \s*> would not handle (CodeQL alert).
  const stripLoop = (str: string, re: RegExp): string => {
    let prev: string;
    do {
      prev = str;
      str = str.replace(re, "");
    } while (str !== prev);
    return str;
  };

  s = stripLoop(s, /<script\b[^>]*>[\s\S]*?<\/script[^>]*>/gi);
  s = stripLoop(s, /<script\b[^>]*\/>/gi);
  s = stripLoop(s, /<style\b[^>]*>[\s\S]*?<\/style[^>]*>/gi);

  // Strip any residual bare opening/closing <script> or <style> tags that
  // the nested-tag bypass (CWE-116) may reconstitute after the loop above
  // removes the inner tag pair. e.g. <scr<script>ipt>...</scr</script>ipt>
  // becomes <script> after one pass; strip that leftover tag here.
  s = stripLoop(s, /<script\b[^>]*>/gi);
  s = stripLoop(s, /<\/script[^>]*>/gi);
  s = stripLoop(s, /<style\b[^>]*>/gi);
  s = stripLoop(s, /<\/style[^>]*>/gi);

  // Strip HTML event-handler attributes (onclick, onload, etc.).
  // Require `=` after the attribute name so normal prose words like
  // "onto", "once", "one", "only" are NOT removed. The prefix accepts
  // whitespace OR a solidus: HTML treats `/` inside a tag as an attribute
  // separator, so `<img/src="x"/onerror="alert(1)">` is a well-formed img
  // whose onerror a whitespace-only prefix never matches (issue #8105).
  s = stripLoop(
    s,
    /[\s/]+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\}|[^\s>]+)/gi
  );

  s = s.replace(
    /\b(href|src)=(?!["'{])([^\s>]+)/gi,
    (_m, k, v) => `${k}="${v.replace(/"$/, "")}"`
  );

  const VOID = [
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
  ];
  const voidOpen = new RegExp(`<(${VOID.join("|")})(\\b[^>]*?)>`, "gi");
  const voidClose = new RegExp(`</(?:${VOID.join("|")})\\s*>`, "gi");
  s = s.replace(
    voidOpen,
    (_m, tag: string, attrs: string) =>
      `<${tag}${attrs.replace(/\s*\/\s*$/, "")} />`
  );
  s = s.replace(voidClose, "");
  s = s.replace(
    /<img\b([^>]*?)>(?!\s*<\/img>)/gi,
    (_m, attrs) => `<img${attrs.replace(/\s*\/\s*$/, "")} />`
  );

  s = s
    .replace(
      /<([A-Za-z][A-Za-z0-9._-]*[-_][A-Za-z0-9._-]*)\s*\\?>/g,
      (_m, name) => `&lt;${name}&gt;`
    )
    .replace(
      /<\/([A-Za-z][A-Za-z0-9._-]*[-_][A-Za-z0-9._-]*)\s*\\?>/g,
      (_m, name) => `&lt;/${name}&gt;`
    )
    // Covers BOTH `<name\>` and `</name\>`: the greedy `[^>\s]+` character class
    // accepts a leading slash, so a closing tag is captured as `/name` and re-emitted
    // intact as `&lt;/name&gt;`. A separate closing-tag branch after this one would be
    // unreachable -- confirmed by fuzz + differential test in transformMdx.escaped-close.test.ts.
    .replace(/<([^>\s]+)\\>/g, (_m, name) => `&lt;${name}&gt;`)
    .replace(/<\(/g, "&lt;(");

  s = s.replace(/<(?![A-Za-z/!])/g, "&lt;");
  s = s.replace(/<([A-Za-z0-9._-]+:[^>]+)>/g, "&lt;$1&gt;");
  s = s.replace(/<([A-Z0-9_-]+)>/g, "&lt;$1&gt;");

  s = s
    .replace(/\bclass=/gi, "className=")
    .replace(/\bfor=/gi, "htmlFor=")
    .replace(/\bframeborder\b/gi, "frameBorder")
    .replace(/\ballowfullscreen\b/gi, "allowFullScreen")
    .replace(/\btabindex\b/gi, "tabIndex")
    .replace(/\bcrossorigin\b/gi, "crossOrigin")
    .replace(/\bsrcset\b/gi, "srcSet")
    .replace(/\bmaxlength\b/gi, "maxLength")
    .replace(/\bminlength\b/gi, "minLength")
    .replace(
      /\b(allowFullScreen|controls|loop|muted|autoPlay)\b(?:=("[^"]*"|'[^']*'|\{[^}]*\}))?/gi,
      "$1"
    );

  s = s.replace(
    /<p([^>]*)>([\s\S]*?)(?=<\s*(div|iframe|table|pre|section|article|ul|ol|h[1-6])\b)([\s\S]*?)<\/p>/gi,
    (_m, attrs, before, _tag, inner) => `<div${attrs}>${before}${inner}</div>`
  );

  s = s.replace(/\{/g, "&#123;").replace(/\}/g, "&#125;");

  s = s.replace(
    /__MDX_PLACEHOLDER_(\d+)__/g,
    (_m, i) => placeholders[Number(i)]
  );

  return s;
}
