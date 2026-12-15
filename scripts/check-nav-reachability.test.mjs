/**
 * Unit tests for scripts/check-nav-reachability.mjs - the nav-reachability
 * gate the owner ruling on #7770 (Option A, 2026-12-08) adopted. The gate
 * fails when a docs/content page is unreachable: not in any nav.yaml, not
 * linked from any reachable page, and not one of the hand-registered
 * special routes. The class shipped green four times (#5002, #7753, #7770,
 * #7772) because nothing compared the nav against the tree.
 *
 * Two halves, mirroring check-news-twins.test.mjs / check-shared-config-
 * drift.test.mjs:
 *   - pure fixtures over computeUnreachable, using a synthetic map of
 *     absolute paths (the real CONTENT_ROOT, with fixture-only names that
 *     do not exist in the real tree so nothing can collide);
 *   - the real-tree enforcement block, which runs the sweep's own CLI
 *     against the actual docs/content tree so a new orphan fails
 *     `npm test` (the Vitest workflow's path filters cover scripts/**)
 *     instead of shipping silently.
 */
import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeUnreachable,
  NAV_REACHABILITY_ALLOWLIST,
} from "./check-nav-reachability.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const CONTENT_ROOT = join(REPO_ROOT, "docs", "content");

// The real-tree describe below runs the actual CLI
// (`execFileSync(process.execPath, [check-nav-reachability.mjs])`),
// which walks every docs/content file in a cold module graph — cheap
// on an idle box but able to exceed vitest's 5000ms default under the
// full-suite worker contention the Prow presubmit runs (~222
// isolate-mode workers on a 1 CPU container; the same head passes the
// GitHub Actions 4-core runner). Same remedy as scripts/update-version
// .test.ts (#8003, the #6923 class): raise this file's timeout above
// the default rather than the global vitest.config.ts, so no other
// test's timeout is softened. Tracked in #8007.
vi.setConfig({ testTimeout: 30000 });

// Fixture names use a "fixture-" prefix that does not exist in the real
// tree, so the synthetic files can share the real CONTENT_ROOT (the
// script's relative-keying closes over it) without touching real pages.
const F = (name) => join(CONTENT_ROOT, name);

describe("computeUnreachable (pure)", () => {
  it("reports nothing when every file is a seed", () => {
    const files = [F("fixture-a.md"), F("fixture-b.md")];
    const seeds = new Set(files);
    const graph = new Map([
      [F("fixture-a.md"), []],
      [F("fixture-b.md"), []],
    ]);
    expect(computeUnreachable({ files, seeds, graph, allowlist: {} })).toEqual(
      [],
    );
  });

  it("reports a file nothing links to and no nav lists", () => {
    const files = [F("fixture-a.md"), F("fixture-orphan.md")];
    const seeds = new Set([F("fixture-a.md")]);
    const graph = new Map([
      [F("fixture-a.md"), []],
      [F("fixture-orphan.md"), []],
    ]);
    expect(
      computeUnreachable({ files, seeds, graph, allowlist: {} }),
    ).toEqual([F("fixture-orphan.md")]);
  });

  it("follows links transitively: a page linked only from a linked page is reached", () => {
    const files = [
      F("fixture-a.md"),
      F("fixture-b.md"),
      F("fixture-c.md"),
    ];
    const seeds = new Set([F("fixture-a.md")]);
    const graph = new Map([
      [F("fixture-a.md"), [F("fixture-b.md")]],
      [F("fixture-b.md"), [F("fixture-c.md")]],
      [F("fixture-c.md"), []],
    ]);
    expect(computeUnreachable({ files, seeds, graph, allowlist: {} })).toEqual(
      [],
    );
  });

  it("an orphan listed in the allowlist is not reported", () => {
    const files = [F("fixture-a.md"), F("fixture-orphan.md")];
    const seeds = new Set([F("fixture-a.md")]);
    const graph = new Map([
      [F("fixture-a.md"), []],
      [F("fixture-orphan.md"), []],
    ]);
    expect(
      computeUnreachable({
        files,
        seeds,
        graph,
        allowlist: { "fixture-orphan.md": "accepted for a reason" },
      }),
    ).toEqual([]);
  });

  it("an allowlisted file that IS reached is not reported (allowlist entries stay inert)", () => {
    const files = [F("fixture-a.md")];
    const seeds = new Set(files);
    const graph = new Map([[F("fixture-a.md"), []]]);
    expect(
      computeUnreachable({
        files,
        seeds,
        graph,
        allowlist: { "fixture-a.md": "stale allowlist entry, still reached" },
      }),
    ).toEqual([]);
  });

  it("reports the orphan when the allowlist uses the wrong key shape (absolute path)", () => {
    // Guards the relative-path keying: an allowlist keyed by absolute path
    // or by a nav-style path must not silence an orphan.
    const files = [F("fixture-a.md"), F("fixture-deep/orphan.md")];
    const seeds = new Set([F("fixture-a.md")]);
    const graph = new Map([
      [F("fixture-a.md"), []],
      [F("fixture-deep/orphan.md"), []],
    ]);
    expect(
      computeUnreachable({
        files,
        seeds,
        graph,
        allowlist: { [F("fixture-deep/orphan.md")]: "wrong key shape" },
      }),
    ).toEqual([F("fixture-deep/orphan.md")]);
  });
});

describe("NAV_REACHABILITY_ALLOWLIST", () => {
  it("every allowlist entry names an existing file", () => {
    for (const rel of Object.keys(NAV_REACHABILITY_ALLOWLIST)) {
      expect(
        existsSync(join(CONTENT_ROOT, rel)),
        `allowlist entry ${rel} does not exist on disk; remove it`,
      ).toBe(true);
    }
  });

  it("every allowlist entry carries a non-empty reason", () => {
    for (const [rel, reason] of Object.entries(NAV_REACHABILITY_ALLOWLIST)) {
      expect(reason, `allowlist entry ${rel} has no reason`).toMatch(/\S/);
    }
  });
});

describe("real tree: no unreachable docs/content pages", () => {
  it("every content file is reached from nav+links or allowlisted", () => {
    // The CLI exit contract: 0 on green, 1 with a per-file list on red.
    let stderr = "";
    try {
      execFileSync(
        process.execPath,
        [join(REPO_ROOT, "scripts", "check-nav-reachability.mjs")],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
    } catch (err) {
      stderr = err.stderr?.toString() ?? "(no stderr)";
    }
    expect(stderr === "", `nav-reachability gate red:\n${stderr}`).toBe(true);
  });
});
