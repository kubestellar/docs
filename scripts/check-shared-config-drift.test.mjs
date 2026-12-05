/**
 * Unit tests for scripts/check-shared-config-drift.mjs — the drift gate for
 * public/config/shared.json vs its declared single source of truth
 * (src/config/versions/, via scripts/generate-shared-config.ts's helpers).
 *
 * The comparison contract the CLI enforces (docs#7735):
 *   - identical serializations pass (including an identical updatedAt);
 *   - a updatedAt-only difference passes (a run timestamp is not drift);
 *   - a content difference fails and is named by diffKeys;
 *   - a key-ORDER difference fails the text comparison (two writers insert
 *     new versions in different positions; the canonical order wins).
 *
 * The real-tree describe block below is the interim enforcement issue #7735
 * prescribed before the standalone workflow lands: it rebuilds the canonical
 * render from the actual src/config/versions/ data and compares it against
 * the committed public/config/shared.json, so a drifted committed file —
 * e.g. an update-version.js release PR that re-introduces end-of-map
 * insertion — fails `npm test` instead of shipping silently.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  renderCanonical,
  blankUpdatedAt,
  diffKeys,
} from "./check-shared-config-drift.mjs";
import {
  buildVersionsAndProjects,
  deriveEditBaseUrls,
  mergeSharedConfig,
  parseExistingSharedConfig,
} from "./generate-shared-config-helpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");
const sharedJsonPath = join(repoRoot, "public", "config", "shared.json");
// Real version data, resolved the same way the module under test and the
// canonical generator resolve it (top-level dynamic import of the TS
// module, which vitest transforms).
const realVersions = await import("../src/config/versions/index.ts");

const base = {
  surveyUrl: "https://example.com/survey",
  versions: {
    console: {
      latest: { label: "v0.4.0 (Latest)", branch: "docs/console/0.4.0", isDefault: true },
      main: { label: "main (dev)", branch: "main", isDefault: false, isDev: true },
      "0.3.42": { label: "v0.3.42", branch: "docs/console/0.3.42", isDefault: false },
    },
  },
  projects: {
    console: { name: "Console", basePath: "console", currentVersion: "0.4.0" },
  },
  relatedProjects: [],
  editBaseUrls: { kubestellar: "https://github.com/kubestellar/docs/edit/main/docs/content" },
  updatedAt: "2026-12-05T00:00:00.000Z",
};

describe("renderCanonical", () => {
  it("serializes with the generator's exact shape (2-space indent, trailing newline)", () => {
    const out = renderCanonical(base);
    expect(out.endsWith("\n")).toBe(true);
    expect(out).toContain('  "surveyUrl": "https://example.com/survey"');
    // The generator writes JSON.stringify(sharedConfig, null, 2) + "\n";
    // the render must be byte-identical to that.
    expect(out).toBe(JSON.stringify(base, null, 2) + "\n");
  });
});

describe("blankUpdatedAt", () => {
  it("blanks the updatedAt value so two run timestamps compare equal", () => {
    const a = renderCanonical({ ...base, updatedAt: "2026-12-05T01:00:00.000Z" });
    const b = renderCanonical({ ...base, updatedAt: "2026-12-05T02:00:00.000Z" });
    expect(blankUpdatedAt(a)).toBe(blankUpdatedAt(b));
    expect(a).not.toBe(b); // sanity: the raw texts do differ
  });

  it("leaves every other line untouched", () => {
    const out = renderCanonical(base);
    expect(blankUpdatedAt(out)).toBe(
      out.replace('"2026-12-05T00:00:00.000Z"', '""'),
    );
  });

  it("does not blank similarly named keys elsewhere in the document", () => {
    const withDecoy = {
      ...base,
      projects: { console: { ...base.projects.console, updatedAt: "keep-me" } },
    };
    const out = renderCanonical(withDecoy);
    expect(blankUpdatedAt(out)).toContain('"keep-me"');
    expect(blankUpdatedAt(out)).not.toContain('updatedAt": "2026-12-05');
  });
});

describe("diffKeys", () => {
  it("returns [] for content-equal serializations", () => {
    const a = renderCanonical(base);
    const b = renderCanonical({ ...base, updatedAt: "other-timestamp" });
    expect(diffKeys(a, b)).toEqual([]); // updatedAt excluded by contract
  });

  it("names the drifted leaf key", () => {
    const changed = {
      ...base,
      projects: { console: { ...base.projects.console, currentVersion: "0.9.9" } },
    };
    expect(diffKeys(renderCanonical(base), renderCanonical(changed))).toEqual([
      "projects.console.currentVersion",
    ]);
  });

  it("names a whole added version entry", () => {
    const added = {
      ...base,
      versions: {
        console: {
          ...base.versions.console,
          "0.3.43": { label: "v0.3.43", branch: "docs/console/0.3.43", isDefault: false },
        },
      },
    };
    expect(diffKeys(renderCanonical(base), renderCanonical(added))).toEqual([
      "versions.console.0.3.43",
    ]);
  });

  it("reports nothing for a pure key-order difference (order is the caller's text comparison)", () => {
    const reordered = {
      ...base,
      versions: {
        console: {
          "0.3.42": base.versions.console["0.3.42"],
          main: base.versions.console.main,
          latest: base.versions.console.latest,
        },
      },
    };
    expect(diffKeys(renderCanonical(base), renderCanonical(reordered))).toEqual([]);
    // ...but the text comparison the CLI performs must still catch it:
    expect(blankUpdatedAt(renderCanonical(base))).not.toBe(
      blankUpdatedAt(renderCanonical(reordered)),
    );
  });
});

describe("committed public/config/shared.json (real tree)", () => {
  // The gate itself, in test form: rebuild the canonical render from the
  // real PROJECTS exactly as main() does and compare against the committed
  // file with the updatedAt stamp excluded. The realVersions import above
  // reuses the resolution the module under test already performs (vitest
  // transforms the TS module the same way the script's tsx run does), so
  // this block adds no new resolution path — it only asserts on the real
  // tree instead of synthetic fixtures. Follows the real-tree drift-test
  // pattern of src/__tests__/netlify-freshness-doc-drift.test.ts (docs#7735:
  // "a drifted shared.json fails npm test" before the standalone workflow
  // lands).
  const committed = readFileSync(sharedJsonPath, "utf8");
  const existing = parseExistingSharedConfig(committed);
  const { versions, projects } = buildVersionsAndProjects(realVersions.PROJECTS);
  const editBaseUrls = deriveEditBaseUrls(
    existing.editBaseUrls,
    realVersions.PROJECTS.kubestellar.versions.latest?.branch,
  );
  const canonical = renderCanonical(
    mergeSharedConfig(existing, versions, projects, editBaseUrls),
  );

  it("matches what the canonical generator would produce (updatedAt excluded)", () => {
    expect(blankUpdatedAt(committed)).toBe(blankUpdatedAt(canonical));
  });

  it("reports no content drift between the committed file and the canonical render", () => {
    // Companion diagnostic for a failure of the test above: diffKeys' output
    // is the key list the CLI's ::error message prints. [] with the test
    // above red means the divergence is key-ORDER only (the CLI's orderOnly
    // branch, e.g. end-of-map insertion by update-version.js); non-empty
    // entries mean content drift.
    expect(diffKeys(committed, canonical)).toEqual([]);
  });
});
