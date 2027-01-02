/**
 * Unit tests for the patrol-summary mode's $GITHUB_STEP_SUMMARY arm —
 * the one branch of scripts/startup-failure-patrol.mjs the main suite
 * (scripts/lib/startup-failure-patrol.test.mjs) never reaches: every
 * existing patrol-summary case spawns the CLI with an env that omits
 * GITHUB_STEP_SUMMARY, so the `if (env.GITHUB_STEP_SUMMARY)` branch
 * (lines 403-407) runs only inside the scheduled workflow's if:always()
 * step, on the runner, where nothing asserts it.
 *
 * What a regression here would hide, and why it is worth a suite of
 * its own rather than one more case in the main file: the step summary
 * is the patrol's operator-facing surface. The PATROL_SUMMARY stdout
 * line lands in the job log (grep-able, already pinned), but the
 * `### Startup Failure Patrol` table is what a human reads first on
 * the run page. The class this guards already fired in this
 * repository: the patrol's own first-run record (run 48504599102,
 * 2026-12-10 08:26:31Z) carried "run_count":"26","action":"issue",
 * and the run page is the only place that record is summarized for an
 * operator triaging a burst at a glance. A broken row key, a dropped
 * row, or an uncaught appendFileSync failure would leave the run page
 * silent or red while every existing test stays green — exactly the
 * spawn-only blindness the console-kb #3398 class names, on the one
 * arm of this mode that runs only in CI.
 *
 * The arm's contract, pinned below:
 *   1. the table renders every PATROL_SUMMARY_ROWS row with the
 *      record's values (a dropped or mislabeled row is a silent loss
 *      of the operator surface);
 *   2. query_error also writes the table, before the mode's exit 1
 *      (the record-first contract the stdout line already carries:
 *      a failing patrol must leave its failure visible, not just its
 *      exit code);
 *   3. the write goes through appendFileSync at the env var's path,
 *      not a rewrite (the runner appends per step; a rewrite would
 *      clobber the close-audit step's own table on the same run);
 *   4. a failed append (an unwritable path, a deleted directory)
 *      surfaces loudly rather than being swallowed by the mode (the
 *      existing behavior: the throw propagates past main(), so the
 *      step reds — the failure must not regress into a silent skip);
 *   5. unset GITHUB_STEP_SUMMARY writes nothing (local runs between
 *      patrol slots must not litter the checkout).
 *
 * Both execution shapes are exercised, the same two-shape discipline
 * the main suite uses: the in-process main() seam (env + captured
 * stdout, no spawn — the branch is in the entry main, imported
 * directly) and the spawned CLI (the wiring a workflow step actually
 * drives, GITHUB_STEP_SUMMARY delivered through a real environment).
 *
 * Runner: Vitest, alongside every other scripts/lib suite. This file
 * complements the main patrol suite; it does not modify it (the main
 * file is under active parallel development, see issue #7894's PR).
 */
import { describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PATROL_SUMMARY_ROWS } from "./startup-failure-patrol.mjs";
import { main } from "../startup-failure-patrol.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const CLI = join(REPO_ROOT, "scripts", "startup-failure-patrol.mjs");

// The spawned-CLI describe below runs the real patrol CLI
// (`spawnSync("node", [CLI, "patrol-summary"], ...)`), which loads the
// module graph a second time per call — cheap on an idle box, but it
// can exceed vitest's 5000ms default under the full-suite worker
// contention the Prow presubmit runs (~222 isolate-mode workers on a
// 1 CPU container; the same head passes the GitHub Actions 4-core
// runner). The parent suite of this seam,
// scripts/lib/startup-failure-patrol.test.mjs, already carries this
// headroom for the same class (#8003). Same remedy: raise this file's
// timeout above the default rather than the global vitest.config.ts,
// so no other test's timeout is softened. Tracked in #8007.
vi.setConfig({ testTimeout: 30000 });

/** Captures writes into a string (the main() seam's stdout). */
function capture() {
  const chunks = [];
  return {
    write: s => chunks.push(String(s)),
    text: () => chunks.join(""),
  };
}

/** The env a burst-window patrol-summary step carries in CI. */
function burstEnv(summaryFile) {
  return {
    REPOSITORY: "kubestellar/docs",
    PATROL_STATUS: "burst",
    RUN_COUNT: "26",
    PATROL_ACTION: "issue",
    ...(summaryFile ? { GITHUB_STEP_SUMMARY: summaryFile } : {}),
  };
}

describe("patrol-summary step summary (in-process main seam)", () => {
  it("appends the operator table with every PATROL_SUMMARY_ROWS row when GITHUB_STEP_SUMMARY is set", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-summary-seam-"));
    try {
      const summaryFile = join(dir, "summary.md");
      const out = capture();
      const code = main("patrol-summary", burstEnv(summaryFile), out);
      expect(code).toBe(0);
      expect(out.text()).toMatch(
        /PATROL_SUMMARY: \{"level":"info","status":"burst","run_count":"26","stuck_status":"unknown","stuck_run_count":"unknown","stuck_action":"unknown","unvalidated_status":"unknown","unvalidated_run_count":"unknown","unvalidated_action":"unknown","event_caller_status":"unknown","event_caller_run_count":"unknown","event_caller_action":"unknown","push_dispatch_status":"unknown","push_dispatch_run_count":"unknown","push_dispatch_action":"unknown","check_run_stuck_status":"unknown","check_run_stuck_run_count":"unknown","check_run_stuck_action":"unknown","lookback_hours":26,"action":"issue"\}/
      );
      const written = readFileSync(summaryFile, "utf8");
      // the table renders under its own heading, the operator-facing
      // surface the stdout line does not carry
      expect(written).toContain("### Startup Failure Patrol");
      expect(written).toContain("| Field | Value |");
      // every row the lib pins: a dropped row is a silent loss of the
      // operator surface (the rows are (key, label) pairs)
      for (const [key, label] of PATROL_SUMMARY_ROWS) {
        expect(written, `row ${key} must render`).toContain(`| ${label} |`);
      }
      // the burst values the env carried, at their own labels
      expect(written).toContain("| Status | burst |");
      expect(written).toContain("| Runs in window | 26 |");
      // the stuck legs' absent-measurement default renders at their
      // own labels (the caller measured no stuck window: unknown,
      // never clean)
      expect(written).toContain("| Stuck-queued status | unknown |");
      expect(written).toContain("| Runs stuck queued | unknown |");
      // the unvalidated legs' absent-measurement default renders at
      // their own labels too (issue #7929, the same polarity)
      expect(written).toContain("| Unvalidated-merge status | unknown |");
      expect(written).toContain("| Runs merged unvalidated | unknown |");
      // the action legs' absent-measurement default renders at their
      // own labels (issue #7932, the same polarity: unknown, never
      // none)
      expect(written).toContain("| Stuck arm action | unknown |");
      expect(written).toContain("| Unvalidated arm action | unknown |");
      // the event-caller legs' absent-measurement default renders at
      // their own labels too (issue #8067, the same polarity: the
      // caller measured no event-caller window)
      expect(written).toContain("| Event-caller status | unknown |");
      expect(written).toContain("| Event-caller startup failures | unknown |");
      expect(written).toContain("| Event-caller arm action | unknown |");
      // the push/dispatch legs' absent-measurement default renders at
      // their own labels too (issue #8319, the same polarity: the
      // caller measured no push/dispatch window)
      expect(written).toContain("| Push/dispatch status | unknown |");
      expect(written).toContain("| Push/dispatch startup failures | unknown |");
      expect(written).toContain("| Push/dispatch arm action | unknown |");
      expect(written).toContain("| Lookback (h) | 26 |");
      expect(written).toContain("| Action | issue |");
      // append, not rewrite: an existing summary (a previous step's
      // table on the same run page) must survive the patrol's write
      writeFileSync(summaryFile, "### Earlier Step\n\n| A | B |\n|---|---|\n");
      const out2 = capture();
      main("patrol-summary", burstEnv(summaryFile), out2);
      const after = readFileSync(summaryFile, "utf8");
      expect(after).toContain("### Earlier Step");
      expect(after).toContain("### Startup Failure Patrol");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("query_error writes the table too, before the mode's exit 1 (record-first contract)", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-summary-err-"));
    try {
      const summaryFile = join(dir, "summary.md");
      const out = capture();
      const code = main(
        "patrol-summary",
        {
          REPOSITORY: "kubestellar/docs",
          PATROL_STATUS: "query_error",
          RUN_COUNT: "unknown",
          GITHUB_STEP_SUMMARY: summaryFile,
        },
        out
      );
      // the failure must still leave its record visible: the table is
      // written first, then the exit status reds the if:always() step
      expect(code).toBe(1);
      expect(out.text()).toMatch(/"status":"query_error"/);
      const written = readFileSync(summaryFile, "utf8");
      expect(written).toContain("### Startup Failure Patrol");
      expect(written).toContain("| Status | query_error |");
      expect(written).toContain("| Runs in window | unknown |");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unset GITHUB_STEP_SUMMARY writes no file (local runs do not litter the checkout)", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-summary-none-"));
    try {
      const out = capture();
      const code = main("patrol-summary", burstEnv(undefined), out);
      expect(code).toBe(0);
      expect(out.text()).toMatch(/PATROL_SUMMARY:/);
      // no file was created anywhere in the temp dir
      expect(readdirNames(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed append throws out of main (the step reds, never a silent skip)", () => {
    const out = capture();
    // A path whose parent directory does not exist: appendFileSync
    // fails with ENOENT. The current contract propagates the throw so
    // the workflow step fails loudly; swallowing it would green a step
    // whose operator surface silently did not render.
    expect(() =>
      main(
        "patrol-summary",
        burstEnv(join(tmpdir(), "patrol-no-such-dir-xyz", "summary.md")),
        out
      )
    ).toThrow(/ENOENT/);
    // the stdout record was still emitted before the throw
    expect(out.text()).toMatch(/PATROL_SUMMARY:/);
  });
});

describe("patrol-summary step summary (spawned CLI)", () => {
  it("writes the operator table through the real environment a workflow step carries", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-summary-cli-"));
    try {
      const summaryFile = join(dir, "summary.md");
      const res = spawnSync("node", [CLI, "patrol-summary"], {
        encoding: "utf8",
        env: { ...process.env, ...burstEnv(summaryFile) },
      });
      expect(res.status).toBe(0);
      expect(res.stdout || "").toMatch(/"run_count":"26"/);
      const written = readFileSync(summaryFile, "utf8");
      expect(written).toContain("### Startup Failure Patrol");
      expect(written).toContain("| Action | issue |");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("unset GITHUB_STEP_SUMMARY on the spawned CLI exits 0 with the record only", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-summary-cli-none-"));
    try {
      const res = spawnSync("node", [CLI, "patrol-summary"], {
        encoding: "utf8",
        cwd: dir,
        env: { ...process.env, ...burstEnv(undefined) },
      });
      expect(res.status).toBe(0);
      expect(res.stdout || "").toMatch(/PATROL_SUMMARY:/);
      expect(readdirNames(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** The entry names of a directory, for the writes-nothing assertions. */
function readdirNames(dir) {
  return readdirSync(dir);
}
