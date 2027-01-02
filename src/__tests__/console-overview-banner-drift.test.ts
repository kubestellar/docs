/**
 * Drift invariant for the console docs' release banner (docs#8334).
 *
 * `docs/content/console/console-overview.md` renders the "Console
 * Version" info admonition at the top of the console docs' landing
 * page on every picker surface: main and every `docs/console/<v>`
 * branch deploy (the daily sync's fast-forward carries the file from
 * `main` to each branch). Its bolded line states the current console
 * release and promises "These console docs always reflect the latest
 * console release".
 *
 * The banner was hand-written and nothing automated updated it: it
 * was born three stable releases stale (introduced 2026-12-20 naming
 * v0.4.0 while v0.4.3 had published that morning) and served
 * v0.4.0 on every surface for 13 days. Worse, the version-branch
 * runbook's "Detecting a frozen version branch" step uses the banner
 * as its fastest tell ("a version older than the branch's own name
 * means frozen content"), so a stale banner on `main` makes every
 * current branch read as frozen.
 *
 * The picker's `latest` label in `src/config/versions/data/console.ts`
 * IS automation-maintained (the daily `sync-console-release-versions`
 * run rewrites it from console's releases on every new stable), so it
 * is the authoritative in-repo statement of the current console
 * version. This suite pins the banner literal to that label: a
 * release that updates the picker but not the banner fails here,
 * naming both versions, instead of shipping a stale banner to every
 * picker surface again.
 *
 * Pure filesystem reads, no network and no GitHub API calls. Mirrors
 * the doc-drift pattern of version-picker-diverged-branch-drift.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const OVERVIEW = join(
  REPO_ROOT,
  "docs",
  "content",
  "console",
  "console-overview.md"
);
const CONSOLE_VERSIONS = join(
  REPO_ROOT,
  "src",
  "config",
  "versions",
  "data",
  "console.ts"
);

/** The banner's bolded version literal, e.g. `v0.4.3` in
 *  `**Current Console Release: v0.4.3** — ...`. */
const BANNER_RE = /\*\*Current Console Release:\s*(v[\d.]+)\*\*/;

/** The picker's latest label, e.g. `label: "v0.4.3 (Latest)"`. */
const LATEST_LABEL_RE = /latest:\s*\{\s*label:\s*"v([\d.]+) \(Latest\)"/;

function readOverview(): string {
  return readFileSync(OVERVIEW, "utf8");
}

function readLatestPickerVersion(): string {
  const content = readFileSync(CONSOLE_VERSIONS, "utf8");
  const match = content.match(LATEST_LABEL_RE);
  if (!match) {
    throw new Error(
      "console-overview-banner-drift: could not read the picker's latest label from src/config/versions/data/console.ts (expected `latest: { label: \"vX.Y.Z (Latest)\"`)"
    );
  }
  return match[1];
}

describe("console docs release banner drift (docs#8334)", () => {
  it("renders exactly one Current Console Release banner", () => {
    const matches = readOverview().match(new RegExp(BANNER_RE, "g"));
    expect(matches, "expected exactly one banner line").toHaveLength(1);
  });

  it("names the picker's latest console version, not a stale one", () => {
    const banner = readOverview().match(BANNER_RE);
    expect(banner, "banner literal not found").not.toBeNull();
    const latest = readLatestPickerVersion();
    expect(
      banner?.[1],
      `the console-overview banner reads ${banner?.[1]} while the version picker's latest entry reads v${latest}; a release that updates the picker must update the banner in the same change (the daily sync fast-forwards it to every docs/console/* branch)`
    ).toBe(`v${latest}`);
  });

  it("keeps the 'always reflect the latest console release' promise next to the version", () => {
    const line = readOverview()
      .split("\n")
      .find((l) => BANNER_RE.test(l));
    expect(line, "banner line not found").toBeDefined();
    expect(line).toContain("always reflect the latest console release");
  });
});
