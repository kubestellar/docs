/**
 * Behavior tests for scripts/check_workflow_paths.py - the workflow
 * path-filter gate ported from console-marketplace (PR #1247 there, via
 * homebrew-tap #793) as this repository's instance of the owner-accepted
 * homebrew-tap#790 class ruling: a workflow's `paths:` filter must
 * include the workflow file itself and every script/config it executes
 * or reads, and what those scripts source/import.
 *
 * Why the gate exists here: this repository annotates its filter lists
 * heavily and delegates CI logic to helpers - the Internal Links job's
 * six content gates import `scripts/lib/check-gates-observability.mjs`
 * (the #8052/#8053 CI_OBSERVABILITY emitter) and TS modules outside
 * scripts/ (`check-internal-links-routes.ts`, `src/lib/sanitizeHtml.ts`,
 * `src/lib/rewriteImagePaths.ts`), the actionlint job runs
 * `scripts/check_workflow_inline_drift.py` from a filter that covers
 * only `scripts/**.sh` + `scripts/lib/**`, and typecheck's push filter
 * dropped `package.json` its pull_request filter keeps. A PR that edits
 * only one of those files skips the CI that exercises it - the exact
 * #7748/#8070 shape (a landed gate no path reaches). Those founding
 * instances are fixed (the workflow half of the port's issue), and the
 * ratchet below is empty: any NEW uncovered dependency fails the suite
 * the moment it lands.
 *
 * The gate itself is python (the marketplace/tap precedent shape, stdlib
 * only); this suite drives it as a subprocess from vitest, the same way
 * scripts/check-workflow-inline-drift.test.ts drives its python gate.
 * Synthetic trees are written under a tempdir; the real-repo arm runs
 * the gate against this repository's own workflows through the
 * KNOWN_VIOLATIONS ratchet (the marketplace
 * tests/test_check_workflow_paths.py shape): the set holds the live
 * instances a fix has not yet emptied, a fix removes its entry so the
 * assertion only tightens, and a NEW uncovered dependency fails the
 * suite the moment it lands.
 *
 * The gate's second CI surface is the actionlint workflow's
 * `Check workflow path filters` step, which runs on `.github/workflows/**`
 * PRs - the exact guarded class. The both-directions pin at the end of
 * this file holds that wiring in place now it has landed.
 */
import { describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const GATE = join(REPO_ROOT, "scripts", "check_workflow_paths.py");

// Same remedy as scripts/update-version.test.ts (#8003, the #6923 class):
// the real-repo arm spawns a cold python3 that stats every referenced
// file in the tree; raise this file's timeout rather than the global
// vitest.config.ts, so no other test's timeout is softened. Tracked in
// #8007.
vi.setConfig({ testTimeout: 30000 });

function runGate(root: string) {
  return spawnSync("python3", [GATE, "--root", root], {
    encoding: "utf8",
  });
}

/**
 * The live violation set: every entry is a real trigger gap - a repo
 * file a workflow depends on that its `paths:` filter does not name,
 * so a PR touching only that file skips the workflow. Entries leave
 * this set ONLY by fixing the workflow's filter (never by deleting the
 * file or narrowing the gate), and a new violation fails the real-repo
 * arm below, so the set only shrinks. The founding 17-entry set the
 * port found on 2026-12-18 (main @ 252fc1b) was emptied by the wiring
 * half's workflow-half PR (actionlint/check-internal-links/typecheck/
 * markdownlint-cli2/preview-links filter fixes); the array stays as
 * the enforcement shape.
 *
 * The vitest runner arm's live instance (issue #8186) was held here
 * while the two halves landed in order: the gate's vitest arm found
 * the Vitest workflow's suites reading the whole workflow tree and
 * the gh-aw actions-lock registry at test time while its `paths:`
 * filter named neither root - which let the Dec-22 dependabot setup
 * wave (#8157/#8158) skip the drift suites that gate it and redden
 * main for 11 hours (#8173's incident). The workflow-file half (the
 * same PR that lands this comment change) added
 * `.github/workflows/**` and `.github/aw/**` to both trigger blocks
 * and emptied the four entries; the ratchet stays as the empty array
 * so any NEW uncovered root fails the real-repo arm again.
 */
// Emptied by the workflow-file half of #8186: vitest.yml's paths
// filters now cover both data roots the vitest runner reads
// (.github/workflows/** and .github/aw/**), so the four live
// violations the gate arm found are gone. The ratchet stays as the
// empty list - a NEW uncovered root fails the suite again.
const KNOWN_VIOLATIONS: readonly string[] = [];

function workflowWith(paths: string[], run = "echo ok"): string {
  return [
    "name: W",
    "on:",
    "  pull_request:",
    "    branches: [main]",
    "    paths:",
    ...paths.map(p => `      - "${p}"`),
    "jobs:",
    "  build:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - run: |",
    `          ${run}`,
  ].join("\n");
}

function writeTree(dir: string, files: Record<string, string>): void {
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
}

describe("check_workflow_paths (homebrew-tap#790 class, docs port)", () => {
  it("a workflow whose filter covers everything it runs exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-clean-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          [".github/workflows/w.yml", "scripts/gate.sh"],
          "bash scripts/gate.sh"
        ),
        "scripts/gate.sh": "echo hi\n",
      });
      const res = runGate(dir);
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("workflow path-filter gate: OK");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a workflow that runs a script its filter omits fails, naming the file", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-missing-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          ["scripts/other.sh"],
          "bash scripts/gate.sh"
        ),
        "scripts/gate.sh": "echo hi\n",
        "scripts/other.sh": "echo hi\n",
      });
      const res = runGate(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("does not cover scripts/gate.sh");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a workflow that omits itself from its own filter fails (the ruling's first bullet)", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-self-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          ["scripts/gate.sh"],
          "bash scripts/gate.sh"
        ),
        "scripts/gate.sh": "echo hi\n",
      });
      const res = runGate(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("does not cover .github/workflows/w.yml");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("comment and blank lines inside a paths: block do not end the list (the prettier-ratchet artifact)", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-comments-"));
    try {
      // The docs-port founding artifact: the upstream parser stopped at
      // the first comment line and reported prettier-ratchet.yml's own
      // dependencies (package.json, the baseline, the config) as
      // uncovered, all false. The list must survive interleaved comments.
      const wf = [
        "name: W",
        "on:",
        "  pull_request:",
        "    branches: [main]",
        "    paths:",
        "      # A long rationale block, as prettier-ratchet.yml carries:",
        "      # several lines of prose explaining the filter's shape.",
        '      - ".github/workflows/w.yml"',
        "",
        "      # an interleaved comment between items",
        '      - "scripts/gate.sh"',
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - run: bash scripts/gate.sh",
      ].join("\n");
      writeTree(dir, {
        ".github/workflows/w.yml": wf,
        "scripts/gate.sh": "echo hi\n",
      });
      const res = runGate(dir);
      expect(res.status, res.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a TS gate's relative import outside scripts/ is a dependency the filter must cover", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-ts-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          [".github/workflows/w.yml", "scripts/gate.ts"],
          "npx tsx scripts/gate.ts"
        ),
        "scripts/gate.ts":
          'import { x } from "../src/lib/helper";\nconsole.log(x);\n',
        "src/lib/helper.ts": "export const x = 1;\n",
      });
      const res = runGate(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("does not cover src/lib/helper.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a TS import that stays inside the covered tree does not fail", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-ts-ok-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          [".github/workflows/w.yml", "scripts/**", "src/lib/**"],
          "npx tsx scripts/gate.ts"
        ),
        "scripts/gate.ts":
          'import { x } from "../src/lib/helper";\nconsole.log(x);\n',
        "src/lib/helper.ts": "export const x = 1;\n",
      });
      const res = runGate(dir);
      expect(res.status, res.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dynamic await import of a sibling .mjs is a dependency (the content-twins shape)", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-dyn-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          [".github/workflows/w.yml", "scripts/gate.mjs"],
          "node scripts/gate.mjs"
        ),
        "scripts/gate.mjs":
          'const { pairs } = await import("./pairs.mjs");\nconsole.log(pairs);\n',
        "scripts/pairs.mjs": "export const pairs = [];\n",
      });
      const res = runGate(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("does not cover scripts/pairs.mjs");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a local composite action directory is a dependency (the marketplace #1138 shape)", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-action-"));
    try {
      const wf = [
        "name: W",
        "on:",
        "  pull_request:",
        "    branches: [main]",
        "    paths:",
        '      - ".github/workflows/w.yml"',
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: ./.github/actions/pin",
      ].join("\n");
      writeTree(dir, {
        ".github/workflows/w.yml": wf,
        ".github/actions/pin/action.yml": "name: pin\nruns: {}\n",
      });
      const res = runGate(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("does not cover .github/actions/pin/");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a trigger parity gap fails only the trigger that omits the file (typecheck's package.json)", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-parity-"));
    try {
      const wf = [
        "name: W",
        "on:",
        "  pull_request:",
        "    branches: [main]",
        "    paths:",
        '      - ".github/workflows/w.yml"',
        '      - "package.json"',
        "  push:",
        "    branches: [main]",
        "    paths:",
        '      - ".github/workflows/w.yml"',
        "jobs: {}",
      ].join("\n");
      writeTree(dir, {
        ".github/workflows/w.yml": wf,
        "package.json": "{}\n",
      });
      const res = runGate(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("push.paths does not cover package.json");
      expect(res.stderr).not.toContain(
        "pull_request.paths does not cover package.json"
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("workflows without a paths: filter are not gated (schedule-only / workflow_run)", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-nofilter-"));
    try {
      const wf = [
        "name: W",
        "on:",
        "  schedule:",
        "    - cron: '0 13 * * 1'",
        "jobs: {}",
      ].join("\n");
      writeTree(dir, {
        ".github/workflows/w.yml": wf,
        "scripts/gate.sh": "echo hi\n",
      });
      const res = runGate(dir);
      expect(res.status, res.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a vitest invocation's suite reads the workflow tree and gh-aw registry (the #8186 shape)", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-vitest-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          [".github/workflows/w.yml", "src/**", "scripts/**"],
          "npx vitest run --coverage"
        ),
        "src/x.ts": "export const x = 1;\n",
        "scripts/x.test.mjs": "import { test } from 'vitest';\n",
        ".github/aw/actions-lock.json": '{"entries": {}}\n',
        ".github/workflows/other.yml": "name: O\non: push\njobs: {}\n",
      });
      const res = runGate(dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain(
        "does not cover .github/aw/actions-lock.json"
      );
      expect(res.stderr).toContain("does not cover .github/workflows/");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a vitest workflow whose filter covers the workflow tree and registry passes", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-vitest-ok-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          [".github/workflows/**", ".github/aw/**", "src/**", "scripts/**"],
          "npx vitest run --coverage"
        ),
        "src/x.ts": "export const x = 1;\n",
        "scripts/x.test.mjs": "import { test } from 'vitest';\n",
        ".github/aw/actions-lock.json": '{"entries": {}}\n',
        ".github/workflows/other.yml": "name: O\non: push\njobs: {}\n",
      });
      const res = runGate(dir);
      expect(res.status, res.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a plain script invocation does not open the vitest runner edge", () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-paths-novitest-"));
    try {
      writeTree(dir, {
        ".github/workflows/w.yml": workflowWith(
          [".github/workflows/w.yml", "scripts/gate.mjs"],
          "node scripts/gate.mjs"
        ),
        "scripts/gate.mjs": "console.log('hi');\n",
        ".github/aw/actions-lock.json": '{"entries": {}}\n',
        ".github/workflows/other.yml": "name: O\non: push\njobs: {}\n",
      });
      const res = runGate(dir);
      expect(res.status, res.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("real tree: workflow path filters cover their dependencies", () => {
  it("the real repo's violations are exactly the KNOWN_VIOLATIONS ratchet set", () => {
    const res = runGate(REPO_ROOT);
    expect(res.status).toBe(KNOWN_VIOLATIONS.length > 0 ? 1 : 0);
    const lines = res.stderr
      .split("\n")
      .filter(l => l.trim().startsWith(".github/workflows/"))
      .map(l => l.trim())
      .sort();
    const known = [...KNOWN_VIOLATIONS].sort();
    const fixed = known.filter(k => !lines.includes(k));
    const fresh = lines.filter(l => !known.includes(l));
    expect(
      fixed,
      "a known workflow path-filter violation is fixed; remove it from " +
        "KNOWN_VIOLATIONS so the real-repo gate only tightens (the check-workflow-paths ratchet)"
    ).toEqual([]);
    expect(
      fresh,
      "a workflow's paths: filter omits a file it depends on; run " +
        "`python3 scripts/check_workflow_paths.py` locally for the exact list, " +
        "then add the missing path(s) to the workflow's push and pull_request " +
        "paths: blocks (the homebrew-tap#790 ruling)"
    ).toEqual([]);
  });
});

describe("both-directions pin (the gate's CI surfaces)", () => {
  it("the actionlint workflow runs this gate on workflow-file PRs (the landed wiring half)", () => {
    const wf = readFileSync(
      join(REPO_ROOT, ".github/workflows/actionlint.yml"),
      "utf8"
    );
    // The wiring half landed: the gate now has its second CI surface,
    // the workflow whose filter covers .github/workflows/** (the exact
    // guarded class). Hold it there so it cannot be silently dropped.
    expect(wf).toContain("python3 scripts/check_workflow_paths.py");
  });

  it("the vitest workflow's path filter covers this suite and the gate", () => {
    const wf = readFileSync(
      join(REPO_ROOT, ".github/workflows/vitest.yml"),
      "utf8"
    );
    expect(wf).toContain("src/**");
    expect(wf).toContain("scripts/**");
  });
});
