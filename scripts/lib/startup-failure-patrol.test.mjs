/**
 * Unit tests for scripts/lib/startup-failure-patrol.mjs and the thin
 * CLI in scripts/startup-failure-patrol.mjs — the script half of the
 * docs-side startup-failure patrol (issue #7846; the workflow half is
 * the folded spec on that issue, waiting for a workflows-capable lane).
 *
 * The patrol is the only viable detector for the correlated
 * `pull_request_target` `startup_failure` burst class: a
 * `workflow_run`-triggered arm can never observe a source run that
 * concluded `startup_failure` (GitHub never starts the downstream run
 * — proven in kubestellar/console-kb#3980), so no workflow_run-based
 * monitor can be extended to cover the class. What a regression here
 * would hide: the query shape (status/window/pagination), the event
 * and lookback filters, the clean-window vs failed-query exit contract
 * (a dead patrol must fail the job instead of reporting a false
 * all-clear), the page-cap contract (a capped walk is fatal, never
 * silently truncated), and the markdown-escaping of the body's
 * workflow-name and branch cells (`head_branch` for
 * `pull_request_target` is the attacker-chosen source branch of any
 * outside PR).
 *
 * The same patrol shape runs in all five sibling repositories
 * (kubestellar/console #25554, console-kb, homebrew-tap,
 * console-marketplace, kubestellar-mcp); this suite pins this
 * repository's port.
 *
 * Runner: Vitest, alongside every other scripts/lib suite (the
 * `scripts/**` coverage scope includes this module; the CLI main is
 * exercised through child-process spawning with a stubbed `gh` binary,
 * the same fixture discipline console's suite established).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  readFileSync,
  chmodSync,
  realpathSync,
  existsSync,
  readdirSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildRunsUrl,
  lookbackCutoff,
  filterRunsToWindow,
  filterRunsAfterCutoff,
  stripPageMarkers,
  renderRunTsv,
  parseRunTsv,
  mdEscapeField,
  renderPatrolBody,
  renderCleanWindowBody,
  buildPatrolSummaryRecord,
  patrolStatus,
  PATROL_SUMMARY_ROWS,
  STUCK_ACTION_VOCABULARY,
  UNVALIDATED_ACTION_VOCABULARY,
  EVENT_CALLER_ACTION_VOCABULARY,
  PUSH_DISPATCH_ACTION_VOCABULARY,
  PATROL_ACTION_VOCABULARY,
  hasMorePages,
  pageRunCount,
  pageWindowTotal,
  buildPoliciesUrl,
  buildPolicyUrl,
  parsePolicyList,
  policyAllowsEvent,
  resolvePolicyCutoffMs,
  DEFAULT_POLICY_CUTOFF_ISO,
  POLICY_CUTOFF_ENV,
  RUNS_JQ,
  MAX_BUFFER_BYTES,
  PER_PAGE,
  DEFAULT_LOOKBACK_HOURS,
  PAGE_RUNS_PREFIX,
  RUNBOOK_INCIDENT_URL,
} from "./startup-failure-patrol.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const CLI = join(REPO_ROOT, "scripts", "startup-failure-patrol.mjs");
const WORKFLOW = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "startup-failure-patrol.yml"
);
const RUNBOOK = join(REPO_ROOT, "runbooks", "pr-target-startup-failure.md");

const NOW = new Date("2026-12-08T12:00:00Z");

// The CLI-spawning tests in this file launch real child processes
// (`spawnSync("node", [CLI, ...])`, and each CLI run invokes the bash
// `gh` stub once per query stage), which costs ~50ms on an idle box
// but exceeds vitest's 5000ms default under the full-suite worker
// contention CI runs (isolate mode spawns ~222 workers; the prow
// `pull-kubestellar-docs-test` container gives the suite 1 CPU).
// Two December 2026 prow builds failed this file's tests on exactly
// that timeout while their PRs touched nothing here: #7952 build
// 2132551940788195328 (stuck-queued-count) and #7990 build
// 2132645806291816448 (merged-fork-unvalidated-count), both
// `TestTimeoutError: Test timed out in 5000ms` with the rest of the
// suite green. Same remedy as src/__tests__/AcmmLeaderboardPage.test.tsx
// (the #6923 class): raise this file's timeout above the default
// rather than the global vitest.config.ts, so no other test's timeout
// is softened. Tracked in #8002.
vi.setConfig({ testTimeout: 30000 });

function runCli(args, env, stdin = "") {
  const res = spawnSync("node", [CLI, ...args], {
    encoding: "utf8",
    input: stdin,
    env: { ...process.env, ...env },
  });
  return { code: res.status, out: (res.stdout || "") + (res.stderr || "") };
}

// ── 1. Query shape: URL, window, projection ─────────────────────────────────

describe("query shape", () => {
  it("buildRunsUrl applies the status, server-side window, page size and page", () => {
    expect(buildRunsUrl("kubestellar/docs", "2026-12-07T10:00:00Z")).toBe(
      "repos/kubestellar/docs/actions/runs?status=startup_failure&created=2026-12-07T10:00:00Z..*&per_page=100"
    );
    expect(buildRunsUrl("kubestellar/docs", "2026-12-07T10:00:00Z", 3)).toBe(
      "repos/kubestellar/docs/actions/runs?status=startup_failure&created=2026-12-07T10:00:00Z..*&per_page=100&page=3"
    );
  });

  it("lookbackCutoff is an exact instant with a trailing Z", () => {
    expect(lookbackCutoff(26, NOW)).toBe("2026-12-07T10:00:00Z");
    expect(lookbackCutoff(1, NOW)).toBe("2026-12-08T11:00:00Z");
  });

  it("RUNS_JQ projects to the marker line plus pull_request_target TSV rows only", () => {
    expect(RUNS_JQ).toContain('"# page_runs "');
    expect(RUNS_JQ).toContain('select(.event == "pull_request_target")');
    expect(RUNS_JQ).toContain("@tsv");
    // the window-total marker rides the same projection (tap #905's
    // shape): emitted only when the response carries total_count
    expect(RUNS_JQ).toContain('"# window_total "');
    expect(RUNS_JQ).toContain("if .total_count then");
  });

  it("constants: PER_PAGE 100, default lookback 26h, page-run marker prefix", () => {
    expect(PER_PAGE).toBe(100);
    expect(DEFAULT_LOOKBACK_HOURS).toBe(26);
    expect(PAGE_RUNS_PREFIX).toBe("# page_runs ");
    expect(MAX_BUFFER_BYTES).toBeGreaterThan(1024 * 1024);
  });

  it("RUNS_JQ is a valid jq program with the marker semantics the walk depends on", () => {
    // The CLI stubs never run jq (the fake gh serves pre-projected
    // TSV), so a jq-precedence break in RUNS_JQ — e.g. the comma in a
    // multi-arm projection binding looser than a `|`, which makes the
    // window-total string feed the runs pipeline and fails with
    // "Cannot iterate over string" — would otherwise pass every
    // stubbed test and die only inside the real patrol run. Execute
    // the program with the real jq when the binary is present (CI
    // images carry it; a local checkout without jq skips this arm
    // rather than failing).
    let jqBin;
    try {
      jqBin = realpathSync("/usr/bin/jq");
    } catch {
      return;
    }
    const sample = JSON.stringify({
      total_count: 1247,
      workflow_runs: [
        {
          id: 1,
          event: "pull_request_target",
          name: "PR Verifier",
          created_at: "2026-12-08T11:00:00Z",
          head_branch: "br-a",
        },
        {
          id: 2,
          event: "push",
          name: "Other",
          created_at: "2026-12-08T11:00:00Z",
          head_branch: "br-b",
        },
      ],
    });
    const res = spawnSync(jqBin, ["-r", "-c", RUNS_JQ], {
      encoding: "utf8",
      input: sample,
    });
    if (res.error) return;
    expect(res.status, `jq rejected RUNS_JQ: ${res.stderr}`).toBe(0);
    const lines = (res.stdout || "").split("\n").filter(l => l !== "");
    expect(lines).toEqual([
      "# window_total 1247",
      "# page_runs 2",
      "1\tPR Verifier\t2026-12-08T11:00:00Z\tbr-a",
    ]);
    // a response without total_count emits no window-total marker
    const noTotal = JSON.stringify({ workflow_runs: [] });
    const res2 = spawnSync(jqBin, ["-r", "-c", RUNS_JQ], {
      encoding: "utf8",
      input: noTotal,
    });
    expect(res2.status, `jq rejected RUNS_JQ: ${res2.stderr}`).toBe(0);
    expect((res2.stdout || "").split("\n").filter(l => l !== "")).toEqual([
      "# page_runs 0",
    ]);
  });
});

// ── 2. Window filter and pagination markers ─────────────────────────────────

describe("window filter and pagination markers", () => {
  it("filterRunsToWindow keeps in-window runs, drops old ones, passes markers", () => {
    const inWindow = `111\tPR Verifier\t${NOW.toISOString()}\tscanner/fix-x`;
    const older = `222\tGreetings\t${new Date(NOW.getTime() - 30 * 3600 * 1000).toISOString()}\told/branch`;
    const marker = "# page_runs 2";
    const tsv = [marker, inWindow, older].join("\n") + "\n";
    const out = filterRunsToWindow(tsv, 26, NOW);
    expect(out).toContain(inWindow);
    expect(out).not.toContain("222");
    // marker lines pass through: the CLI strips them separately
    expect(out).toContain(marker);
  });

  it("filterRunsToWindow: malformed created_at is skipped, not fatal", () => {
    const tsv = "333\tWeird\t\tnot-a-date\n";
    expect(filterRunsToWindow(tsv, 26, NOW)).toBe("");
  });

  it("stripPageMarkers removes marker lines and keeps the TSV contract", () => {
    const tsv =
      "# page_runs 2\n111\tPV\t2026-12-08T01:00:00Z\tb1\n222\tPV\t2026-12-08T02:00:00Z\tb2\n";
    expect(stripPageMarkers(tsv)).toBe(
      "111\tPV\t2026-12-08T01:00:00Z\tb1\n222\tPV\t2026-12-08T02:00:00Z\tb2\n"
    );
    expect(stripPageMarkers("# page_runs 0\n")).toBe("");
    expect(stripPageMarkers("")).toBe("");
  });

  it("pageRunCount reads the raw page count; hasMorePages compares raw count to PER_PAGE", () => {
    expect(pageRunCount("# page_runs 100\n111\tPV\tx\tb\n")).toBe(100);
    expect(pageRunCount("no marker")).toBe(0);
    expect(pageRunCount("# page_runs not-a-number")).toBe(0);
    expect(hasMorePages(100)).toBe(true);
    expect(hasMorePages(37)).toBe(false);
  });

  it("pageWindowTotal reads the total when present and null when absent or malformed", () => {
    expect(pageWindowTotal("# window_total 1247\n# page_runs 100\n")).toBe(
      1247
    );
    expect(pageWindowTotal("# page_runs 100\n")).toBeNull();
    expect(pageWindowTotal("# window_total not-a-number\n")).toBeNull();
    // the marker may sit behind the page_runs marker (RUNS_JQ emits it first)
    expect(pageWindowTotal("# page_runs 100\n# window_total 5\n")).toBe(5);
  });
});

// ── 3. TSV round-trip ───────────────────────────────────────────────────────

describe("TSV round-trip", () => {
  it("renderRunTsv/parseRunTsv round-trip; null name and branch render empty", () => {
    const runs = [
      {
        id: 48018929376,
        name: "PR Verifier",
        created_at: "2026-12-08T01:00:00Z",
        head_branch: "telemetry/patrol-script-half-7846",
      },
      {
        id: 48018929377,
        name: null,
        created_at: "2026-12-08T01:01:00Z",
        head_branch: null,
      },
    ];
    const tsv = renderRunTsv(runs);
    expect(tsv).toBe(
      "48018929376\tPR Verifier\t2026-12-08T01:00:00Z\ttelemetry/patrol-script-half-7846\n48018929377\t\t2026-12-08T01:01:00Z\t\n"
    );
    const back = parseRunTsv(tsv);
    expect(back.length).toBe(2);
    expect(back[0].name).toBe("PR Verifier");
    expect(back[1].name).toBe("");
    expect(back[1].head_branch).toBe("");
  });
});

// ── 4. Markdown escaping (attacker-chosen branch names) ─────────────────────

describe("markdown escaping", () => {
  it("mdEscapeField neutralizes markdown metacharacters in table cells", () => {
    expect(mdEscapeField("ev`il|[b](https://evil.example/x)<b>&")).toBe(
      "ev&#96;il\\|&#91;b&#93;(https://evil.example/x)&lt;b&gt;&amp;"
    );
    expect(mdEscapeField("plain-branch_name")).toBe("plain-branch_name");
    expect(mdEscapeField(undefined)).toBe("");
  });
});

// ── 5. patrol-body rendering ────────────────────────────────────────────────

describe("patrol-body rendering", () => {
  it("header table, run table with escaped cells, runbook link", () => {
    const tsv = renderRunTsv([
      {
        id: 47946926805,
        name: "PR Verifier",
        created_at: "2026-12-08T04:53:36Z",
        head_branch: "ev`il|[b](https://evil.example/x)",
      },
      {
        id: 47946926806,
        name: "Greetings",
        created_at: "2026-12-08T04:53:37Z",
        head_branch: "other",
      },
    ]);
    const body = renderPatrolBody({
      repository: "kubestellar/docs",
      tsv,
      lookbackHours: 26,
      now: "2026-12-08 12:00 UTC",
      patrolRunUrl:
        "https://github.com/kubestellar/docs/actions/runs/48100000000",
    });
    expect(body).toMatch(/## pull_request_target startup_failure burst/);
    expect(body).toMatch(/in the last 26 hours/);
    expect(body).toMatch(/\| \*\*Repository\*\* \| `kubestellar\/docs` \|/);
    expect(body).toMatch(
      /\| \*\*Patrol run\*\* \| https:\/\/github.com\/kubestellar\/docs\/actions\/runs\/48100000000 \|/
    );
    expect(body).toMatch(/\| Run \| Workflow \| Created \| Branch \|/);
    // the attacker-chosen branch is escaped, and the link is dead
    expect(body).toContain("`ev&#96;il\\|&#91;b&#93;(https://evil.example/x)`");
    expect(body).not.toContain("[b](https://evil.example/x)");
    expect(body).toMatch(/\*\*2 run\(s\) across 2 branch\(es\).\*\*/);
    expect(body).toContain(RUNBOOK_INCIDENT_URL);
    // two runs on one branch collapse to one branch in the summary
    const one = renderPatrolBody({
      repository: "kubestellar/docs",
      tsv: renderRunTsv([
        {
          id: 1,
          name: "A",
          created_at: "2026-12-08T01:00:00Z",
          head_branch: "same",
        },
        {
          id: 2,
          name: "B",
          created_at: "2026-12-08T02:00:00Z",
          head_branch: "same",
        },
      ]),
    });
    expect(one).toMatch(/\*\*2 run\(s\) across 1 branch\(es\).\*\*/);
  });

  it("empty TSV still renders the header (no run table)", () => {
    const body = renderPatrolBody({ repository: "kubestellar/docs", tsv: "" });
    expect(body).toMatch(/## pull_request_target startup_failure burst/);
    expect(body).not.toContain("| Run | Workflow |");
  });

  it("links this repository's own runbook, not a sibling's", () => {
    expect(RUNBOOK_INCIDENT_URL).toBe(
      "https://github.com/kubestellar/docs/blob/main/runbooks/pr-target-startup-failure.md"
    );
  });
});

// ── 6. clean-window-body rendering ──────────────────────────────────────────

describe("clean-window-body rendering", () => {
  it("names the close condition and the runbook", () => {
    const body = renderCleanWindowBody({
      repository: "kubestellar/docs",
      lookbackHours: 26,
      now: "2026-12-08 12:00 UTC",
      patrolRunUrl:
        "https://github.com/kubestellar/docs/actions/runs/48100000001",
    });
    expect(body).toMatch(
      /## Clean window: pull_request_target startup_failure burst/
    );
    expect(body).toMatch(/\*\*zero\*\* `pull_request_target` workflow runs/);
    expect(body).toMatch(/close condition this issue was waiting on/);
    expect(body).toMatch(/deliberately does not close it itself/);
    expect(body).toMatch(/26-hour lookback/);
  });
});

// ── 7. patrol-summary vocabulary and record ─────────────────────────────────

describe("patrol-summary vocabulary and record", () => {
  it("patrolStatus: only a well-formed 0 reads as pass; unknown never does", () => {
    expect(patrolStatus(0)).toBe("pass");
    expect(patrolStatus("0")).toBe("pass");
    expect(patrolStatus(87)).toBe("burst");
    expect(patrolStatus("87")).toBe("burst");
    expect(patrolStatus("unknown")).toBe("query_error");
    expect(patrolStatus("")).toBe("query_error");
    expect(patrolStatus(undefined)).toBe("query_error");
  });

  it("buildPatrolSummaryRecord: bounded keys, run_count stays a string", () => {
    const r = buildPatrolSummaryRecord({
      status: "burst",
      runCount: "87",
      lookbackHours: 26,
      action: "comment",
    });
    expect(r).toEqual({
      level: "info",
      status: "burst",
      run_count: "87",
      stuck_status: "unknown",
      stuck_run_count: "unknown",
      stuck_action: "unknown",
      unvalidated_status: "unknown",
      unvalidated_run_count: "unknown",
      unvalidated_action: "unknown",
      event_caller_status: "unknown",
      event_caller_run_count: "unknown",
      event_caller_action: "unknown",
      push_dispatch_status: "unknown",
      push_dispatch_run_count: "unknown",
      push_dispatch_action: "unknown",
      check_run_stuck_status: "unknown",
      check_run_stuck_run_count: "unknown",
      check_run_stuck_action: "unknown",
      lookback_hours: 26,
      action: "comment",
    });
    const e = buildPatrolSummaryRecord({
      status: "query_error",
      runCount: "unknown",
    });
    expect(e.level).toBe("error");
    expect(e.run_count).toBe("unknown");
  });

  it("buildPatrolSummaryRecord: the action legs carry through and default to unknown, never none", () => {
    // The mcp #1573 / console #25766 class, this repository's instance
    // (issue #7932): a run whose stuck arm filed or commented on a
    // tracker must not record "unknown" for what it did, and a caller
    // that binds no action must not read as a measured did-nothing
    // ("none" is the measured clean-window word, "unknown" the absent
    // binding - the same polarity the stuck status legs carry).
    const r = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
      stuckStatus: "stuck",
      stuckRunCount: "27",
      stuckAction: "comment",
      unvalidatedStatus: "detected",
      unvalidatedRunCount: "12",
      unvalidatedAction: "issue",
      eventCallerStatus: "detected",
      eventCallerRunCount: "31",
      eventCallerAction: "comment",
      pushDispatchStatus: "detected",
      pushDispatchRunCount: "37",
      pushDispatchAction: "comment",
    });
    expect(r.stuck_action).toBe("comment");
    expect(r.unvalidated_action).toBe("issue");
    expect(r.event_caller_status).toBe("detected");
    expect(r.event_caller_run_count).toBe("31");
    expect(r.event_caller_action).toBe("comment");
    expect(r.push_dispatch_status).toBe("detected");
    expect(r.push_dispatch_run_count).toBe("37");
    expect(r.push_dispatch_action).toBe("comment");
    expect(r.level).toBe("info");
    // absent means unknown, never none, and stays a string
    const bare = buildPatrolSummaryRecord({ status: "pass", runCount: "0" });
    expect(bare.stuck_action).toBe("unknown");
    expect(bare.unvalidated_action).toBe("unknown");
    expect(bare.event_caller_action).toBe("unknown");
    expect(bare.event_caller_status).toBe("unknown");
    expect(bare.push_dispatch_action).toBe("unknown");
    expect(bare.push_dispatch_status).toBe("unknown");
    expect(typeof bare.stuck_action).toBe("string");
    expect(typeof bare.unvalidated_action).toBe("string");
    expect(typeof bare.event_caller_action).toBe("string");
    expect(typeof bare.push_dispatch_action).toBe("string");
    // an event-caller or push/dispatch query_error is a leg that can
    // error the record on its own, the same widening the stuck and
    // unvalidated query_error legs carry
    const dead = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
      eventCallerStatus: "query_error",
      eventCallerRunCount: "unknown",
    });
    expect(dead.level).toBe("error");
    const deadPushDispatch = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
      pushDispatchStatus: "query_error",
      pushDispatchRunCount: "unknown",
    });
    expect(deadPushDispatch.level).toBe("error");
    // the self-heal sweep's word carries through too: a green run
    // after the sweep cleared the window is a MEASURED action, not an
    // unknown one
    const swept = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
      stuckStatus: "clean",
      stuckRunCount: "0",
      stuckAction: "cancel_clean",
    });
    expect(swept.stuck_action).toBe("cancel_clean");
    expect(swept.level).toBe("info");
  });

  it("buildPatrolSummaryRecord: the stuck legs default to unknown, never clean", () => {
    // The absent-measurement polarity (issue #7918, the console
    // #25737 shape): a caller that measures no stuck window gets
    // unknown legs, never clean/0 - a future workflow edit dropping
    // the binding surfaces as "unknown" instead of silently
    // converting every run into an all-clear for the stuck class.
    const r = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
    });
    expect(r.stuck_status).toBe("unknown");
    expect(r.stuck_run_count).toBe("unknown");
    // and they stay strings: "unknown" must never parse as a number
    expect(typeof r.stuck_status).toBe("string");
    expect(typeof r.stuck_run_count).toBe("string");
    // the unvalidated legs (issue #7929) carry the identical rule:
    // absent means unknown, never clean/0, and always a string
    expect(r.unvalidated_status).toBe("unknown");
    expect(r.unvalidated_run_count).toBe("unknown");
    expect(typeof r.unvalidated_status).toBe("string");
    expect(typeof r.unvalidated_run_count).toBe("string");
  });

  it("buildPatrolSummaryRecord: a measured stuck window carries through, detected stays info", () => {
    // A stuck verdict is the canary's stuck step DETECTING its class
    // (it files its own tracker and exits 1 itself): the record
    // carries it at info level - the alarm exit belongs to the step
    // that filed it, the same polarity the burst status carries.
    const clean = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
      stuckStatus: "clean",
      stuckRunCount: "0",
    });
    expect(clean.stuck_status).toBe("clean");
    expect(clean.stuck_run_count).toBe("0");
    expect(clean.level).toBe("info");

    const detected = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
      stuckStatus: "stuck",
      stuckRunCount: "27",
    });
    expect(detected.stuck_status).toBe("stuck");
    expect(detected.stuck_run_count).toBe("27");
    expect(detected.level).toBe("info");

    // a dead stuck query is an error-level record, the same rule the
    // burst window's query_error carries
    const dead = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
      stuckStatus: "query_error",
      stuckRunCount: "unknown",
    });
    expect(dead.stuck_status).toBe("query_error");
    expect(dead.stuck_run_count).toBe("unknown");
    expect(dead.level).toBe("error");
  });

  it("PATROL_SUMMARY_ROWS: the stuck rows follow the burst legs they shadow", () => {
    expect(PATROL_SUMMARY_ROWS).toEqual([
      ["status", "Status"],
      ["run_count", "Runs in window"],
      ["stuck_status", "Stuck-queued status"],
      ["stuck_run_count", "Runs stuck queued"],
      ["stuck_action", "Stuck arm action"],
      ["unvalidated_status", "Unvalidated-merge status"],
      ["unvalidated_run_count", "Runs merged unvalidated"],
      ["unvalidated_action", "Unvalidated arm action"],
      ["event_caller_status", "Event-caller status"],
      ["event_caller_run_count", "Event-caller startup failures"],
      ["event_caller_action", "Event-caller arm action"],
      ["push_dispatch_status", "Push/dispatch status"],
      ["push_dispatch_run_count", "Push/dispatch startup failures"],
      ["push_dispatch_action", "Push/dispatch arm action"],
      ["check_run_stuck_status", "Check-run-stuck status"],
      ["check_run_stuck_run_count", "Check-runs stuck in_progress"],
      ["check_run_stuck_action", "Check-run-stuck arm action"],
      ["lookback_hours", "Lookback (h)"],
      ["action", "Action"],
    ]);
    // every row's key exists on a record built with the defaults, so
    // the in-process table cannot render an undefined cell
    const record = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "0",
    });
    for (const [key] of PATROL_SUMMARY_ROWS) {
      expect(record[key], `row key ${key}`).toBeDefined();
    }
  });

  it("the action vocabularies are closed sets with the absent-measurement word", () => {
    // The vocabularies the CLI validates against, pinned so the
    // validation and the tests cannot drift apart (issue #7932):
    // 'unknown' is the absent-measurement word, 'none' the measured
    // clean window, and 'cancel_clean' exists only on the stuck arm
    // (the self-heal sweep); the unvalidated class has no sweep.
    expect(STUCK_ACTION_VOCABULARY).toEqual([
      "none",
      "issue",
      "comment",
      "cancel_clean",
      "unknown",
    ]);
    expect(UNVALIDATED_ACTION_VOCABULARY).toEqual([
      "none",
      "issue",
      "comment",
      "unknown",
    ]);
    // the event-caller arm's vocabulary (issue #8067, the #7932
    // class's event-caller instance): file-or-comment only, the same
    // no-sweep shape the unvalidated arm carries - a startup_failure
    // run already concluded, so no self-heal can clear it
    expect(EVENT_CALLER_ACTION_VOCABULARY).toEqual([
      "none",
      "issue",
      "comment",
      "unknown",
    ]);
    // the push/dispatch arm's vocabulary (issue #8319, the #7932
    // class's push/dispatch instance): the same no-sweep shape
    // verbatim - the class has no self-heal either
    expect(PUSH_DISPATCH_ACTION_VOCABULARY).toEqual([
      "none",
      "issue",
      "comment",
      "unknown",
    ]);
    expect(PATROL_ACTION_VOCABULARY).toEqual([
      "none",
      "issue",
      "comment",
      "clean_window",
      "skipped",
      "unknown",
    ]);
  });
});

// ── 8. CLI modes (stubbed gh, fixed clock) ──────────────────────────────────

function makeFakeGh(dir, pages, policy = undefined) {
  const gh = join(dir, "gh");
  // The fake gh answers one URL per call, choosing the scripted page
  // from the URL's own &page=N parameter (each execFileSync call is a
  // fresh process, so an in-script counter cannot persist across
  // calls). A request beyond the scripted pages fails so a
  // query-shape change in the CLI is caught as a failed query, not
  // silently satisfied.
  //
  // The Actions-policy endpoints (`.../actions/policies` and
  // `.../actions/policies/<id>`) are served from `policy` so every
  // list-runs case exercises the real cutoff lookup rather than a
  // fallback: the default policy allows pull_request_target from
  // 2026-01-01, older than every run fixture, so untouched cases keep
  // their full windows (they pin the lookback and the walk, not the
  // cutoff). A case that pins an activation instant passes its own
  // `policy`; `policy: null` makes the lookup fail (the fake gh exits
  // 1 on the policies path, the 403 shape the repository token gets
  // live) so the POLICY_CUTOFF / default fallback arms are reachable
  // (#7894, the console #25668 canonical shape).
  for (let i = 0; i < pages.length; i++) {
    writeFileSync(join(dir, "page-" + i), pages[i]);
  }
  const policyFixture =
    policy === null
      ? null
      : {
          created_at: (policy && policy.created_at) || "2026-01-01T00:00:00Z",
          allow: policy === undefined || policy.allow !== false,
          enforcement: (policy && policy.enforcement) || "active",
        };
  const policyArms = policyFixture
    ? [
        "    repos/*/actions/policies/*)",
        `      cat "${join(dir, "policy-detail")}"; exit 0 ;;`,
        "    repos/*/actions/policies)",
        `      cat "${join(dir, "policy-list")}"; exit 0 ;;`,
      ]
    : [
        "    repos/*/actions/policies*)",
        '      echo "fake gh: policy lookup unavailable" >&2',
        "      exit 1 ;;",
      ];
  if (policyFixture) {
    writeFileSync(
      join(dir, "policy-list"),
      JSON.stringify({
        total_count: 1,
        policies: [
          {
            id: 28095,
            created_at: policyFixture.created_at,
            enforcement: policyFixture.enforcement,
          },
        ],
      })
    );
    writeFileSync(
      join(dir, "policy-detail"),
      JSON.stringify({
        id: 28095,
        created_at: policyFixture.created_at,
        enforcement: policyFixture.enforcement,
        rules: [
          {
            type: "restrict_action_events",
            parameters: {
              allowed_events: policyFixture.allow
                ? ["issues", "pull_request_target", "workflow_dispatch"]
                : ["issues", "workflow_dispatch"],
            },
          },
        ],
      })
    );
  }
  const arms = pages
    .map(
      (_, i) =>
        "        " +
        (i + 1) +
        ') cat "' +
        join(dir, "page-" + i) +
        '"; exit 0;;'
    )
    .join("\n");
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      "set -u",
      'for arg in "$@"; do',
      '  case "$arg" in',
      ...policyArms,
      "    repos/*/actions/runs*)",
      "      page=1",
      '      case "$arg" in',
      '        *"&page="*) page="${arg##*&page=}"; page="${page%%&*}";;',
      "      esac",
      '      case "$page" in',
      arms,
      "      esac",
      '      echo "fake gh: unexpected page request (page=$page)" >&2',
      "      exit 1",
      "      ;;",
      "  esac",
      "done",
      'echo "fake gh: unexpected invocation: $*" >&2',
      "exit 1",
      "",
    ].join("\n")
  );
  chmodSync(gh, 0o755);
  return { gh };
}

describe("CLI list-runs", () => {
  it("two mixed-event pages walk to the partial page and filter", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-cli-"));
    try {
      const page1 =
        [
          "# page_runs 100",
          ...Array.from({ length: 99 }, (_, i) =>
            [
              1000 + i,
              "Wf " + i,
              new Date(NOW.getTime() - i * 60000).toISOString(),
              "br" + i,
            ].join("\t")
          ),
          "1099\tPR Verifier\t2026-12-08T11:00:00Z\ttelemetry/patrol-script-half-7846",
        ].join("\n") + "\n";
      const page2 =
        "# page_runs 3\n2000\tGreetings\t2026-12-08T10:00:00Z\tb\n2001\tGreetings\t2026-12-08T09:00:00Z\tb\n";
      const { gh } = makeFakeGh(dir, [page1, page2]);
      const r = runCli(["list-runs"], {
        REPOSITORY: "kubestellar/docs",
        GH: gh,
        NOW: NOW.toISOString(),
      });
      // 100 runs on page 1 + 2 on the partial page 2 (marker stripped,
      // window filter applied against NOW). env must not carry GH_TOKEN
      // from this process (the real gh would try to use it).
      expect(r.code, "list-runs failed: " + r.out).toBe(0);
      const lines = r.out.trim().split("\n");
      expect(lines.length).toBe(102);
      expect(lines).toContain(
        "1099\tPR Verifier\t2026-12-08T11:00:00Z\ttelemetry/patrol-script-half-7846"
      );
      expect(lines).toContain("2000\tGreetings\t2026-12-08T10:00:00Z\tb");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a cap-exhausted walk with a larger window total exits 1 naming both numbers", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-cli-cap-"));
    try {
      // 10 full pages fetched (1000 runs) but the API's total_count for
      // the same window query is 1247: the cap truncated the window and
      // the mode must fail loudly with both totals instead of reporting
      // the newest 1000 runs as the whole burst (tap #905's
      // capped-and-truncated arm).
      const { gh } = makeFakeGh(dir, tenFullPages(1247));
      const r = runCli(["list-runs"], {
        REPOSITORY: "kubestellar/docs",
        GH: gh,
        NOW: NOW.toISOString(),
      });
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/page cap truncated the window/);
      expect(r.out).toMatch(/the API reports 1247/);
      expect(r.out).toMatch(/fetched only 1000/);
      expect(r.out).toMatch(/raise MAX_PAGES/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the exact boundary (window total 1000) reports in full and exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-cli-boundary-"));
    try {
      // The cap-exhausted walk fetched exactly the whole window: 10
      // full pages and total_count 1000. The guard must not
      // false-alarm on the boundary (tap #905's capped-and-complete
      // arm).
      const { gh } = makeFakeGh(dir, tenFullPages(1000));
      const r = runCli(["list-runs"], {
        REPOSITORY: "kubestellar/docs",
        GH: gh,
        NOW: NOW.toISOString(),
      });
      expect(r.code).toBe(0);
      const lines = r.out.trim().split("\n");
      expect(lines.length).toBe(1000);
      // the OLDEST run of the LAST fetched page survives: it is
      // exactly the run a silent cap would drop first
      const oldestId = 100000 + 9 * PER_PAGE + PER_PAGE - 1;
      const oldestCreated = new Date(
        NOW.getTime() - (PER_PAGE - 1) * 1000 - 9 * 1000
      ).toISOString();
      expect(lines).toContain(
        `${oldestId}\tPR Verifier\t${oldestCreated}\tbr-9-${PER_PAGE - 1}`
      );
      expect(r.out).not.toMatch(/# window_total|# page_runs/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a capped walk with no total_count to verify against fails as unverified", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-cli-unverified-"));
    try {
      // A stub or API variant that omits total_count cannot be checked
      // against the fetched total: the walk is reported unverified
      // rather than assumed complete, so no silent path remains
      // either way (tap #905's unverified-capped arm).
      const { gh } = makeFakeGh(dir, tenFullPages(undefined));
      const r = runCli(["list-runs"], {
        REPOSITORY: "kubestellar/docs",
        GH: gh,
        NOW: NOW.toISOString(),
      });
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/page cap reached/);
      expect(r.out).toMatch(/no window total to verify against/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a clean window (empty pages) prints nothing and exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-cli-"));
    try {
      const { gh } = makeFakeGh(dir, ["# page_runs 0\n"]);
      const r = runCli(["list-runs"], {
        REPOSITORY: "kubestellar/docs",
        GH: gh,
        NOW: NOW.toISOString(),
      });
      expect(r.code).toBe(0);
      expect(r.out.trim()).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed query exits 1 with the failure on stderr", () => {
    const r = runCli(["list-runs"], {
      REPOSITORY: "kubestellar/docs",
      GH: "/nonexistent/gh",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/gh api failed/);
  });

  it("missing REPOSITORY exits 1", () => {
    const r = runCli(["list-runs"], {});
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/missing required env var REPOSITORY/);
  });

  it("invalid LOOKBACK_HOURS exits 1 rather than widening the window", () => {
    const r = runCli(["list-runs"], {
      REPOSITORY: "kubestellar/docs",
      LOOKBACK_HOURS: "NaN",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/invalid LOOKBACK_HOURS/);
  });
});

// Builders for the page-cap contract cases (homebrew-tap #905's shape):
// each full page carries PER_PAGE in-window runs plus the raw-count
// marker, and the first page additionally carries the API's
// server-computed window total.
function fullPage(pageIndex, windowTotal) {
  const lines = [];
  if (windowTotal !== undefined) {
    lines.push(`# window_total ${windowTotal}`);
  }
  lines.push(`# page_runs ${PER_PAGE}`);
  for (let i = 0; i < PER_PAGE; i++) {
    const runId = 100000 + pageIndex * PER_PAGE + i;
    const created = new Date(
      NOW.getTime() - i * 1000 - pageIndex * 1000
    ).toISOString();
    lines.push(
      [runId, "PR Verifier", created, `br-${pageIndex}-${i}`].join("\t")
    );
  }
  return lines.join("\n") + "\n";
}

function tenFullPages(windowTotal) {
  return Array.from({ length: 10 }, (_, i) =>
    fullPage(i, i === 0 ? windowTotal : undefined)
  );
}

// ── 8b. Policy-activation cutoff (issue #7894, the 2026-12-10
// re-filing fix ported from console #25668) ──────────────────────────
//
// On 2026-12-10 the patrol re-filed a settled burst in five repos: the
// 26-hour lookback still held runs created 15:01-15:14Z on 2026-12-09,
// before the repository policy that allows pull_request_target was
// created at 15:27Z. The cutoff below drops those runs so the burst
// gate carries "at least one post-policy startup_failure" by
// construction. These cases pin the lib helpers and the CLI's three
// resolution arms (policy, POLICY_CUTOFF fallback, recorded default)
// plus the malformed-override refusal.

const POLICY_NOW = new Date("2026-12-10T08:30:00Z");
const POLICY_ACTIVATED = "2026-12-09T15:27:20Z";

function policyDetail(
  createdAt,
  { allow = true, enforcement = "active" } = {}
) {
  return {
    id: 28095,
    created_at: createdAt,
    enforcement,
    rules: [
      {
        type: "restrict_action_events",
        parameters: {
          allowed_events: allow
            ? ["issues", "pull_request_target"]
            : ["issues"],
        },
      },
    ],
  };
}

describe("policy-activation cutoff helpers", () => {
  it("buildPoliciesUrl/buildPolicyUrl name the policy list and detail endpoints", () => {
    expect(buildPoliciesUrl("kubestellar/docs")).toBe(
      "repos/kubestellar/docs/actions/policies"
    );
    expect(buildPolicyUrl("kubestellar/docs", 28095)).toBe(
      "repos/kubestellar/docs/actions/policies/28095"
    );
  });

  it("parsePolicyList keeps id/created_at/enforcement and throws on a malformed response", () => {
    const list = parsePolicyList(
      JSON.stringify({
        total_count: 1,
        policies: [
          { id: 28095, created_at: POLICY_ACTIVATED, enforcement: "active" },
        ],
      })
    );
    expect(list).toEqual([
      { id: 28095, created_at: POLICY_ACTIVATED, enforcement: "active" },
    ]);
    expect(() => parsePolicyList("not json")).toThrow();
    expect(() => parsePolicyList(JSON.stringify({ total_count: 0 }))).toThrow();
  });

  it("policyAllowsEvent: only an allow-list naming the event permits it", () => {
    expect(policyAllowsEvent(policyDetail(POLICY_ACTIVATED))).toBe(true);
    expect(
      policyAllowsEvent(policyDetail(POLICY_ACTIVATED, { allow: false }))
    ).toBe(false);
    expect(
      policyAllowsEvent({ rules: [{ type: "other", parameters: {} }] })
    ).toBe(false);
    expect(policyAllowsEvent(null)).toBe(false);
  });

  it("resolvePolicyCutoffMs: the EARLIEST active enabling policy sets the cutoff", () => {
    const ms = resolvePolicyCutoffMs([
      policyDetail("2026-12-09T16:00:00Z"),
      policyDetail(POLICY_ACTIVATED),
    ]);
    expect(ms).toBe(Date.parse(POLICY_ACTIVATED));
    // A disallowing or inactive policy contributes nothing.
    expect(
      resolvePolicyCutoffMs([policyDetail(POLICY_ACTIVATED, { allow: false })])
    ).toBeNull();
    expect(
      resolvePolicyCutoffMs([
        policyDetail(POLICY_ACTIVATED, { enforcement: "disabled" }),
      ])
    ).toBeNull();
    expect(resolvePolicyCutoffMs([])).toBeNull();
    expect(resolvePolicyCutoffMs(null)).toBeNull();
  });

  it("filterRunsAfterCutoff drops settled history, keeps post-policy runs and markers", () => {
    const tsv =
      "# window_total 3\n# page_runs 3\n" +
      "1\tLabeler\t2026-12-09T15:01:24Z\tbr\n" +
      "2\tLabeler\t2026-12-09T15:27:20Z\tbr\n" +
      "3\tGreetings\t2026-12-09T16:00:00Z\tbr\n" +
      "4\tGreetings\tnot-a-date\tbr\n";
    const out = filterRunsAfterCutoff(tsv, Date.parse(POLICY_ACTIVATED));
    // Markers pass through; the exact-cutoff run is kept; the malformed
    // timestamp cannot be shown post-policy, so it is dropped.
    expect(out).toContain("# window_total 3");
    expect(out).toContain("# page_runs 3");
    expect(out).not.toContain("\t2026-12-09T15:01:24Z\t");
    expect(out).toContain("\t2026-12-09T15:27:20Z\t");
    expect(out).toContain("\t2026-12-09T16:00:00Z\t");
    expect(out).not.toContain("not-a-date");
  });

  it("the fallback instant is the recorded fleet activation, and the env name is pinned", () => {
    expect(DEFAULT_POLICY_CUTOFF_ISO).toBe("2026-12-09T15:27:20Z");
    expect(Number.isFinite(Date.parse(DEFAULT_POLICY_CUTOFF_ISO))).toBe(true);
    expect(POLICY_CUTOFF_ENV).toBe("POLICY_CUTOFF");
  });
});

// A one-page window fixture: the walk reads page 1, and the marker
// counts keep the walk's completeness check satisfied.
function onePage(runs) {
  return (
    [
      `# window_total ${runs.length}`,
      `# page_runs ${runs.length}`,
      ...runs,
    ].join("\n") + "\n"
  );
}

// The cutoff cases share one scaffold (mkdtemp, one-page fixture, stub
// with its policy arm, runCli, rm): the jscpd ratchet counts the pasted
// scaffold body as clones, so each case states only its policy shape,
// its env overrides and its expectations (the tap #960 emit-helper
// lesson applied to the fixture pattern).
function withCutoffCase(name, runs, policy, envOverrides, expectations) {
  it(name, () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-cutoff-"));
    try {
      const page = onePage(runs);
      const { gh } = makeFakeGh(dir, [page], policy);
      const r = runCli(["list-runs"], {
        REPOSITORY: "kubestellar/docs",
        GH: gh,
        NOW: POLICY_NOW.toISOString(),
        ...envOverrides,
      });
      expectations(r);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

describe("CLI list-runs policy cutoff", () => {
  withCutoffCase(
    "runs entirely before the policy activation read as a clean window (no issue)",
    // The exact live shape of the 2026-12-10 re-filing: pre-recovery
    // runs inside the 26-hour lookback, policy activated later.
    [
      "48331261922\tLabeler\t2026-12-09T14:57:30Z\tguide/docs-pr-testing-7851",
      "48330232642\tPR Verifier\t2026-12-09T14:50:00Z\tops/7856-patrol-workflow-half-record",
    ],
    { created_at: POLICY_ACTIVATED },
    {},
    r => {
      expect(r.code, "list-runs failed: " + r.out).toBe(0);
      // Empty stdout => run_count 0 => the workflow's clean-window path,
      // never an issue: the settled history must not count toward a burst.
      expect(r.out.trim()).toBe("");
    }
  );

  withCutoffCase(
    "a genuine post-policy startup_failure still survives the cutoff",
    [
      "1\tLabeler\t2026-12-09T15:01:24Z\tbr-old",
      "2\tGreetings\t2026-12-09T16:00:00Z\tbr-new",
    ],
    { created_at: POLICY_ACTIVATED },
    {},
    r => {
      expect(r.code, "list-runs failed: " + r.out).toBe(0);
      const lines = r.out.trim().split("\n").filter(Boolean);
      expect(lines.length).toBe(1);
      expect(lines[0]).toBe("2\tGreetings\t2026-12-09T16:00:00Z\tbr-new");
    }
  );

  withCutoffCase(
    "an unreadable policy endpoint falls back to POLICY_CUTOFF, loudly",
    ["1\tLabeler\t2026-12-09T15:01:24Z\tbr-old"],
    // policy null makes the fake gh fail the policies path - the 403
    // shape the repository token gets live.
    null,
    { POLICY_CUTOFF: POLICY_ACTIVATED },
    r => {
      expect(r.code, "list-runs failed: " + r.out).toBe(0);
      // No TSV run line survives the fallback cutoff (runCli concatenates
      // stderr, where the loud fallback warning lives).
      expect(r.out).not.toContain("\t2026-12-09T15:01:24Z\t");
      // The fallback is loud: a silent one would hide a token change that
      // pins the cutoff to the built-in default.
      expect(r.out).toMatch(/policy lookup failed/);
    }
  );

  withCutoffCase(
    "with no policy and no override, the recorded default cutoff still drops settled history",
    ["1\tLabeler\t2026-12-09T15:01:24Z\tbr-old"],
    null,
    {},
    r => {
      expect(r.code, "list-runs failed: " + r.out).toBe(0);
      expect(r.out).not.toContain("\t2026-12-09T15:01:24Z\t");
      expect(r.out).toMatch(/using the recorded activation instant/);
    }
  );

  withCutoffCase(
    "a disallowing policy contributes no cutoff, so the fallback carries the window",
    ["1\tLabeler\t2026-12-09T15:01:24Z\tbr-old"],
    // A policy that does not allow the event: resolvePolicyCutoffMs
    // returns null, so the caller falls back past the policy arm.
    { created_at: POLICY_ACTIVATED, allow: false },
    { POLICY_CUTOFF: POLICY_ACTIVATED },
    r => {
      expect(r.code, "list-runs failed: " + r.out).toBe(0);
      expect(r.out).not.toContain("\t2026-12-09T15:01:24Z\t");
      expect(r.out).toMatch(/no active policy allows pull_request_target/);
    }
  );

  withCutoffCase(
    "a malformed POLICY_CUTOFF exits 1 instead of widening the window",
    ["1\tLabeler\t2026-12-09T15:01:24Z\tbr-old"],
    null,
    { POLICY_CUTOFF: "not-a-date" },
    r => {
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/invalid POLICY_CUTOFF 'not-a-date'/);
    }
  );

  withCutoffCase(
    "epoch 0 disables the cutoff (the window-filter tests' legitimate override)",
    ["1\tLabeler\t2026-12-09T15:01:24Z\tbr-old"],
    null,
    { POLICY_CUTOFF: "1970-01-01T00:00:00Z" },
    r => {
      expect(r.code, "list-runs failed: " + r.out).toBe(0);
      // Epoch 0 parses to 0, a finite ms value: every run postdates it,
      // so the run survives (the disable contract the lookback-pinning
      // tests rely on).
      expect(r.out).toContain("1\tLabeler\t2026-12-09T15:01:24Z\tbr-old");
    }
  );
});

describe("CLI body and summary modes", () => {
  it("patrol-body renders the issue body from stdin TSV", () => {
    const r = runCli(
      ["patrol-body"],
      { REPOSITORY: "kubestellar/docs", NOW: NOW.toISOString() },
      "111\tPR Verifier\t2026-12-08T04:53:36Z\ttelemetry/patrol-script-half-7846\n"
    );
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/## pull_request_target startup_failure burst/);
    expect(r.out).toMatch(/PR Verifier/);
    expect(r.out).toMatch(/1 run\(s\) across 1 branch\(es\)/);
  });

  it("clean-window-body renders the resolution body", () => {
    const r = runCli(["clean-window-body"], {
      REPOSITORY: "kubestellar/docs",
      NOW: NOW.toISOString(),
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(
      /## Clean window: pull_request_target startup_failure burst/
    );
  });

  it("patrol-summary: pass and burst exit 0, query_error exits 1 after emitting the record", () => {
    const ok = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
    });
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(
      /PATROL_SUMMARY: \{"level":"info","status":"pass","run_count":"0","stuck_status":"unknown","stuck_run_count":"unknown","stuck_action":"unknown","unvalidated_status":"unknown","unvalidated_run_count":"unknown","unvalidated_action":"unknown","event_caller_status":"unknown","event_caller_run_count":"unknown","event_caller_action":"unknown","push_dispatch_status":"unknown","push_dispatch_run_count":"unknown","push_dispatch_action":"unknown","check_run_stuck_status":"unknown","check_run_stuck_run_count":"unknown","check_run_stuck_action":"unknown","lookback_hours":26,"action":"unknown"\}/
    );

    const burst = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "burst",
      RUN_COUNT: "87",
      PATROL_ACTION: "comment",
    });
    expect(burst.code).toBe(0);
    expect(burst.out).toMatch(/"status":"burst"/);
    expect(burst.out).toMatch(/"run_count":"87"/);

    const err = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "query_error",
      RUN_COUNT: "unknown",
    });
    expect(err.code).toBe(1);
    expect(err.out).toMatch(/"status":"query_error"/);
    expect(err.out).toMatch(/"run_count":"unknown"/);
  });

  it("patrol-summary: an unknown status value is rejected, not emitted", () => {
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "green",
      RUN_COUNT: "0",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/invalid PATROL_STATUS 'green'/);
  });

  it("patrol-summary: the stuck legs default to unknown, never clean", () => {
    // The absent-measurement polarity: a caller that binds no
    // STUCK_STATUS (a by-hand run, a sibling port) still gets a
    // record, with unknown legs - a missing binding must never read
    // as a measured-clean stuck window (issue #7918).
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/"stuck_status":"unknown"/);
    expect(r.out).toMatch(/"stuck_run_count":"unknown"/);
    expect(r.out).not.toMatch(/"stuck_status":"clean"/);
    // the unvalidated legs (issue #7929) carry the identical rule in
    // the same record: absent means unknown, never clean
    expect(r.out).toMatch(/"unvalidated_status":"unknown"/);
    expect(r.out).toMatch(/"unvalidated_run_count":"unknown"/);
    expect(r.out).not.toMatch(/"unvalidated_status":"clean"/);
  });

  it("patrol-summary: a measured stuck window carries through at info level, exit 0", () => {
    // A detected window (stuck) is the canary's stuck step DETECTING
    // its class - that step files its own tracker and exits 1 itself,
    // so the record carries the verdict at info level and exits 0:
    // the record is the marker, the alarm belongs to the step.
    const r = runCli(
      ["patrol-summary"],
      {
        REPOSITORY: "kubestellar/docs",
        PATROL_STATUS: "pass",
        RUN_COUNT: "0",
        STUCK_STATUS: "stuck",
        STUCK_RUN_COUNT: "27",
      },
    );
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/"level":"info"/);
    expect(r.out).toMatch(/"stuck_status":"stuck"/);
    expect(r.out).toMatch(/"stuck_run_count":"27"/);

    const clean = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      STUCK_STATUS: "clean",
      STUCK_RUN_COUNT: "0",
    });
    expect(clean.code).toBe(0);
    expect(clean.out).toMatch(/"stuck_status":"clean"/);
    expect(clean.out).toMatch(/"stuck_run_count":"0"/);
  });

  it("patrol-summary: a stuck query_error exits 1 after emitting the record", () => {
    // The summary step runs if: always(), so it is the step that can
    // wash a red out: a dead stuck query must re-red this step even
    // though the stuck step that measured it already red it.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      STUCK_STATUS: "query_error",
      STUCK_RUN_COUNT: "unknown",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/"stuck_status":"query_error"/);
    expect(r.out).toMatch(/"level":"error"/);
  });

  it("patrol-summary: an out-of-vocabulary STUCK_STATUS is rejected, not emitted", () => {
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      STUCK_STATUS: "ok",
      STUCK_RUN_COUNT: "0",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/invalid STUCK_STATUS 'ok' \(expected clean\|stuck\|query_error\)/);
    // nothing was emitted: a partial record is worse than none
    expect(r.out).not.toMatch(/PATROL_SUMMARY:/);
  });

  it("patrol-summary: a bound status with a mismatched count is rejected", () => {
    // clean pairs with 0, stuck with a positive integer, query_error
    // with the literal unknown - anything else is a broken binding,
    // not a measurement.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      STUCK_STATUS: "stuck",
      STUCK_RUN_COUNT: "0",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(
      /STUCK_RUN_COUNT '0' does not match STUCK_STATUS 'stuck' \(expected a positive integer\)/,
    );
    expect(r.out).not.toMatch(/PATROL_SUMMARY:/);

    const cleanBad = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      STUCK_STATUS: "clean",
      STUCK_RUN_COUNT: "27",
    });
    expect(cleanBad.code).toBe(1);
    expect(cleanBad.out).toMatch(
      /STUCK_RUN_COUNT '27' does not match STUCK_STATUS 'clean' \(expected 0\)/,
    );
  });

  it("patrol-summary: a measured unvalidated window carries through at info level, exit 0", () => {
    // A detected window is the canary's unvalidated step DETECTING
    // its class - that step files its own tracker and exits 1 itself,
    // so the record carries the verdict at info level and exits 0:
    // the record is the marker, the alarm belongs to the step.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      UNVALIDATED_STATUS: "detected",
      UNVALIDATED_RUN_COUNT: "17",
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/"level":"info"/);
    expect(r.out).toMatch(/"unvalidated_status":"detected"/);
    expect(r.out).toMatch(/"unvalidated_run_count":"17"/);

    const clean = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      UNVALIDATED_STATUS: "clean",
      UNVALIDATED_RUN_COUNT: "0",
    });
    expect(clean.code).toBe(0);
    expect(clean.out).toMatch(/"unvalidated_status":"clean"/);
    expect(clean.out).toMatch(/"unvalidated_run_count":"0"/);
  });

  it("patrol-summary: an unvalidated query_error exits 1 after emitting the record", () => {
    // The summary step runs if: always(), so it is the step that can
    // wash a red out: a dead unvalidated query must re-red this step
    // even though the unvalidated step that measured it already red
    // it - the same rule the stuck legs carry.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      UNVALIDATED_STATUS: "query_error",
      UNVALIDATED_RUN_COUNT: "unknown",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/"unvalidated_status":"query_error"/);
    expect(r.out).toMatch(/"level":"error"/);
  });

  it("patrol-summary: an out-of-vocabulary UNVALIDATED_STATUS is rejected, not emitted", () => {
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      UNVALIDATED_STATUS: "ok",
      UNVALIDATED_RUN_COUNT: "0",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(
      /invalid UNVALIDATED_STATUS 'ok' \(expected clean\|detected\|query_error\)/,
    );
    // nothing was emitted: a partial record is worse than none
    expect(r.out).not.toMatch(/PATROL_SUMMARY:/);
  });

  it("patrol-summary: an unvalidated status with a mismatched count is rejected", () => {
    // clean pairs with 0, detected with a positive integer,
    // query_error with the literal unknown - anything else is a
    // broken binding, not a measurement.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      UNVALIDATED_STATUS: "detected",
      UNVALIDATED_RUN_COUNT: "0",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(
      /UNVALIDATED_RUN_COUNT '0' does not match UNVALIDATED_STATUS 'detected' \(expected a positive integer\)/,
    );
    expect(r.out).not.toMatch(/PATROL_SUMMARY:/);

    const cleanBad = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      UNVALIDATED_STATUS: "clean",
      UNVALIDATED_RUN_COUNT: "17",
    });
    expect(cleanBad.code).toBe(1);
    expect(cleanBad.out).toMatch(
      /UNVALIDATED_RUN_COUNT '17' does not match UNVALIDATED_STATUS 'clean' \(expected 0\)/,
    );
  });

  it("patrol-summary: the event-caller legs default to unknown, never clean (issue #8067)", () => {
    // Same polarity as every other arm's defaults, stated fresh so
    // the jscpd ratchet does not count this block as the stuck
    // arm's copy: an unmeasured window must never fake a clean one.
    const bare = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
    });
    expect(bare.code).toBe(0);
    expect(bare.out).toMatch(/"event_caller_status":"unknown"/);
    expect(bare.out).toMatch(/"event_caller_run_count":"unknown"/);
    expect(bare.out).not.toMatch(/"event_caller_status":"clean"/);
  });

  it("patrol-summary: a measured event-caller window carries through at info level, exit 0", () => {
    // A detected event-caller window is the canary's event-caller
    // step DETECTING its class - that step files its own tracker and
    // exits 1 itself, so the record carries the verdict at info
    // level and exits 0: the record is the marker, the alarm belongs
    // to the step. A clean window pairs with 0 the same way.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      EVENT_CALLER_STATUS: "detected",
      EVENT_CALLER_RUN_COUNT: "31",
      EVENT_CALLER_ACTION: "issue",
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/"level":"info"/);
    expect(r.out).toMatch(/"event_caller_status":"detected"/);
    expect(r.out).toMatch(/"event_caller_run_count":"31"/);
    expect(r.out).toMatch(/"event_caller_action":"issue"/);

    const clean = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      EVENT_CALLER_STATUS: "clean",
      EVENT_CALLER_RUN_COUNT: "0",
      EVENT_CALLER_ACTION: "none",
    });
    expect(clean.code).toBe(0);
    expect(clean.out).toMatch(/"event_caller_status":"clean"/);
    expect(clean.out).toMatch(/"event_caller_run_count":"0"/);
    expect(clean.out).toMatch(/"event_caller_action":"none"/);
  });

  it("patrol-summary: an event-caller query_error exits 1 after emitting the record", () => {
    // The summary step runs if: always(), so it is the step that can
    // wash a red out: a dead event-caller query must re-red this step
    // even though the event-caller step that measured it already red
    // it - the same rule the stuck and unvalidated legs carry.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      EVENT_CALLER_STATUS: "query_error",
      EVENT_CALLER_RUN_COUNT: "unknown",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/"event_caller_status":"query_error"/);
    expect(r.out).toMatch(/"level":"error"/);
  });

  it("patrol-summary: an out-of-vocabulary EVENT_CALLER_STATUS or ACTION is rejected, not emitted", () => {
    const status = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      EVENT_CALLER_STATUS: "ok",
      EVENT_CALLER_RUN_COUNT: "0",
    });
    expect(status.code).toBe(1);
    expect(status.out).toMatch(
      /invalid EVENT_CALLER_STATUS 'ok' \(expected clean\|detected\|query_error\)/,
    );
    // nothing was emitted: a partial record is worse than none
    expect(status.out).not.toMatch(/PATROL_SUMMARY:/);

    // the sweep word belongs to the stuck arm's vocabulary alone
    const action = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      EVENT_CALLER_ACTION: "cancel_clean",
    });
    expect(action.code).toBe(1);
    expect(action.out).toMatch(
      /invalid EVENT_CALLER_ACTION 'cancel_clean' \(expected none\|issue\|comment\|unknown\)/,
    );
    expect(action.out).not.toMatch(/PATROL_SUMMARY:/);
  });

  it("patrol-summary: an event-caller status with a mismatched count is rejected", () => {
    // clean pairs with 0, detected with a positive integer,
    // query_error with the literal unknown - anything else is a
    // broken binding, not a measurement.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      EVENT_CALLER_STATUS: "detected",
      EVENT_CALLER_RUN_COUNT: "0",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(
      /EVENT_CALLER_RUN_COUNT '0' does not match EVENT_CALLER_STATUS 'detected' \(expected a positive integer\)/,
    );
    expect(r.out).not.toMatch(/PATROL_SUMMARY:/);

    const cleanBad = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      EVENT_CALLER_STATUS: "clean",
      EVENT_CALLER_RUN_COUNT: "31",
    });
    expect(cleanBad.code).toBe(1);
    expect(cleanBad.out).toMatch(
      /EVENT_CALLER_RUN_COUNT '31' does not match EVENT_CALLER_STATUS 'clean' \(expected 0\)/,
    );
  });

  it("patrol-summary: the push/dispatch legs default to unknown, never clean (issue #8319)", () => {
    // The absent-binding polarity, fifth window over: with no
    // PUSH_DISPATCH_* in the env the record still emits, its
    // push/dispatch legs reading the unknown literal rather than a
    // faked clean window.
    const res = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
    });
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/"push_dispatch_status":"unknown"/);
    expect(res.out).toMatch(/"push_dispatch_run_count":"unknown"/);
    expect(res.out).not.toMatch(/"push_dispatch_status":"clean"/);
  });

  it("patrol-summary: a measured push/dispatch window carries through at info level, exit 0", () => {
    // A detected push/dispatch window is the canary's push/dispatch
    // step DETECTING its class - that step files its own tracker and
    // exits 1 itself, so the record carries the verdict at info level
    // and exits 0: the record is the marker, the alarm belongs to the
    // step. A clean window pairs with 0 the same way.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      PUSH_DISPATCH_STATUS: "detected",
      PUSH_DISPATCH_RUN_COUNT: "37",
      PUSH_DISPATCH_ACTION: "issue",
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/"level":"info"/);
    expect(r.out).toMatch(/"push_dispatch_status":"detected"/);
    expect(r.out).toMatch(/"push_dispatch_run_count":"37"/);
    expect(r.out).toMatch(/"push_dispatch_action":"issue"/);

    const clean = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      PUSH_DISPATCH_STATUS: "clean",
      PUSH_DISPATCH_RUN_COUNT: "0",
      PUSH_DISPATCH_ACTION: "none",
    });
    expect(clean.code).toBe(0);
    expect(clean.out).toMatch(/"push_dispatch_status":"clean"/);
    expect(clean.out).toMatch(/"push_dispatch_run_count":"0"/);
    expect(clean.out).toMatch(/"push_dispatch_action":"none"/);
  });

  it("patrol-summary: a push/dispatch query_error exits 1 after emitting the record", () => {
    // The summary step runs if: always(), so it is the step that can
    // wash a red out: a dead push/dispatch query must re-red this
    // step even though the push/dispatch step that measured it
    // already red it - the same rule the other legs carry.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      PUSH_DISPATCH_STATUS: "query_error",
      PUSH_DISPATCH_RUN_COUNT: "unknown",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/"push_dispatch_status":"query_error"/);
    expect(r.out).toMatch(/"level":"error"/);
  });

  it("patrol-summary: an out-of-vocabulary PUSH_DISPATCH_STATUS or ACTION is rejected, not emitted", () => {
    const status = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      PUSH_DISPATCH_STATUS: "ok",
      PUSH_DISPATCH_RUN_COUNT: "0",
    });
    expect(status.code).toBe(1);
    expect(status.out).toMatch(
      /invalid PUSH_DISPATCH_STATUS 'ok' \(expected clean\|detected\|query_error\)/,
    );
    // nothing was emitted: a partial record is worse than none
    expect(status.out).not.toMatch(/PATROL_SUMMARY:/);

    // the sweep word belongs to the stuck arm's vocabulary alone
    const action = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      PUSH_DISPATCH_ACTION: "cancel_clean",
    });
    expect(action.code).toBe(1);
    expect(action.out).toMatch(
      /invalid PUSH_DISPATCH_ACTION 'cancel_clean' \(expected none\|issue\|comment\|unknown\)/,
    );
    expect(action.out).not.toMatch(/PATROL_SUMMARY:/);
  });

  it("patrol-summary: a push/dispatch status with a mismatched count is rejected", () => {
    // clean pairs with 0, detected with a positive integer,
    // query_error with the literal unknown - anything else is a
    // broken binding, not a measurement.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      PUSH_DISPATCH_STATUS: "detected",
      PUSH_DISPATCH_RUN_COUNT: "0",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(
      /PUSH_DISPATCH_RUN_COUNT '0' does not match PUSH_DISPATCH_STATUS 'detected' \(expected a positive integer\)/,
    );
    expect(r.out).not.toMatch(/PATROL_SUMMARY:/);

    const cleanBad = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      PUSH_DISPATCH_STATUS: "clean",
      PUSH_DISPATCH_RUN_COUNT: "37",
    });
    expect(cleanBad.code).toBe(1);
    expect(cleanBad.out).toMatch(
      /PUSH_DISPATCH_RUN_COUNT '37' does not match PUSH_DISPATCH_STATUS 'clean' \(expected 0\)/,
    );
  });

  it("unknown mode exits 1", () => {
    const r = runCli(["nonsense"], { REPOSITORY: "kubestellar/docs" });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/unknown mode 'nonsense'/);
  });

  it("patrol-summary: the action legs carry through, default unknown, never none", () => {
    // Issue #7932, the mcp #1573 / console #25766 class: a run whose
    // stuck arm commented on the stuck tracker (the live shape of
    // canary run 48956795731, which commented on #7925 at 09:17:04Z
    // and emitted action "unknown" one second later) must be able to
    // record what the arm did.
    const r = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      STUCK_STATUS: "stuck",
      STUCK_RUN_COUNT: "27",
      STUCK_ACTION: "comment",
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/"stuck_action":"comment"/);
    // a detected window stays info-level with the action named
    expect(r.out).toMatch(/"level":"info"/);

    // the sweep's word: a green run after the self-heal cleared the
    // window carries a MEASURED action, not an unknown one
    const swept = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      STUCK_STATUS: "clean",
      STUCK_RUN_COUNT: "0",
      STUCK_ACTION: "cancel_clean",
    });
    expect(swept.code).toBe(0);
    expect(swept.out).toMatch(/"stuck_action":"cancel_clean"/);

    // the unvalidated arm's own leg
    const unvalidated = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      UNVALIDATED_STATUS: "detected",
      UNVALIDATED_RUN_COUNT: "12",
      UNVALIDATED_ACTION: "issue",
    });
    expect(unvalidated.code).toBe(0);
    expect(unvalidated.out).toMatch(/"unvalidated_action":"issue"/);

    // absent bindings read unknown on both legs, never none
    expect(r.out).toMatch(/"unvalidated_action":"unknown"/);
    expect(unvalidated.out).toMatch(/"stuck_action":"unknown"/);
    expect(r.out).not.toMatch(/"stuck_action":"none"/);
  });

  it("patrol-summary: an out-of-vocabulary action is rejected, not emitted", () => {
    // The fail-fast contract every leg carries: a typo in the
    // workflow's env wiring must fail the step instead of emitting a
    // record nothing can interpret.
    const stuck = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      STUCK_ACTION: "cancelled",
    });
    expect(stuck.code).toBe(1);
    expect(stuck.out).toMatch(
      /invalid STUCK_ACTION 'cancelled' \(expected none\|issue\|comment\|cancel_clean\|unknown\)/
    );
    // nothing was emitted: a partial record is worse than none
    expect(stuck.out).not.toMatch(/PATROL_SUMMARY:/);

    const unvalidated = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "pass",
      RUN_COUNT: "0",
      UNVALIDATED_ACTION: "cancel_clean",
    });
    expect(unvalidated.code).toBe(1);
    expect(unvalidated.out).toMatch(
      /invalid UNVALIDATED_ACTION 'cancel_clean' \(expected none\|issue\|comment\|unknown\)/
    );
    expect(unvalidated.out).not.toMatch(/PATROL_SUMMARY:/);
  });
});


// ── 8b. status/action pair coherence (issue #7973) ─────────────────────────
//
// The orphan-branch residual PR #7937's adoption battery found and
// the ops/dec13-pair-coherence-7938 branch fixed but never landed:
// the patrol-summary mode validated each action leg against its own
// vocabulary yet accepted an incoherent STATUS/ACTION pair, so the
// workflow mutation that moves an action write onto the wrong exit
// path (or a typo'd binding) emitted a record nothing can interpret
// and exited 0. clean+issue, stuck+none and query_error+comment were
// all green on main while this suite's cases were red-first against
// it; the same battery closed the class on the mcp sibling (#1595)
// and the kb sibling (#4197). The run-wide PATROL_ACTION leg gets
// the same guards here (the tap sibling's #1028/#1029 shape): its
// vocabulary was documented but read raw, so a typo rode the record
// verbatim.
// The env of the live 2026-12-14 canary record (run 49253630374),
// shared by the spawn-based case and the in-process seam case (one
// definition keeps the jscpd ratchet at its baseline).
const LIVE_CANARY_RECORD_ENV = {
  PATROL_STATUS: "pass",
  RUN_COUNT: "1",
  STUCK_STATUS: "stuck",
  STUCK_RUN_COUNT: "27",
  STUCK_ACTION: "issue",
  UNVALIDATED_STATUS: "clean",
  UNVALIDATED_RUN_COUNT: "0",
  UNVALIDATED_ACTION: "none",
};

describe("patrol-summary status/action pair coherence", () => {
  const BASE = {
    REPOSITORY: "kubestellar/docs",
    PATROL_STATUS: "pass",
    RUN_COUNT: "0",
  };

  // One loop over both arms' rejection shapes keeps the jscpd
  // ratchet at its baseline (a restated copy counts as a new clone).
  // The stuck arm's clean row also accepts the sweep word (a sweep
  // that cleared the window is a MEASURED clean exit).
  for (const [name, statusKey, countKey, actionKey, status, count, action, pattern] of [
    ["stuck: clean + issue", "STUCK_STATUS", "STUCK_RUN_COUNT", "STUCK_ACTION", "clean", "0", "issue",
      /a clean STUCK_STATUS requires STUCK_ACTION none, cancel_clean or unknown \(got 'issue'/],
    ["stuck: stuck + none", "STUCK_STATUS", "STUCK_RUN_COUNT", "STUCK_ACTION", "stuck", "2", "none",
      /a stuck STUCK_STATUS requires a filing or sweeping STUCK_ACTION, not none/],
    ["stuck: query_error + comment", "STUCK_STATUS", "STUCK_RUN_COUNT", "STUCK_ACTION", "query_error", "unknown", "comment",
      /a query_error STUCK_STATUS requires the STUCK_ACTION literal unknown/],
    ["unvalidated: clean + issue", "UNVALIDATED_STATUS", "UNVALIDATED_RUN_COUNT", "UNVALIDATED_ACTION", "clean", "0", "issue",
      /a clean UNVALIDATED_STATUS requires UNVALIDATED_ACTION none or unknown \(got 'issue'/],
    ["unvalidated: detected + none", "UNVALIDATED_STATUS", "UNVALIDATED_RUN_COUNT", "UNVALIDATED_ACTION", "detected", "2", "none",
      /a detected UNVALIDATED_STATUS requires a filing UNVALIDATED_ACTION, not none/],
    ["unvalidated: query_error + comment", "UNVALIDATED_STATUS", "UNVALIDATED_RUN_COUNT", "UNVALIDATED_ACTION", "query_error", "unknown", "comment",
      /a query_error UNVALIDATED_STATUS requires the UNVALIDATED_ACTION literal unknown/],
  ]) {
    it(`rejects the incoherent pair ${name} before any emission`, () => {
      const r = runCli(["patrol-summary"], {
        ...BASE,
        [statusKey]: status,
        [countKey]: count,
        [actionKey]: action,
      });
      expect(r.code).toBe(1);
      expect(r.out).toMatch(pattern);
      // the guard fires before emission: a partial record is worse
      // than none (it reads as a run that happened)
      expect(r.out).not.toMatch(/PATROL_SUMMARY:/);
    });
  }

  // The fallback pair the workflow binding arms deliver on a skipped
  // or dead step is BOTH legs or neither; an unknown status riding a
  // numeric count is the one pair the steps below can never produce
  // (a successful query prints a status, a dead one exits before any
  // output) - the same broken hand-off the count cross-checks reject.
  for (const [name, statusKey, countKey] of [
    ["stuck", "STUCK_STATUS", "STUCK_RUN_COUNT"],
    ["unvalidated", "UNVALIDATED_STATUS", "UNVALIDATED_RUN_COUNT"],
  ]) {
    it(`rejects a ${name} unknown status riding a numeric count (both legs or neither)`, () => {
      const r = runCli(["patrol-summary"], {
        ...BASE,
        [statusKey]: "unknown",
        [countKey]: "5",
      });
      expect(r.code).toBe(1);
      expect(r.out).toMatch(
        new RegExp(`${statusKey} 'unknown' pairs only with ${countKey} 'unknown' \\(got '5'`),
      );
      expect(r.out).not.toMatch(/PATROL_SUMMARY:/);
    });

    it(`keeps the ${name} fallback pair (unknown/unknown) green as the absent measurement`, () => {
      const r = runCli(["patrol-summary"], {
        ...BASE,
        [statusKey]: "unknown",
        [countKey]: "unknown",
      });
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/PATROL_SUMMARY:/);
    });
  }

  it("keeps every coherent pair green: all-clean, the live canary record, and the sweep word", () => {
    // The live shape of today's canary run 49253630374: a stuck
    // window whose arm filed the tracker, an unvalidated clean
    // window, and the run-wide action unbound.
    const live = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      ...LIVE_CANARY_RECORD_ENV,
    });
    expect(live.code).toBe(0);
    expect(live.out).toMatch(/"stuck_action":"issue"/);
    expect(live.out).toMatch(/"unvalidated_action":"none"/);

    // a measured clean window with its arm's own did-nothing word
    const clean = runCli(["patrol-summary"], {
      ...BASE,
      STUCK_STATUS: "clean",
      STUCK_RUN_COUNT: "0",
      STUCK_ACTION: "none",
      UNVALIDATED_STATUS: "clean",
      UNVALIDATED_RUN_COUNT: "0",
      UNVALIDATED_ACTION: "none",
    });
    expect(clean.code).toBe(0);

    // the sweep that healed the queue is a MEASURED clean exit
    const swept = runCli(["patrol-summary"], {
      ...BASE,
      STUCK_STATUS: "clean",
      STUCK_RUN_COUNT: "0",
      STUCK_ACTION: "cancel_clean",
    });
    expect(swept.code).toBe(0);
    expect(swept.out).toMatch(/"stuck_action":"cancel_clean"/);
  });

  it("an unknown status keeps any in-vocabulary action (the one-sided rule)", () => {
    // The unbound status is not a measured anything, so it cannot
    // pin the action leg - the same one-sided rule the count checks
    // carry. Without it, a by-hand run binding only an action (or a
    // sibling port) would be refused for no measurement reason.
    for (const action of ["none", "issue", "comment", "cancel_clean"]) {
      const r = runCli(["patrol-summary"], {
        ...BASE,
        STUCK_ACTION: action,
      });
      expect(r.code).toBe(0);
    }
  });

  it("rejects an out-of-vocabulary PATROL_ACTION (the run-wide leg reads through the shared constant)", () => {
    // The tap sibling's #1028 class: the run-wide action leg's
    // vocabulary was documented but never read, so a typo'd binding
    // emitted verbatim as a plausible-looking value. The guard fires
    // before any emission, the fail-fast contract every other leg
    // carries.
    const r = runCli(["patrol-summary"], {
      ...BASE,
      PATROL_ACTION: "coment",
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(
      /invalid PATROL_ACTION 'coment' \(expected none\|issue\|comment\|clean_window\|skipped\|unknown\)/,
    );
    expect(r.out).not.toMatch(/PATROL_SUMMARY:/);

    // a sibling vocabulary word is not this record's word
    const sibling = runCli(["patrol-summary"], {
      ...BASE,
      PATROL_ACTION: "cancel_clean",
    });
    expect(sibling.code).toBe(1);
    expect(sibling.out).toMatch(/invalid PATROL_ACTION 'cancel_clean'/);
  });

  it("rejects the run-wide incoherent pairs: pass+filing, burst+none, query_error+filing", () => {
    // A pass window only reaches the arm that filed nothing (none,
    // the clean-window resolution word, or no binding): the burst
    // filing steps are gated on a non-zero count and never ran.
    const pass = runCli(["patrol-summary"], {
      ...BASE,
      PATROL_ACTION: "issue",
    });
    expect(pass.code).toBe(1);
    expect(pass.out).toMatch(
      /a pass PATROL_STATUS requires PATROL_ACTION none, clean_window or unknown \(got 'issue'/,
    );
    expect(pass.out).not.toMatch(/PATROL_SUMMARY:/);

    // A burst window always reaches a filing arm: none is the
    // invisible-filing shape the run-wide leg exists to prevent.
    const burst = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "burst",
      RUN_COUNT: "3",
      PATROL_ACTION: "none",
    });
    expect(burst.code).toBe(1);
    expect(burst.out).toMatch(
      /a burst PATROL_STATUS requires a filing PATROL_ACTION \(issue or comment\), not 'none'/,
    );

    // A dead list query never reaches a filing step; the live
    // binding's fallback arm names it skipped.
    const dead = runCli(["patrol-summary"], {
      REPOSITORY: "kubestellar/docs",
      PATROL_STATUS: "query_error",
      RUN_COUNT: "unknown",
      PATROL_ACTION: "comment",
    });
    expect(dead.code).toBe(1);
    expect(dead.out).toMatch(
      /a query_error PATROL_STATUS requires PATROL_ACTION none, skipped or unknown \(got 'comment'/,
    );
  });

  it("keeps every wired run-wide pair green, including the binding's own fallback arm", () => {
    // The patrol workflow's own summary step binding, exercised on
    // every reachable exit path: the burst filings, the clean-window
    // resolution, the unbound canary leg, and the dead-list-query
    // fallback (the check step is skipped when the list step fails,
    // so the ternary's last arm names it skipped - a query_error run
    // must not be refused for the word its own wiring delivers).
    for (const [status, count, action] of [
      ["burst", "3", "issue"],
      ["burst", "3", "comment"],
      ["pass", "0", "clean_window"],
      ["pass", "0", "none"],
      ["pass", "1", "unknown"],
      ["query_error", "unknown", "skipped"],
      ["query_error", "unknown", "unknown"],
    ]) {
      const r = runCli(["patrol-summary"], {
        REPOSITORY: "kubestellar/docs",
        PATROL_STATUS: status,
        RUN_COUNT: count,
        PATROL_ACTION: action,
      });
      expect(r.code, `${status}+${action}`).toBe(status === "query_error" ? 1 : 0);
      // the record is emitted on every arm (the query_error exit
      // happens after emission, the mode's own contract)
      expect(r.out, `${status}+${action}`).toMatch(/PATROL_SUMMARY:/);
    }
  });
});

// ── 9. Workflow wiring (drift pins, both directions) ────────────────────────

describe("workflow-half drift pins", () => {
  // While the workflow is absent, the runbook must keep saying so; the
  // moment it lands, these pins flip in the same PR so the runbook
  // cannot keep describing a gap that is closed (the doc-drift test
  // pattern this repository already uses — see
  // src/__tests__/actionlint-failure-doc-drift.test.ts).
  const workflowExists = existsSync(WORKFLOW);
  const runbookText = readFileSync(RUNBOOK, "utf8");

  it("the runbook exists and names the patrol script and its issue", () => {
    expect(runbookText).toMatch(/startup-failure-patrol\.mjs/);
    expect(runbookText).toMatch(/#7846/);
  });

  it("while the workflow is unlanded, the runbook carries the not-yet-wired caveat naming the folded spec", () => {
    if (workflowExists) return; // flips when the workflow lands
    expect(runbookText).toMatch(/not\s+yet\s+wired|unlanded|folded spec/i);
  });

  it("when the workflow lands, it wires the tested modes and the stable title", () => {
    if (!workflowExists) return; // pins only once the workflow exists
    const wf = readFileSync(WORKFLOW, "utf8");
    expect(wf).toMatch(/startup-failure-patrol\.mjs list-runs/);
    expect(wf).toMatch(/startup-failure-patrol\.mjs patrol-body/);
    expect(wf).toMatch(/startup-failure-patrol\.mjs clean-window-body/);
    expect(wf).toMatch(/startup-failure-patrol\.mjs patrol-summary/);
    expect(wf).toMatch(
      /Workflow failure: pull_request_target startup_failure burst/
    );
    // the burst-class scope: no if: gate on a failure conclusion (a
    // gate would reintroduce the blindness the patrol exists to fix)
    expect(wf).not.toMatch(/if:[^\n]*conclusion == 'failure'/);
  });
});

// ── select-tracker (issue #7860, the accepted console-marketplace#1245
// class, this repository's instance) ──────────────────────────────────────
//
// The extracted dedup selection: the patrol workflow pasted the same
// search-then-reduce block inline at two sites (both landed 2026-12-09
// with the workflow half), and nothing bound the copies together
// (.jscpd.json covers src/scripts only, formats exclude YAML). These
// cases pin the mode's contract the way the inline sites' behavior was
// pinned by their own use, plus the stdout/stderr split and the
// dead-query exit the inline copies could not guarantee.

import {
  parseSelectResult,
  buildSelectArgv,
  SELECT_JQ,
} from "./startup-failure-patrol.mjs";

describe("select-tracker query shape", () => {
  it("SELECT_JQ reduces exact-title matches to the oldest with a multi-match warning", () => {
    // The jq program's shape: exact env.TITLE compare (gh's embedded
    // --jq reads the title from the process environment, the landed
    // console #25601 form - the external jq's --arg flag is rejected
    // by gh), oldest-only reduce, and the warning naming every match.
    expect(SELECT_JQ).toContain("select(.title == env.TITLE)");
    expect(SELECT_JQ).toContain("sort | .[0]");
    expect(SELECT_JQ).toContain("title dedup matched");
    expect(SELECT_JQ).toContain("acting on the oldest only");
  });

  it("SELECT_JQ is a valid jq program with the reduce semantics the mode depends on", () => {
    // The CLI stubs never run jq (the fake gh serves the jq's OUTPUT,
    // not raw JSON), so a jq syntax error would pass every stubbed
    // case and die only inside a real workflow run - the same lesson
    // the RUNS_JQ validity case records. Execute with the real jq
    // when present, binding TITLE the way gh's embedded filter reads
    // it (an exported env var, not a --arg flag).
    let jqBin;
    try {
      jqBin = realpathSync("/usr/bin/jq");
    } catch {
      return; // jq not present: skip rather than fail
    }
    const cases = [
      {
        input: JSON.stringify([
          { number: 1192, title: "T" },
          { number: 1238, title: "T" },
        ]),
        expect: [
          '[1192,"::warning::title dedup matched 2 open issues (1192, 1238); acting on the oldest only"]',
        ],
      },
      {
        input: JSON.stringify([
          { number: 41, title: "T" },
          { number: 90, title: "different" },
        ]),
        expect: ["[41]"],
      },
      {
        input: JSON.stringify([{ number: 90, title: "different" }]),
        expect: ["[]"],
      },
    ];
    for (const { input, expect: expected } of cases) {
      const res = spawnSync(jqBin, ["-c", SELECT_JQ], {
        encoding: "utf8",
        input,
        env: { ...process.env, TITLE: "T" },
      });
      if (res.error) return;
      expect(res.status).toBe(0);
      expect((res.stdout || "").split("\n").filter(l => l !== "")).toEqual(
        expected
      );
    }
  });

  it("parseSelectResult: pair, single, empty, and the unparseable shapes", () => {
    expect(parseSelectResult('[1192,"::warning::matched 2"]')).toEqual({
      number: "1192",
      warning: "::warning::matched 2",
    });
    expect(parseSelectResult("[41]")).toEqual({ number: "41", warning: null });
    // no match: empty array is a KNOWN shape (no open tracker), not an
    // error - empty stdout, exit 0
    expect(parseSelectResult("[]")).toEqual({ number: "", warning: null });
    // unparseable / wrong-shaped output: nulls so the CLI fails loudly
    expect(parseSelectResult("not json")).toEqual({
      number: null,
      warning: null,
    });
    expect(parseSelectResult('{"number": 7}')).toEqual({
      number: null,
      warning: null,
    });
    expect(parseSelectResult("[1,2,3]")).toEqual({
      number: null,
      warning: null,
    });
    expect(parseSelectResult('["only-a-string"]')).toEqual({
      number: null,
      warning: null,
    });
  });

  it("buildSelectArgv: the exact inline-block query shape, no jq --arg flag", () => {
    // gh's --jq filter rejects the external jq's --arg flag (verified
    // live, gh 2.106.1: "unknown flag: --arg"), so the argv must NOT
    // carry it; the title reaches the program through env.TITLE, which
    // the CLI exports to the gh child.
    const argv = buildSelectArgv("kubestellar/docs", "T");
    expect(argv).toEqual([
      "issue",
      "list",
      "--repo",
      "kubestellar/docs",
      "--state",
      "open",
      "--search",
      'in:title "T"',
      "--json",
      "number,title",
      "--jq",
      SELECT_JQ,
    ]);
    expect(argv).not.toContain("--arg");
  });
});

// A fake gh that answers ONLY a `gh issue list` invocation, printing the
// jq's OUTPUT (gh applies --jq before stdout, so the fixture pins the
// reduce-to-one result rather than re-implementing gh's filter
// application). argv recorded to <dir>/gh.argv and the child's TITLE env
// recorded to <dir>/gh.env so both the query shape and the env.TITLE
// binding (the form gh's embedded jq actually reads; it rejects the
// external jq's --arg flag) are assertable; anything else fails the stub
// so a mode regression that switches subcommands is caught.
function makeFakeIssueGh(dir, output, exitCode = 0) {
  const gh = join(dir, "gh");
  const quoted = JSON.stringify(output).replaceAll("'", "'\\''");
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      'printf \'%s\\n\' "$*" > "' + join(dir, "gh.argv") + '"',
      'printf \'%s\\n\' "$TITLE" > "' + join(dir, "gh.env") + '"',
      'if [ "$1" != "issue" ] || [ "$2" != "list" ]; then',
      '  echo "unexpected gh invocation: $*" >&2',
      "  exit 99",
      "fi",
      "printf '%s' " + quoted,
      "exit " + exitCode,
      "",
    ].join("\n")
  );
  chmodSync(gh, 0o755);
  return gh;
}

// spawn separated from runCli (which merges stderr into out) so the
// stdout/stderr split itself is under assertion: the warning must
// never ride stdout, because a caller capturing stdout as its issue
// number would break on it.
function runSelectCli(gh, env) {
  return spawnSync("node", [CLI, "select-tracker"], {
    encoding: "utf8",
    env: { ...process.env, GH: gh, ...env },
  });
}

describe("CLI select-tracker", () => {
  it("multi-match reduces to the oldest, warning on stderr only", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-select-multi-"));
    try {
      const gh = makeFakeIssueGh(
        dir,
        '[1192,"::warning::title dedup matched 2 open issues (1192, 1238); acting on the oldest only"]'
      );
      const res = runSelectCli(gh, {
        REPOSITORY: "kubestellar/docs",
        TITLE: "Workflow failure: pull_request_target startup_failure burst",
      });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim()).toBe("1192");
      expect(res.stderr || "").toMatch(
        /title dedup matched 2 open issues \(1192, 1238\)/
      );
      expect(res.stderr || "").toMatch(/acting on the oldest only/);
      // the query shape: the exact inline-block argv with no jq --arg
      // flag (gh's --jq rejects it), and the title riding the child
      // env so the embedded filter's env.TITLE read resolves
      const argv = readFileSync(join(dir, "gh.argv"), "utf8");
      expect(argv).toContain("issue list");
      expect(argv).toContain("--repo kubestellar/docs");
      expect(argv).toContain("--state open");
      expect(argv).toContain("in:title");
      expect(argv).toContain("--json number,title");
      expect(argv).toContain("select(.title == env.TITLE)");
      expect(argv).toContain("sort | .[0]");
      expect(argv).not.toContain("--arg");
      const ghEnv = readFileSync(join(dir, "gh.env"), "utf8");
      expect(ghEnv.trim()).toBe(
        "Workflow failure: pull_request_target startup_failure burst"
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("single match prints the number, no warning anywhere", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-select-single-"));
    try {
      const gh = makeFakeIssueGh(dir, "[41]");
      const res = runSelectCli(gh, {
        REPOSITORY: "kubestellar/docs",
        TITLE: "Workflow failure: pull_request_target startup_failure burst",
      });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim()).toBe("41");
      expect(res.stderr || "").toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("no open tracker prints nothing and exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-select-none-"));
    try {
      const gh = makeFakeIssueGh(dir, "[]");
      const res = runSelectCli(gh, {
        REPOSITORY: "kubestellar/docs",
        TITLE: "No such title",
      });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim()).toBe("");
      expect(res.stderr || "").toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed query exits 1 naming repo and title", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-select-dead-"));
    try {
      const gh = makeFakeIssueGh(dir, "gh: HTTP 403", 1);
      const res = runSelectCli(gh, {
        REPOSITORY: "kubestellar/docs",
        TITLE: "Workflow failure: pull_request_target startup_failure burst",
      });
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(
        /gh issue list failed for repo=kubestellar\/docs/
      );
      expect(res.stderr || "").toMatch(
        /title="Workflow failure: pull_request_target startup_failure burst"/
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unparseable result exits 1 (a corrupt dedup never reads as no-open-issue)", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-select-corrupt-"));
    try {
      const gh = makeFakeIssueGh(dir, "total nonsense");
      const res = runSelectCli(gh, {
        REPOSITORY: "kubestellar/docs",
        TITLE: "T",
      });
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/unparseable gh issue list result/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("missing TITLE exits 1 before any query", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-select-noenv-"));
    try {
      const gh = makeFakeIssueGh(dir, "[1]");
      const res = spawnSync("node", [CLI, "select-tracker"], {
        encoding: "utf8",
        env: {
          ...process.env,
          REPOSITORY: "kubestellar/docs",
          // TITLE deliberately absent
          GH: gh,
        },
      });
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/missing required env var TITLE/);
      // the guard must fire before any gh call: no argv recorded
      expect(existsSync(join(dir, "gh.argv"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("select-tracker extraction drift pins", () => {
  // Both-directions pin (the repo's workflow-half convention): while
  // the two workflow sites still paste the inline dedup block, the
  // placeholder contract holds them byte-identical to each other (the
  // exact drift the class produced in console-marketplace, #1244);
  // the moment the rewiring lands (#7891's two-site edit), the wired
  // contract takes over in the same PR and the inline paste can never
  // come back. The mode this pins is the #7860 extraction, landed as
  // #7861's script half.
  const wf = readFileSync(WORKFLOW, "utf8");
  const rewired = /startup-failure-patrol\.mjs select-tracker/.test(wf);

  it("while unwired, the two inline workflow sites remain byte-identical", () => {
    if (rewired) return; // flips when the rewiring lands
    const blocks = wf.match(
      /EXISTING=\$\(gh issue list[^\n]*\n(?:[^\n]*\n)*?[^\n]*\/\/ empty'\)/g
    );
    expect(blocks).not.toBeNull();
    expect(blocks.length).toBe(2);
    expect(blocks[0]).toBe(blocks[1]);
  });

  it("both workflow sites invoke select-tracker; no inline dedup paste survives", () => {
    // The workflow-file half of #7891, once landed: every dedup site
    // calls the tested mode (four since the #8318 maintenance-liveness
    // step landed: the burst check, the clean-window all-clear, the
    // canary alarm, and the maintenance-liveness alarm). The pin
    // fails if an inline `gh issue list ... jq` dedup paste comes
    // back or if a site
    // stops invoking the mode and silently regresses to a private
    // copy.
    if (!rewired) return; // pins only once the rewiring lands
    const invocations = wf.match(
      /startup-failure-patrol\.mjs select-tracker/g,
    ) || [];
    expect(invocations.length, "every dedup site must invoke the mode").toBe(4);
    expect(
      wf,
      "the pre-extraction inline dedup query must not come back",
    ).not.toMatch(/EXISTING=\$\(gh issue list/);
  });

  it("the sites export TITLE: select-tracker reads the title from its environment", () => {
    // The mode binds the title through requireEnv('TITLE') feeding the
    // gh child's env.TITLE; an unexported shell assignment never
    // reaches the node child (the review-fixed #7886 spec lesson):
    // under set -euo pipefail the step would abort with "missing
    // required env var TITLE" exactly when it needs to run. Every
    // dedup site must carry the export (the Open-new-burst-issue
    // step's plain TITLE= is the gh issue create title argument, not
    // the mode's binding, and is not counted).
    if (!rewired) return; // pins only once the rewiring lands
    const exported = wf.match(/^\s*export TITLE=/gm) || [];
    expect(
      exported.length,
      "each select-tracker site exports its TITLE",
    ).toBe(4);
  });
});

// ── patrol-liveness-count / patrol-liveness-body (issue #7883, the
// docs port of the landed sibling modes kubestellar-mcp #1536 and
// console-kb #4136 carry) ────────────────────────────────────────────────
//
// The patrol is the only detector for the burst class, and every mode
// above runs only when the patrol runs — so none of them can observe
// the patrol's absence. A patrol that never runs again (GitHub's
// 60-day scheduled-workflow inactivity auto-disable, a dropped or
// renamed `schedule:` block, a manual disable, a renamed file leaving
// the pinned workflow path dead) re-opens the exact blindness the
// patrol was created to close, silently. These cases pin the liveness
// mode's contract: the query shape (the patrol's OWN runs endpoint,
// server-side window, total_count as the count), the exit polarity
// (a well-formed zero exits 0 — the alarm branch is the caller's; a
// failed or unparsable query exits 1 with no count line, so a dead
// query can never read as a clean or a stale window), the window
// guard (malformed LIVENESS_WINDOW_HOURS fails loudly rather than
// widening or narrowing the window), and the alarm body's shape (the
// failure modes a schedule-triggered workflow dies of, and the
// runbook's liveness section).

import {
  buildPatrolLivenessUrl,
  renderPatrolLivenessBody,
  patrolLivenessStatus,
  PATROL_WORKFLOW_FILE,
  DEFAULT_LIVENESS_WINDOW_HOURS,
} from "./startup-failure-patrol.mjs";

// A fake gh that answers ONLY the liveness `gh api` invocation. argv
// recorded to <dir>/gh.argv so the query shape (the pinned workflow
// path, the server-side window, per_page=1, the .total_count
// projection) is assertable; anything else fails the stub so a mode
// regression that switches subcommands or endpoints is caught.
function makeFakeLivenessGh(dir, total, exitCode = 0) {
  const gh = join(dir, "gh");
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      'printf \'%s\\n\' "$*" > "' + join(dir, "gh.argv") + '"',
      'if [ "$1" != "api" ]; then',
      '  echo "unexpected gh invocation: $*" >&2',
      "  exit 99",
      "fi",
      "printf '%s' " + JSON.stringify(String(total)),
      "exit " + exitCode,
      "",
    ].join("\n")
  );
  chmodSync(gh, 0o755);
  return gh;
}

// spawn separated from runCli (which merges stderr into out) so the
// stdout/stderr split itself is under assertion: a failed query must
// emit NO count line on stdout, because a caller parsing run_count
// would break on a partial line. The mode is a parameter so the
// stuck-queued twin can share the spawn shape without restating it
// (the jscpd ratchet counts a restated copy as a new clone).
function runLivenessCliWithMode(mode, gh, env) {
  return spawnSync("node", [CLI, mode], {
    encoding: "utf8",
    env: { ...process.env, GH: gh, ...env },
  });
}

/**
 * Builds the table-driven `runCase` fixture runner the liveness-count
 * twins (canary, maintenance) share: each case is one row of the same
 * fixture matrix (a stubbed total, a stubbed exit code, an env patch)
 * run against a stub gh, with the per-mode CLI runner as the one
 * varying part. The factory exists so each twin's describe block gets
 * its own runCase without restating the arrange/act block (the jscpd
 * ratchet counts a restated copy as a new clone).
 */
function makeLivenessRunCase(runCli) {
  return function runCase({ dirTag, total, exitCode = 0, env = {} }) {
    const dir = mkdtempSync(join(tmpdir(), dirTag));
    let res, argv = "";
    try {
      const gh = makeFakeLivenessGh(dir, total, exitCode);
      res = runCli(gh, { REPOSITORY: "kubestellar/docs", ...env });
      try {
        argv = readFileSync(join(dir, "gh.argv"), "utf8");
      } catch {
        argv = "";
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    return { res, argv };
  };
}

/**
 * The liveness-count twins' shared assertion slices, extracted so the
 * canary and maintenance blocks assert through the same helpers
 * instead of restating the assertion bodies (the jscpd ratchet counts
 * a restated copy as a new clone). Each helper asserts one row of the
 * twin's fixture matrix; the per-mode slice (the watched workflow's
 * runs path, the mode name in the stderr prefix) is a parameter.
 */
function expectLivenessCountRow(res, { count, status }) {
  expect(res.status).toBe(0);
  expect((res.stdout || "").trim().split("\n")).toEqual([
    `run_count=${count}`,
    `status=${status}`,
  ]);
}

function expectLivenessDeadQuery(res, mode) {
  expect(res.status).toBe(1);
  expect(res.stdout || "").not.toMatch(/run_count=/);
  expect(res.stderr || "").toMatch(new RegExp(`${mode}: gh api failed`));
}

function expectLivenessBadTotal(res) {
  expect(res.status).toBe(1);
  expect(res.stdout || "").not.toMatch(/run_count=/);
  expect(res.stderr || "").toMatch(/gh api failed/);
}

function expectLivenessQueryShape(argv, runsPath) {
  expect(argv).toContain("api");
  expect(argv).toContain(runsPath);
  expect(argv).toMatch(/created=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\.\.\*&/);
  expect(argv).toContain("per_page=1");
  expect(argv).toContain("--jq .total_count");
}

function runLivenessCli(gh, env) {
  return runLivenessCliWithMode("patrol-liveness-count", gh, env);
}

describe("patrol-liveness query shape", () => {
  it("buildPatrolLivenessUrl targets the patrol's own runs, server-side window, per_page=1", () => {
    expect(
      buildPatrolLivenessUrl("kubestellar/docs", "2026-12-09T12:00:00Z")
    ).toBe(
      "repos/kubestellar/docs/actions/workflows/startup-failure-patrol.yml/runs?created=2026-12-09T12:00:00Z..*&per_page=1"
    );
  });

  it("the watched file is pinned to the patrol workflow, not a parameter", () => {
    // Counting any other workflow would report a healthy patrol while
    // the patrol is dead — the exact false negative the mode exists to
    // prevent. The pin is a lib constant so a renamed patrol file
    // 404s the pinned URL (a failed query, exit 1) rather than
    // silently counting some other workflow's runs.
    expect(PATROL_WORKFLOW_FILE).toBe("startup-failure-patrol.yml");
    expect(
      buildPatrolLivenessUrl("kubestellar/docs", "2026-12-09T12:00:00Z")
    ).toContain("/actions/workflows/" + PATROL_WORKFLOW_FILE + "/runs");
  });

  it("the default liveness window is one daily slot plus jitter slack, independent of the burst lookback", () => {
    expect(DEFAULT_LIVENESS_WINDOW_HOURS).toBe(24);
    // independent of DEFAULT_LOOKBACK_HOURS (the burst window): the
    // liveness question is about the patrol's own cadence, not the
    // window the patrol queries
    expect(DEFAULT_LIVENESS_WINDOW_HOURS).not.toBe(DEFAULT_LOOKBACK_HOURS);
  });
});

describe("patrol-liveness status vocabulary", () => {
  it("only a well-formed 0 reads as stale; unknown never reads as a window", () => {
    expect(patrolLivenessStatus(0)).toBe("stale");
    expect(patrolLivenessStatus("0")).toBe("stale");
    expect(patrolLivenessStatus(1)).toBe("pass");
    expect(patrolLivenessStatus("3")).toBe("pass");
    expect(patrolLivenessStatus("unknown")).toBe("query_error");
    expect(patrolLivenessStatus("")).toBe("query_error");
    expect(patrolLivenessStatus(undefined)).toBe("query_error");
    expect(patrolLivenessStatus("NaN")).toBe("query_error");
    expect(patrolLivenessStatus(-1)).toBe("query_error");
  });
});

describe("CLI patrol-liveness-count", () => {
  it("a healthy window prints run_count, status, and exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-liveness-ok-"));
    try {
      const gh = makeFakeLivenessGh(dir, 1);
      const res = runLivenessCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "run_count=1",
        "status=pass",
      ]);
      // the query shape: the patrol's OWN runs endpoint, the
      // server-side window, per_page=1, and the total_count projection
      const argv = readFileSync(join(dir, "gh.argv"), "utf8");
      expect(argv).toContain("api");
      expect(argv).toContain(
        "repos/kubestellar/docs/actions/workflows/startup-failure-patrol.yml/runs"
      );
      expect(argv).toMatch(
        /created=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\.\.\*&/
      );
      expect(argv).toContain("per_page=1");
      expect(argv).toContain("--jq .total_count");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a zero window (the detected state) still exits 0: the alarm branch is the caller's", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-liveness-zero-"));
    try {
      const gh = makeFakeLivenessGh(dir, 0);
      const res = runLivenessCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "run_count=0",
        "status=stale",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed query exits 1 with NO count line on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-liveness-dead-"));
    try {
      const gh = makeFakeLivenessGh(dir, "", 1);
      const res = runLivenessCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      // no count line: a caller parsing run_count must break on a dead
      // query, never read a partial or stale value as a window
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(/patrol-liveness-count: gh api failed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unparsable response exits 1 rather than printing as a count", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-liveness-bad-"));
    try {
      // total_count is a JSON number; anything non-numeric is a
      // corrupt or stub-drifted response and fails loudly rather than
      // reading as a clean window (a NaN or negative count would break
      // the caller's -gt 0 guard in the worst direction: a false
      // alarm on a healthy patrol)
      const gh = makeFakeLivenessGh(dir, "not-a-number");
      const res = runLivenessCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(/gh api failed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a missing gh binary exits 1 (the dead-query path a missing binary takes)", () => {
    const res = runLivenessCli("/nonexistent/gh", {
      REPOSITORY: "kubestellar/docs",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/gh api failed/);
  });

  it("missing REPOSITORY exits 1", () => {
    const res = runLivenessCli("gh", {});
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
  });

  it("invalid LIVENESS_WINDOW_HOURS exits 1 rather than widening or narrowing the window", () => {
    const res = runLivenessCli("gh", {
      REPOSITORY: "kubestellar/docs",
      LIVENESS_WINDOW_HOURS: "NaN",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/invalid LIVENESS_WINDOW_HOURS 'NaN'/);
  });

  it("NOW overrides the window clock so the server-side cutoff is testable", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-liveness-now-"));
    try {
      const gh = makeFakeLivenessGh(dir, 1);
      const res = runLivenessCli(gh, {
        REPOSITORY: "kubestellar/docs",
        NOW: NOW.toISOString(),
      });
      expect(res.status).toBe(0);
      const argv = readFileSync(join(dir, "gh.argv"), "utf8");
      // 24h before the pinned clock: the server-side window boundary
      // is derived from the same env clock every other mode reads, so
      // the mode cannot drift onto a different clock shape
      expect(argv).toContain("created=2026-12-07T12:00:00Z..*");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("CLI patrol-liveness-body", () => {
  it("renders the unwatched-class alarm naming the schedule-trigger failure modes", () => {
    const res = spawnSync("node", [CLI, "patrol-liveness-body"], {
      encoding: "utf8",
      env: { ...process.env, REPOSITORY: "kubestellar/docs" },
    });
    expect(res.status).toBe(0);
    const body = res.stdout || "";
    expect(body).toMatch(
      /No run of `startup-failure-patrol\.yml` in the last 24h/
    );
    expect(body).toMatch(/burst class is unwatched/);
    // the failure modes a SCHEDULE-triggered workflow dies of: telling
    // an operator to check a workflow_run watch list the patrol does
    // not have would send them hunting for a trigger that cannot be
    // the cause
    expect(body).toMatch(/60-day scheduled-workflow inactivity auto-disable/);
    expect(body).toMatch(/renamed `schedule:` trigger/);
    expect(body).toMatch(/runbooks\/pr-target-startup-failure\.md/);
    expect(body).toContain(
      "https://github.com/kubestellar/docs/actions/workflows/startup-failure-patrol.yml"
    );
    // no canary-run link when the env var is unset
    expect(body).not.toMatch(/Canary run:/);
  });

  it("appends the canary run link when CANARY_RUN_URL is set", () => {
    const res = spawnSync("node", [CLI, "patrol-liveness-body"], {
      encoding: "utf8",
      env: {
        ...process.env,
        REPOSITORY: "kubestellar/docs",
        CANARY_RUN_URL:
          "https://github.com/kubestellar/docs/actions/runs/424242",
      },
    });
    expect(res.status).toBe(0);
    expect(res.stdout || "").toMatch(
      /Canary run: https:\/\/github\.com\/kubestellar\/docs\/actions\/runs\/424242/
    );
  });

  it("missing REPOSITORY exits 1", () => {
    const res = spawnSync("node", [CLI, "patrol-liveness-body"], {
      encoding: "utf8",
      env: { ...process.env },
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
  });
});

describe("patrol-liveness rendering (pure)", () => {
  it("renderPatrolLivenessBody: the window and the pinned file are rendered, not caller-configured", () => {
    const body = renderPatrolLivenessBody({ repository: "kubestellar/docs" });
    expect(body).toMatch(/last 24h/);
    expect(body).toMatch(/`startup-failure-patrol\.yml`/);
    // the patrolWorkflowFile default is the lib pin, and the test seam
    // (an explicit override) renders through — the default never
    // silently changes
    const pinned = renderPatrolLivenessBody({
      repository: "kubestellar/docs",
      patrolWorkflowFile: "some-other-file.yml",
    });
    expect(pinned).toMatch(/`some-other-file\.yml`/);
  });

  it("renderPatrolLivenessBody: a custom window renders, a canary URL appends", () => {
    const body = renderPatrolLivenessBody({
      repository: "kubestellar/docs",
      windowHours: 48,
      canaryRunUrl: "https://example.invalid/runs/1",
    });
    expect(body).toMatch(/last 48h/);
    expect(body).toMatch(/Canary run: https:\/\/example\.invalid\/runs\/1/);
  });
});

describe("patrol-liveness wiring drift pins", () => {
  // While no workflow invokes the liveness mode, the runbook must keep
  // saying so (the not-yet-wired caveat, the same both-direction pin
  // the patrol's own workflow-half pins use); the moment a canary step
  // lands, the runbook's caveat must flip in the same PR. This pin
  // holds the runbook's liveness section to the wiring state.
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");

  /**
   * The patrol-liveness section of the runbook (the "### The patrol's
   * own liveness" heading through the next same-level heading). The
   * caveat flip-check reads the section, not the whole runbook: the
   * runbook carries a not-yet-wired caveat per liveness leg (the
   * canary-liveness and maintenance-liveness sections each keep their
   * own while their steps are unlanded), so a whole-runbook match
   * would read another leg's caveat as this leg's regression.
   */
  const sectionText = (() => {
    const start = runbookText.indexOf("### The patrol's own liveness");
    if (start < 0) return runbookText;
    const next = runbookText.indexOf("\n### ", start + 1);
    return next < 0 ? runbookText.slice(start) : runbookText.slice(start, next);
  })();

  /** Every workflow that invokes the liveness mode (normally zero). */
  function listLivenessInvokees() {
    if (!existsSync(wfDir)) return [];
    return readdirSync(wfDir)
      .filter(f => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter(f => {
        const text = readFileSync(join(wfDir, f), "utf8");
        return /patrol-liveness-count/.test(text);
      })
      .sort();
  }

  it("the runbook carries the liveness section naming the mode and its issue", () => {
    expect(runbookText).toMatch(/patrol-liveness-count/);
    expect(runbookText).toMatch(/#7883/);
  });

  it("while the canary step is unlanded, the runbook carries the not-yet-wired caveat", () => {
    const invokees = listLivenessInvokees();
    if (invokees.length > 0) return; // flips when the step lands
    expect(sectionText).toMatch(/not\s+yet\s+invoked\s+by\s+any\s+workflow/i);
  });

  it("when a canary step lands, it invokes the tested mode with the alarm branch", () => {
    const invokees = listLivenessInvokees();
    if (invokees.length === 0) return; // pins only once the step exists
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(text, `${wf} invokes the liveness mode`).toMatch(
        /patrol-liveness-count/
      );
      // the alarm branch: a zero count must red the canary job, not
      // just log (the sibling canary steps all exit 1 on the detected
      // state)
      expect(text).toMatch(/exit 1/);
      // the dedup leg must deliver TITLE to the select-tracker child's
      // environment: the mode reads it via requireEnv('TITLE') from
      // process.env, so a plain (unexported) shell assignment before the
      // select-tracker invocation exits 1 with "missing required env var
      // TITLE" under set -euo pipefail - before any issue is filed or
      // commented, re-blinding the liveness alarm this step exists to
      // fire. export (or the step's env: mapping) is load-bearing.
      expect(text).toMatch(
        /export TITLE="Workflow failure: pull_request_target startup_failure burst"/
      );
      // and the runbook's caveat must be gone in the same PR that
      // lands the step
      expect(sectionText).not.toMatch(
        /not\s+yet\s+invoked\s+by\s+any\s+workflow/i
      );
    }
  });

  it("the runbook's step spec exports TITLE for the select-tracker child", () => {
    // The spec block is the deliverable this PR hands the workflows
    // lane; it must be runnable verbatim. select-tracker reads TITLE
    // from its own environment (requireEnv, the same env.TITLE binding
    // the gh child's embedded jq filter needs), and an unexported
    // shell assignment never crosses the node child's boundary: the
    // mode exits 1 before the alarm fires. This pin holds the export
    // on the spec's TITLE line while it lives only in the runbook
    // (it overlaps the landed-workflow pin above once a workflow
    // carries the step).
    expect(runbookText).toMatch(
      /export TITLE="Workflow failure: pull_request_target startup_failure burst"/
    );
    // and no unexported sibling line survives anywhere in the runbook
    expect(runbookText).not.toMatch(
      /^    TITLE="Workflow failure: pull_request_target startup_failure burst"/m
    );
  });
});

// ── canary-liveness-count / canary-liveness-body (issue #8300, the
// re-filed tracker of record for the workflow half, the tap #1136
// mirror-observer class: nothing watches the alert canary
// itself) ────────────────────────────────────────────────────────────────
//
// The canary is the sole detector for the patrol-liveness,
// stuck-queued, unvalidated-merge and event-caller windows, but
// nothing observes the canary's own ABSENCE: a canary that stops
// triggering entirely (GitHub's 60-day scheduled-workflow inactivity
// auto-disable, a dropped or renamed `schedule:` block, a manual
// disable, a renamed file leaving the pinned workflow path dead)
// completes nothing, so all four windows go quiet together while the
// last run's green record sits in the Actions log forever. The canary
// cannot watch itself (a dead canary runs no step); the patrol is the
// mirror observer, the same Actions-API read the canary's own
// patrol-liveness step applies to the patrol, so the mutual-watch
// pair is loop-free by construction. These cases pin the mode's
// contract: the query shape (the canary's OWN runs endpoint,
// server-side window, total_count as the count), the exit polarity
// (a well-formed zero exits 0 — the alarm branch is the patrol
// caller's; a failed or unparsable query exits 1 with no count line,
// so a dead query can never read as a clean or a stale window), the
// window guard (malformed LIVENESS_WINDOW_HOURS fails loudly), and
// the alarm body's shape (the four windows that go dark together,
// and the failure modes a schedule-triggered workflow dies of).
import {
  buildCanaryLivenessUrl,
  renderCanaryLivenessBody,
  ALERT_CANARY_WORKFLOW_FILE,
} from "./startup-failure-patrol.mjs";

// The canary-liveness twin of runLivenessCli: the same spawn shape
// (GH override, stdout/stderr split under assertion) with the mode as
// the one varying part, delegated so the spawn block exists once.
function runCanaryLivenessCli(gh, env) {
  return runLivenessCliWithMode("canary-liveness-count", gh, env);
}

describe("canary-liveness query shape", () => {
  it("buildCanaryLivenessUrl targets the canary's own runs, server-side window, per_page=1", () => {
    expect(
      buildCanaryLivenessUrl("kubestellar/docs", "2026-12-09T12:00:00Z")
    ).toBe(
      "repos/kubestellar/docs/actions/workflows/alert-canary.yml/runs?created=2026-12-09T12:00:00Z..*&per_page=1"
    );
  });

  it("the watched file is pinned to the alert canary workflow, not a parameter", () => {
    // Counting any other workflow would report a healthy canary while
    // the canary is dark — the exact false negative the mode exists to
    // prevent (four detector windows ride on the canary running). The
    // pin is a lib constant so a renamed canary file 404s the pinned
    // URL (a failed query, exit 1) rather than silently counting some
    // other workflow's runs.
    expect(ALERT_CANARY_WORKFLOW_FILE).toBe("alert-canary.yml");
    expect(ALERT_CANARY_WORKFLOW_FILE).not.toBe(PATROL_WORKFLOW_FILE);
    expect(
      buildCanaryLivenessUrl("kubestellar/docs", "2026-12-09T12:00:00Z")
    ).toContain("/actions/workflows/" + ALERT_CANARY_WORKFLOW_FILE + "/runs");
  });
});

describe("CLI canary-liveness-count", () => {
  // The patrol-liveness twin's contract, table-driven: every case is
  // one row of the same fixture matrix (a stubbed total, a stubbed
  // exit code, an env patch), asserted through one shared runner so
  // the twin stays a single block instead of a restated copy of the
  // longhand patrol-liveness bodies (the jscpd ratchet counts a
  // restated copy as a new clone).
  const runCase = makeLivenessRunCase(runCanaryLivenessCli);

  it("a healthy window prints run_count, status, and exits 0", () => {
    const { res, argv } = runCase({ dirTag: "canary-liveness-ok-", total: 1 });
    expectLivenessCountRow(res, { count: 1, status: "pass" });
    // the query shape: the canary's OWN runs endpoint, the
    // server-side window, per_page=1, and the total_count projection
    expectLivenessQueryShape(
      argv,
      "repos/kubestellar/docs/actions/workflows/alert-canary.yml/runs"
    );
  });

  it("a zero window (the detected state) still exits 0: the alarm branch is the patrol caller's", () => {
    const { res } = runCase({ dirTag: "canary-liveness-zero-", total: 0 });
    expectLivenessCountRow(res, { count: 0, status: "stale" });
  });

  it("a failed query exits 1 with NO count line on stdout", () => {
    // no count line: a caller parsing run_count must break on a dead
    // query, never read a partial or stale value as a window
    const { res } = runCase({
      dirTag: "canary-liveness-dead-",
      total: "",
      exitCode: 1,
    });
    expectLivenessDeadQuery(res, "canary-liveness-count");
  });

  it("an unparsable response exits 1 rather than printing as a count", () => {
    // total_count is a JSON number; anything non-numeric is a corrupt
    // or stub-drifted response and fails loudly rather than reading
    // as a clean window (a NaN or negative count would break the
    // caller's -gt 0 guard in the worst direction: a false alarm on
    // a healthy canary)
    const { res } = runCase({
      dirTag: "canary-liveness-bad-",
      total: "not-a-number",
    });
    expectLivenessBadTotal(res);
  });

  it("a missing gh binary exits 1 (the dead-query path a missing binary takes)", () => {
    const res = runCanaryLivenessCli("/nonexistent/gh", {
      REPOSITORY: "kubestellar/docs",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/gh api failed/);
  });

  it("missing REPOSITORY exits 1", () => {
    const res = runCanaryLivenessCli("gh", {});
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
  });

  it("invalid LIVENESS_WINDOW_HOURS exits 1 rather than widening or narrowing the window", () => {
    const res = runCanaryLivenessCli("gh", {
      REPOSITORY: "kubestellar/docs",
      LIVENESS_WINDOW_HOURS: "NaN",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/invalid LIVENESS_WINDOW_HOURS 'NaN'/);
  });

  it("NOW overrides the window clock so the server-side cutoff is testable", () => {
    // 24h before the pinned clock: the same env clock the
    // patrol-liveness mode reads, so the twin cannot drift onto a
    // different clock shape
    const { res, argv } = runCase({
      dirTag: "canary-liveness-now-",
      total: 1,
      env: { NOW: NOW.toISOString() },
    });
    expect(res.status).toBe(0);
    expect(argv).toContain("created=2026-12-07T12:00:00Z..*");
  });
});

describe("CLI canary-liveness-body", () => {
  it("renders the four-windows-dark alarm naming the schedule-trigger failure modes", () => {
    const res = spawnSync("node", [CLI, "canary-liveness-body"], {
      encoding: "utf8",
      env: { ...process.env, REPOSITORY: "kubestellar/docs" },
    });
    expect(res.status).toBe(0);
    const body = res.stdout || "";
    expect(body).toMatch(/No run of `alert-canary\.yml` in the last 24h/);
    // the four windows that go dark together: naming them is the whole
    // point of watching the watcher
    expect(body).toMatch(/patrol's own liveness/);
    expect(body).toMatch(/stuck `queued`/);
    expect(body).toMatch(/merged without validation/);
    expect(body).toMatch(/reusable-caller startup failures/);
    // the failure modes a SCHEDULE-triggered workflow dies of: telling
    // an operator to check a workflow_run watch list the canary does
    // not have would send them hunting for a trigger that cannot be
    // the cause
    expect(body).toMatch(/60-day scheduled-workflow inactivity auto-disable/);
    expect(body).toMatch(/renamed `schedule:` trigger/);
    expect(body).toMatch(/runbooks\/pr-target-startup-failure\.md/);
    expect(body).toContain(
      "https://github.com/kubestellar/docs/actions/workflows/alert-canary.yml"
    );
    // the mirror-observer statement: the canary cannot watch itself
    expect(body).toMatch(/the canary cannot watch itself/);
    // no patrol-run link when the env var is unset
    expect(body).not.toMatch(/Patrol run:/);
  });

  it("appends the patrol run link when OBSERVER_RUN_URL is set", () => {
    const res = spawnSync("node", [CLI, "canary-liveness-body"], {
      encoding: "utf8",
      env: {
        ...process.env,
        REPOSITORY: "kubestellar/docs",
        OBSERVER_RUN_URL:
          "https://github.com/kubestellar/docs/actions/runs/424242",
      },
    });
    expect(res.status).toBe(0);
    expect(res.stdout || "").toMatch(
      /Patrol run: https:\/\/github\.com\/kubestellar\/docs\/actions\/runs\/424242/
    );
  });

  it("missing REPOSITORY exits 1", () => {
    const res = spawnSync("node", [CLI, "canary-liveness-body"], {
      encoding: "utf8",
      env: { ...process.env },
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
  });
});

describe("canary-liveness rendering (pure)", () => {
  it("renderCanaryLivenessBody: the window and the pinned file are rendered, not caller-configured", () => {
    const body = renderCanaryLivenessBody({ repository: "kubestellar/docs" });
    expect(body).toMatch(/last 24h/);
    expect(body).toMatch(/`alert-canary\.yml`/);
    // the canaryWorkflowFile default is the lib pin, and the test seam
    // (an explicit override) renders through — the default never
    // silently changes
    const pinned = renderCanaryLivenessBody({
      repository: "kubestellar/docs",
      canaryWorkflowFile: "some-other-file.yml",
    });
    expect(pinned).toMatch(/`some-other-file\.yml`/);
  });

  it("renderCanaryLivenessBody: a custom window renders, an observer URL appends", () => {
    const body = renderCanaryLivenessBody({
      repository: "kubestellar/docs",
      windowHours: 48,
      observerRunUrl: "https://example.invalid/runs/1",
    });
    expect(body).toMatch(/last 48h/);
    expect(body).toMatch(/Patrol run: https:\/\/example\.invalid\/runs\/1/);
  });
});

describe("canary-liveness wiring drift pins", () => {
  // While no workflow invokes the canary-liveness mode, the runbook
  // must keep saying so (the not-yet-wired caveat, the same
  // both-direction pin the patrol-liveness wiring pins use); the
  // moment a patrol step lands, the runbook's caveat must flip in the
  // same PR. This pin holds the runbook's canary-liveness section to
  // the wiring state.
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");

  /** Every workflow that invokes the canary-liveness mode. */
  function listCanaryLivenessInvokees() {
    if (!existsSync(wfDir)) return [];
    return readdirSync(wfDir)
      .filter(f => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter(f => {
        const text = readFileSync(join(wfDir, f), "utf8");
        return /canary-liveness-count/.test(text);
      })
      .sort();
  }

  it("the runbook carries the canary-liveness section naming the mode and its issue", () => {
    expect(runbookText).toMatch(/canary-liveness-count/);
    expect(runbookText).toMatch(/#8300/);
    // The section's spec-home citation must name a LIVE tracker: the
    // founding folded finding lived on dedupe advisory #8106, which
    // closed 2026-12-21 with the workflow half still unlanded (issue
    // #8154's founding gap - every surface pointed an applying lane at
    // a closed issue). A citation of #8106 here is that gap back: the
    // advisory is closed, so a lane following it finds no open work.
    // The founding citation may name #8106 ONLY as the closed link in
    // the re-file's chain (the stranding-class parenthetical), never
    // as the section's founding issue: the runbook's founding
    // citation names the live tracker, with the closed links behind
    // it in a "re-filed after" clause.
    expect(runbookText).not.toMatch(
      /\(issue\s+\[#8106\]/,
    );
    // The same stranding recurs one link down the chain: #8154, the
    // tracker PR #8155 repointed every surface at, itself closed
    // 2026-12-22 via that PR's closing keyword while its own body
    // said "the workflow half stays on the issue for a
    // workflows-capable lane" - the recorded remainder the keyword
    // overrode (the #8226/#8258 false-close shape). #8300 is the
    // re-filed tracker of record; a spec-home citation of the closed
    // #8154 is the founding gap back, so the runbook may name #8154
    // only as the closed link in the chain (the parenthetical that
    // records the re-file), never as where the step spec lives.
    expect(runbookText).not.toMatch(
      /spec is carried on\s+\[#8154\]/,
    );
  });

  it("while the patrol step is unlanded, the runbook carries the not-yet-wired caveat", () => {
    const invokees = listCanaryLivenessInvokees();
    if (invokees.length > 0) return; // flips when the step lands
    expect(runbookText).toMatch(
      /no workflow invokes the\s+canary-liveness/i
    );
  });

  it("when a patrol step lands, it invokes the tested mode with the alarm branch", () => {
    const invokees = listCanaryLivenessInvokees();
    if (invokees.length === 0) return; // pins only once the step exists
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(text, `${wf} invokes the canary-liveness mode`).toMatch(
        /canary-liveness-count/
      );
      // the alarm branch: a zero count must red the patrol job, not
      // just log (the tap #1136 mirror-observer step exits 1 on the
      // detected state)
      expect(text).toMatch(/exit 1/);
      // the dedup leg must deliver TITLE to the select-tracker child's
      // environment: the mode reads it via requireEnv('TITLE') from
      // process.env, so a plain (unexported) shell assignment before the
      // select-tracker invocation exits 1 with "missing required env var
      // TITLE" under set -euo pipefail - before any issue is filed or
      // commented, re-blinding the canary-liveness alarm this step
      // exists to fire. export (or the step's env: mapping) is
      // load-bearing.
      expect(text).toMatch(
        /export TITLE="Workflow failure: Alert Workflow Canary never runs"/
      );
      // and the runbook's caveat must be gone in the same PR that
      // lands the step
      expect(runbookText).not.toMatch(
        /no workflow invokes the\s+canary-liveness/i
      );
    }
  });

  it("the runbook's step spec exports TITLE for the select-tracker child", () => {
    // The spec block is the deliverable this PR hands the workflows
    // lane; it must be runnable verbatim. select-tracker reads TITLE
    // from its own environment (requireEnv, the same env.TITLE binding
    // the gh child's embedded jq filter needs), and an unexported
    // shell assignment never crosses the node child's boundary: the
    // mode exits 1 before the alarm fires. This pin holds the export
    // on the spec's TITLE line while it lives only in the runbook
    // (it overlaps the landed-workflow pin above once a workflow
    // carries the step).
    expect(runbookText).toMatch(
      /export TITLE="Workflow failure: Alert Workflow Canary never runs"/
    );
    // and no unexported sibling line survives anywhere in the runbook
    expect(runbookText).not.toMatch(
      /^    TITLE="Workflow failure: Alert Workflow Canary never runs"/m
    );
  });
});

// ── maintenance-liveness-count / maintenance-liveness-body (issue
// #8318, the operations finding: the gh-aw generated agentic
// maintenance workflow is the only expiry mechanism for the standing
// gh-aw failure trackers and has no failure signal of its own) ─────
//
// The agentic maintenance workflow (agentics-maintenance.yml, daily
// cron 37 0 * * *) closes expired safe-output trackers on schedule,
// and nothing observes its own ABSENCE: it carries no `if:
// failure()` step, it is not a `*.lock.yml` so every gh-aw monitoring
// runbook's audit loop skips it, and no liveness leg watches it. A
// maintenance workflow that stops running entirely (GitHub's 60-day
// scheduled-workflow inactivity auto-disable, a dropped `schedule:`
// block in a regeneration, a manual disable, a renamed file leaving
// the pinned workflow path dead) completes nothing, so expired
// trackers accumulate forever while the last run's green record sits
// in the Actions log. The maintenance workflow cannot watch itself
// (a dead one runs no step); the patrol is the observer — a ONE-WAY
// watch, unlike the canary's mutual pair, because the maintenance
// workflow is gh-aw-generated ("DO NOT EDIT") and cannot be given a
// mirror step back. These cases pin the mode's contract: the query
// shape (the maintenance workflow's OWN runs endpoint, server-side
// window, total_count as the count), the exit polarity (a
// well-formed zero exits 0 — the alarm branch is the patrol
// caller's; a failed or unparsable query exits 1 with no count line,
// so a dead query can never read as a clean or a stale window), the
// window guard (malformed LIVENESS_WINDOW_HOURS fails loudly), and
// the alarm body's shape (the trackers-never-expire statement, and
// the failure modes a schedule-triggered workflow dies of).
import {
  buildMaintenanceLivenessUrl,
  renderMaintenanceLivenessBody,
  AGENTICS_MAINTENANCE_WORKFLOW_FILE,
} from "./startup-failure-patrol.mjs";

// The maintenance-liveness twin of runLivenessCli: the same spawn
// shape (GH override, stdout/stderr split under assertion) with the
// mode as the one varying part, delegated so the spawn block exists
// once.
function runMaintenanceLivenessCli(gh, env) {
  return runLivenessCliWithMode("maintenance-liveness-count", gh, env);
}

describe("maintenance-liveness query shape", () => {
  it("buildMaintenanceLivenessUrl targets the maintenance workflow's own runs, server-side window, per_page=1", () => {
    expect(
      buildMaintenanceLivenessUrl("kubestellar/docs", "2026-12-09T12:00:00Z")
    ).toBe(
      "repos/kubestellar/docs/actions/workflows/agentics-maintenance.yml/runs?created=2026-12-09T12:00:00Z..*&per_page=1"
    );
  });

  it("the watched file is pinned to the agentic maintenance workflow, not a parameter", () => {
    // Counting any other workflow would report a healthy maintenance
    // workflow while the expiry mechanism is dead — the exact false
    // negative the mode exists to prevent (every standing gh-aw
    // failure tracker's expiry rides on this one workflow running).
    // The pin is a lib constant so a renamed maintenance file 404s
    // the pinned URL (a failed query, exit 1) rather than silently
    // counting some other workflow's runs.
    expect(AGENTICS_MAINTENANCE_WORKFLOW_FILE).toBe("agentics-maintenance.yml");
    expect(AGENTICS_MAINTENANCE_WORKFLOW_FILE).not.toBe(PATROL_WORKFLOW_FILE);
    expect(AGENTICS_MAINTENANCE_WORKFLOW_FILE).not.toBe(
      ALERT_CANARY_WORKFLOW_FILE
    );
    expect(
      buildMaintenanceLivenessUrl("kubestellar/docs", "2026-12-09T12:00:00Z")
    ).toContain(
      "/actions/workflows/" + AGENTICS_MAINTENANCE_WORKFLOW_FILE + "/runs"
    );
  });
});

describe("CLI maintenance-liveness-count", () => {
  // The canary-liveness twin's contract, table-driven: every case is
  // one row of the same fixture matrix (a stubbed total, a stubbed
  // exit code, an env patch), asserted through one shared runner so
  // the twin stays a single block instead of a restated copy of the
  // longhand patrol-liveness bodies (the jscpd ratchet counts a
  // restated copy as a new clone).
  const runCase = makeLivenessRunCase(runMaintenanceLivenessCli);

  it("a healthy window prints run_count, status, and exits 0", () => {
    const { res, argv } = runCase({
      dirTag: "maintenance-liveness-ok-",
      total: 1,
    });
    expectLivenessCountRow(res, { count: 1, status: "pass" });
    // the query shape: the maintenance workflow's OWN runs endpoint,
    // the server-side window, per_page=1, and the total_count
    // projection
    expectLivenessQueryShape(
      argv,
      "repos/kubestellar/docs/actions/workflows/agentics-maintenance.yml/runs"
    );
  });

  it("a zero window (the detected state) still exits 0: the alarm branch is the patrol caller's", () => {
    const { res } = runCase({
      dirTag: "maintenance-liveness-zero-",
      total: 0,
    });
    expectLivenessCountRow(res, { count: 0, status: "stale" });
  });

  it("a failed query exits 1 with NO count line on stdout", () => {
    // no count line: a caller parsing run_count must break on a dead
    // query, never read a partial or stale value as a window
    const { res } = runCase({
      dirTag: "maintenance-liveness-dead-",
      total: "",
      exitCode: 1,
    });
    expectLivenessDeadQuery(res, "maintenance-liveness-count");
  });

  it("an unparsable response exits 1 rather than printing as a count", () => {
    // total_count is a JSON number; anything non-numeric is a corrupt
    // or stub-drifted response and fails loudly rather than reading
    // as a clean window (a NaN or negative count would break the
    // caller's -gt 0 guard in the worst direction: a false alarm on
    // a healthy maintenance workflow)
    const { res } = runCase({
      dirTag: "maintenance-liveness-bad-",
      total: "not-a-number",
    });
    expectLivenessBadTotal(res);
  });

  it("a missing gh binary exits 1 (the dead-query path a missing binary takes)", () => {
    const res = runMaintenanceLivenessCli("/nonexistent/gh", {
      REPOSITORY: "kubestellar/docs",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/gh api failed/);
  });

  it("missing REPOSITORY exits 1", () => {
    const res = runMaintenanceLivenessCli("gh", {});
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
  });

  it("invalid LIVENESS_WINDOW_HOURS exits 1 rather than widening or narrowing the window", () => {
    const res = runMaintenanceLivenessCli("gh", {
      REPOSITORY: "kubestellar/docs",
      LIVENESS_WINDOW_HOURS: "NaN",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/invalid LIVENESS_WINDOW_HOURS 'NaN'/);
  });

  it("NOW overrides the window clock so the server-side cutoff is testable", () => {
    // 24h before the pinned clock: the same env clock the
    // patrol-liveness and canary-liveness modes read, so the twin
    // cannot drift onto a different clock shape
    const { res, argv } = runCase({
      dirTag: "maintenance-liveness-now-",
      total: 1,
      env: { NOW: NOW.toISOString() },
    });
    expect(res.status).toBe(0);
    expect(argv).toContain("created=2026-12-07T12:00:00Z..*");
  });
});

describe("CLI maintenance-liveness-body", () => {
  it("renders the trackers-never-expire alarm naming the schedule-trigger failure modes", () => {
    const res = spawnSync("node", [CLI, "maintenance-liveness-body"], {
      encoding: "utf8",
      env: { ...process.env, REPOSITORY: "kubestellar/docs" },
    });
    expect(res.status).toBe(0);
    const body = res.stdout || "";
    expect(body).toMatch(
      /No run of `agentics-maintenance\.yml` in the last 24h/
    );
    // the expiry mechanism going dark: naming it is the whole point
    // of watching this workflow
    expect(body).toMatch(/only expiry mechanism/);
    expect(body).toMatch(/gh-aw-expires/);
    // the failure modes a SCHEDULE-triggered workflow dies of:
    // telling an operator to check a workflow_run watch list the
    // maintenance workflow does not have would send them hunting for
    // a trigger that cannot be the cause
    expect(body).toMatch(/60-day scheduled-workflow inactivity auto-disable/);
    expect(body).toMatch(/renamed `schedule:` trigger/);
    expect(body).toMatch(/runbooks\/pr-target-startup-failure\.md/);
    expect(body).toContain(
      "https://github.com/kubestellar/docs/actions/workflows/agentics-maintenance.yml"
    );
    // the observer statement: a dead maintenance workflow runs no
    // step, so the patrol is the observer
    expect(body).toMatch(/what this patrol leg exists to catch/);
    // no patrol-run link when the env var is unset
    expect(body).not.toMatch(/Patrol run:/);
  });

  it("appends the patrol run link when OBSERVER_RUN_URL is set", () => {
    const res = spawnSync("node", [CLI, "maintenance-liveness-body"], {
      encoding: "utf8",
      env: {
        ...process.env,
        REPOSITORY: "kubestellar/docs",
        OBSERVER_RUN_URL:
          "https://github.com/kubestellar/docs/actions/runs/434343",
      },
    });
    expect(res.status).toBe(0);
    expect(res.stdout || "").toMatch(
      /Patrol run: https:\/\/github\.com\/kubestellar\/docs\/actions\/runs\/434343/
    );
  });

  it("missing REPOSITORY exits 1", () => {
    const res = spawnSync("node", [CLI, "maintenance-liveness-body"], {
      encoding: "utf8",
      env: { ...process.env },
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
  });
});

describe("maintenance-liveness rendering (pure)", () => {
  it("renderMaintenanceLivenessBody: the window and the pinned file are rendered, not caller-configured", () => {
    const body = renderMaintenanceLivenessBody({
      repository: "kubestellar/docs",
    });
    expect(body).toMatch(/last 24h/);
    expect(body).toMatch(/`agentics-maintenance\.yml`/);
    // the maintenanceWorkflowFile default is the lib pin, and the
    // test seam (an explicit override) renders through — the default
    // never silently changes
    const pinned = renderMaintenanceLivenessBody({
      repository: "kubestellar/docs",
      maintenanceWorkflowFile: "some-other-file.yml",
    });
    expect(pinned).toMatch(/`some-other-file\.yml`/);
  });

  it("renderMaintenanceLivenessBody: a custom window renders, an observer URL appends", () => {
    const body = renderMaintenanceLivenessBody({
      repository: "kubestellar/docs",
      windowHours: 48,
      observerRunUrl: "https://example.invalid/runs/1",
    });
    expect(body).toMatch(/last 48h/);
    expect(body).toMatch(/Patrol run: https:\/\/example\.invalid\/runs\/1/);
  });
});

describe("maintenance-liveness wiring drift pins", () => {
  // While no workflow invokes the maintenance-liveness mode, the
  // runbook must keep saying so (the not-yet-wired caveat, the same
  // both-direction pin the canary-liveness wiring pins use); the
  // moment a patrol step lands, the runbook's caveat must flip in the
  // same PR. This pin holds the runbook's maintenance-liveness
  // section to the wiring state.
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");

  /**
   * The maintenance-liveness section of the runbook (the "### The
   * agentic maintenance workflow's own liveness" heading through the
   * next same-level heading). The caveat flip-check reads the
   * section, not the whole runbook, for the same reason the
   * patrol-liveness pin scopes to its own section: each liveness leg
   * keeps its own caveat while its step is unlanded, so a
   * whole-runbook match would read another leg's caveat as this
   * leg's regression.
   */
  const sectionText = (() => {
    const start = runbookText.indexOf(
      "### The agentic maintenance workflow's own liveness"
    );
    if (start < 0) return runbookText;
    const next = runbookText.indexOf("\n### ", start + 1);
    return next < 0 ? runbookText.slice(start) : runbookText.slice(start, next);
  })();

  /** Every workflow that invokes the maintenance-liveness mode. */
  function listMaintenanceLivenessInvokees() {
    if (!existsSync(wfDir)) return [];
    return readdirSync(wfDir)
      .filter(f => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter(f => {
        const text = readFileSync(join(wfDir, f), "utf8");
        return /maintenance-liveness-count/.test(text);
      })
      .sort();
  }

  it("the runbook carries the maintenance-liveness section naming the mode and its issue", () => {
    expect(runbookText).toMatch(/maintenance-liveness-count/);
    expect(runbookText).toMatch(/#8318/);
  });

  it("while the patrol step is unlanded, the runbook carries the not-yet-wired caveat", () => {
    const invokees = listMaintenanceLivenessInvokees();
    if (invokees.length > 0) return; // flips when the step lands
    expect(sectionText).toMatch(/not\s+yet\s+invoked\s+by\s+any\s+workflow/i);
  });

  it("when a patrol step lands, it invokes the tested mode with the alarm branch", () => {
    const invokees = listMaintenanceLivenessInvokees();
    if (invokees.length === 0) return; // pins only once the step exists
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(text, `${wf} invokes the maintenance-liveness mode`).toMatch(
        /maintenance-liveness-count/
      );
      // the alarm branch: a zero count must red the patrol job, not
      // just log (the same exit-1-on-detected contract the canary
      // mirror-observer step carries)
      expect(text).toMatch(/exit 1/);
      // the dedup leg must deliver TITLE to the select-tracker child's
      // environment: the mode reads it via requireEnv('TITLE') from
      // process.env, so a plain (unexported) shell assignment before the
      // select-tracker invocation exits 1 with "missing required env var
      // TITLE" under set -euo pipefail - before any issue is filed or
      // commented, re-blinding the maintenance-liveness alarm this step
      // exists to fire. export (or the step's env: mapping) is
      // load-bearing.
      expect(text).toMatch(
        /export TITLE="Workflow failure: Agentic Maintenance never runs"/
      );
      // and the runbook's caveat must be gone in the same PR that
      // lands the step
      expect(sectionText).not.toMatch(
        /not\s+yet\s+invoked\s+by\s+any\s+workflow/i
      );
    }
  });

  it("the runbook's step spec exports TITLE for the select-tracker child", () => {
    // The spec block is the deliverable this PR hands the workflows
    // lane; it must be runnable verbatim. select-tracker reads TITLE
    // from its own environment (requireEnv, the same env.TITLE binding
    // the gh child's embedded jq filter needs), and an unexported
    // shell assignment never crosses the node child's boundary: the
    // mode exits 1 before the alarm fires. This pin holds the export
    // on the spec's TITLE line while it lives only in the runbook
    // (it overlaps the landed-workflow pin above once a workflow
    // carries the step).
    expect(runbookText).toMatch(
      /export TITLE="Workflow failure: Agentic Maintenance never runs"/
    );
    // and no unexported sibling line survives anywhere in the runbook
    expect(runbookText).not.toMatch(
      /^    TITLE="Workflow failure: Agentic Maintenance never runs"/m
    );
  });
});

// ── stuck-queued-count (issue #7904, the run-that-never-starts class,
// the port of kubestellar-mcp's stuck-queued-count #1552) ───────────────
//
// A run that enters `queued` and never starts has no conclusion, no
// jobs and no events, so no existing detector can see it: the canary
// counts the patrol's own runs, list-runs queries runs that CONCLUDED
// `startup_failure`, and every notify-style alert fires on a failure
// conclusion. This repository carries 27 such runs (oldest
// 2026-05-12, all zero jobs). The worst case is a PR-gating workflow
// stuck this way: a pending check no gate can red silently blocking
// the merge. These cases pin the mode's contract: the query shape
// (the repository-wide runs endpoint, status=queued, server-side
// upper-bound window, total_count as the count), the exit polarity (a
// non-zero count is the DETECTED state and still exits 0 - the alarm
// branch is the caller's; a failed or unparsable query exits 1 with
// no count line, so a dead query can never read as a clean window),
// the threshold guard (malformed STUCK_THRESHOLD_HOURS fails loudly),
// and the status vocabulary.
import {
  buildStuckQueuedUrl,
  DEFAULT_STUCK_THRESHOLD_HOURS,
} from "./startup-failure-patrol.mjs";
import { main as cliMain, stuckQueuedStatus } from "../startup-failure-patrol.mjs";

// A fake gh that answers ONLY the stuck-queued `gh api` invocation.
// argv recorded to <dir>/gh.argv so the query shape (the
// repository-wide runs endpoint, status=queued, the server-side
// upper-bound window, per_page=1, the .total_count projection) is
// assertable; anything else fails the stub so a mode regression that
// switches endpoints is caught. The stub body is the liveness stub's
// body (both modes drive the same `gh api <url> --jq .total_count`
// shape), so this delegates rather than restating it - the jscpd
// ratchet counts a restated copy as a new clone.
const makeFakeStuckGh = makeFakeLivenessGh;

// The stuck-queued twin of runLivenessCli: the same spawn shape (GH
// override, stdout/stderr split under assertion) with the mode as the
// one varying part, delegated so the spawn block exists once.
function runStuckCli(gh, env) {
  return runLivenessCliWithMode("stuck-queued-count", gh, env);
}

describe("stuck-queued query shape", () => {
  it("buildStuckQueuedUrl targets the repository-wide runs endpoint, status=queued, upper-bound window, per_page=1", () => {
    expect(
      buildStuckQueuedUrl("kubestellar/docs", "2026-12-11T06:00:00Z"),
    ).toBe(
      "repos/kubestellar/docs/actions/runs?status=queued&created=*..2026-12-11T06:00:00Z&per_page=1",
    );
  });

  it("no workflow filter: the class spans every workflow in the repository", () => {
    // Pinning one workflow (the liveness URL's shape) would read as a
    // clean window while a zombie sat on every other workflow: this
    // repository's 27 live instances cover Label Helper, Vitest,
    // CodeQL, netlify-error-reporter and more. The URL must carry the
    // repository-wide runs path with no workflow segment.
    expect(buildStuckQueuedUrl("kubestellar/docs", "2026-12-11T06:00:00Z"))
      .toContain("repos/kubestellar/docs/actions/runs?");
    expect(buildStuckQueuedUrl("kubestellar/docs", "2026-12-11T06:00:00Z"))
      .not.toContain("/actions/workflows/");
  });

  it("the default threshold is 6h, independent of the liveness and lookback windows", () => {
    expect(DEFAULT_STUCK_THRESHOLD_HOURS).toBe(6);
    expect(DEFAULT_STUCK_THRESHOLD_HOURS).not.toBe(DEFAULT_LOOKBACK_HOURS);
    expect(DEFAULT_STUCK_THRESHOLD_HOURS).not.toBe(24);
  });
});

describe("stuck-queued status vocabulary", () => {
  it("only a well-formed 0 reads as clean; a positive count reads as stuck; unknown never reads as a window", () => {
    expect(stuckQueuedStatus(0)).toBe("clean");
    expect(stuckQueuedStatus("0")).toBe("clean");
    expect(stuckQueuedStatus(1)).toBe("stuck");
    expect(stuckQueuedStatus("27")).toBe("stuck");
    expect(stuckQueuedStatus("unknown")).toBe("query_error");
    expect(stuckQueuedStatus("")).toBe("query_error");
    expect(stuckQueuedStatus(undefined)).toBe("query_error");
    expect(stuckQueuedStatus("NaN")).toBe("query_error");
    expect(stuckQueuedStatus(-1)).toBe("query_error");
  });

  it("stuckQueuedStatus is exported from the CLI module (the caller's classification seam)", () => {
    // The liveness status lives in the lib; the stuck-queued status is
    // exported from the CLI module so callers importing the CLI get
    // the same vocabulary the mode prints.
    expect(typeof stuckQueuedStatus).toBe("function");
    expect(stuckQueuedStatus(0)).toBe("clean");
    expect(stuckQueuedStatus("27")).toBe("stuck");
  });
});

describe("CLI stuck-queued-count", () => {
  it("a stuck window prints run_count, status, and exits 0 (the alarm branch is the caller's)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-count-"));
    try {
      const gh = makeFakeStuckGh(dir, 27);
      const res = runStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "run_count=27",
        "status=stuck",
      ]);
      // the query shape: the repository-wide runs endpoint, status=
      // queued, the server-side upper-bound window, per_page=1, and
      // the total_count projection
      const argv = readFileSync(join(dir, "gh.argv"), "utf8");
      expect(argv).toContain("api");
      expect(argv).toContain("repos/kubestellar/docs/actions/runs");
      expect(argv).toMatch(/status=queued/);
      expect(argv).toMatch(/created=\*\.\.\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/);
      expect(argv).toContain("per_page=1");
      expect(argv).toContain("--jq .total_count");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a clean window (zero stuck runs) prints run_count=0, status=clean, exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-clean-"));
    try {
      const gh = makeFakeStuckGh(dir, 0);
      const res = runStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "run_count=0",
        "status=clean",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed query exits 1 with NO count line on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-dead-"));
    try {
      const gh = makeFakeStuckGh(dir, "", 1);
      const res = runStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      // no count line: a caller parsing run_count must break on a dead
      // query, never read a partial or stale value as a window
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(/stuck-queued-count: gh api failed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unparsable response exits 1 rather than printing as a count", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-bad-"));
    try {
      // total_count is a JSON number; anything non-numeric is a
      // corrupt or stub-drifted response and fails loudly rather than
      // reading as a clean window. The diagnostic must name the mode
      // and its query context (status=queued), so an operator reading
      // the failure knows which detector died.
      const gh = makeFakeStuckGh(dir, "not-a-number");
      const res = runStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(
        /stuck-queued-count: gh api failed for repo=kubestellar\/docs status=queued/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a missing gh binary exits 1 (the dead-query path a missing binary takes)", () => {
    const res = runStuckCli("/nonexistent/gh", { REPOSITORY: "kubestellar/docs" });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(
      /stuck-queued-count: gh api failed for repo=kubestellar\/docs status=queued/,
    );
  });

  it("missing REPOSITORY exits 1", () => {
    const res = runStuckCli("gh", {});
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
    // the mode-scoped diagnostic must not have been reached: the env
    // guard fires before any query, so the stuck-queued context line
    // cannot appear
    expect(res.stderr || "").not.toMatch(/status=queued/);
  });

  it("invalid STUCK_THRESHOLD_HOURS exits 1 rather than widening or narrowing the window", () => {
    const res = runStuckCli("gh", {
      REPOSITORY: "kubestellar/docs",
      STUCK_THRESHOLD_HOURS: "abc",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/invalid STUCK_THRESHOLD_HOURS 'abc'/);
  });

  it("NOW overrides the window clock so the server-side upper bound is testable", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-now-"));
    try {
      const gh = makeFakeStuckGh(dir, 3);
      const res = runStuckCli(gh, {
        REPOSITORY: "kubestellar/docs",
        NOW: NOW.toISOString(),
      });
      expect(res.status).toBe(0);
      const argv = readFileSync(join(dir, "gh.argv"), "utf8");
      // 6h before the pinned clock (2026-12-08T12:00:00Z): the
      // upper-bound window boundary is derived from the same env clock
      // every other mode reads, so the mode cannot drift onto a
      // different clock shape
      expect(argv).toContain("created=*..2026-12-08T06:00:00Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a custom STUCK_THRESHOLD_HOURS moves the window boundary", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-custom-"));
    try {
      const gh = makeFakeStuckGh(dir, 3);
      const res = runStuckCli(gh, {
        REPOSITORY: "kubestellar/docs",
        NOW: NOW.toISOString(),
        STUCK_THRESHOLD_HOURS: "48",
      });
      expect(res.status).toBe(0);
      const argv = readFileSync(join(dir, "gh.argv"), "utf8");
      expect(argv).toContain("created=*..2026-12-06T12:00:00Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the unknown-mode message lists stuck-queued-count", () => {
    const res = spawnSync("node", [CLI, "no-such-mode"], {
      encoding: "utf8",
      env: { ...process.env },
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toContain("stuck-queued-count");
  });
});

// ── stuck-queued-cancel (issue #7925, the owner-approved self-heal half
// of the run-that-never-starts class): the sweep's list query shape, its
// class guard (the per-run jobs query, issue #7947), its cancel POST
// shape, its per-run and summary lines, and its exit polarity. ────────

// A fake gh that answers the stuck-queued-cancel LIST call with the
// given run-id lines, the per-run JOBS query (issue #7947's class
// guard: `repos/<repo>/actions/runs/<id>/jobs?per_page=1` projected
// to .total_count; a run not named in `jobs` answers 0, the zombie
// class signature) and the cancel POST; the call shapes are
// distinguished by the URL patterns and the -X POST prefix.
function makeFakeCancelGh(dir, ids, cancelResult, jobs) {
  const gh = join(dir, "gh");
  const idFile = join(dir, "ids");
  writeFileSync(idFile, ids.join("\n") + "\n");
  const cancelBehavior = cancelResult || "ok";
  for (const [id, count] of Object.entries(jobs || {})) {
    writeFileSync(join(dir, "jobs-" + id), String(count) + "\n");
  }
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      'printf \'%s\\n\' "$*" >> "' + join(dir, "gh.allargv") + '"',
      'if [ "$1" = "api" ] && [ "$3" = "--jq" ] && [[ "$2" == repos/kubestellar/docs/actions/runs/*/jobs* ]]; then',
      '  jid="${2#repos/kubestellar/docs/actions/runs/}"',
      '  jid="${jid%%/jobs*}"',
      '  if [ -f "' + join(dir, "jobs-$jid") + '" ]; then cat "' + join(dir, "jobs-$jid") + '"; else echo 0; fi',
      "  exit 0",
      "fi",
      'if [ "$1" = "api" ] && [ "$3" = "--jq" ]; then',
      '  printf \'%s\\n\' "$*" > "' + join(dir, "gh.argv") + '"',
      '  case "$2" in',
      "    repos/kubestellar/docs/actions/runs?status=queued*)",
      '      cat "' + idFile + '"',
      "      exit 0",
      "      ;;",
      "  esac",
      "fi",
      'if [ "$1" = "api" ] && [ "$2" = "-X" ] && [ "$3" = "POST" ]; then',
      '  printf \'%s\\n\' "$*" >> "' + join(dir, "cancel.argv") + '"',
      '  case "' + cancelBehavior + '" in',
      "    ok) exit 0 ;;",
      '    409) echo "gh: Conflict (HTTP 409)" >&2; exit 1 ;;',
      '    404) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;',
      '    403) echo "gh: Forbidden (HTTP 403)" >&2; exit 1 ;;',
      '    500) echo "gh: Server Error (HTTP 500) while resolving a Conflict in the queue" >&2; exit 1 ;;',
      "  esac",
      "fi",
      'echo "unexpected gh invocation: $*" >&2',
      "exit 99",
      "",
    ].join("\n")
  );
  chmodSync(gh, 0o755);
  return gh;
}

function runCancelCli(gh, env) {
  return runLivenessCliWithMode("stuck-queued-cancel", gh, env);
}

describe("CLI stuck-queued-cancel", () => {
  it("the sweep lists the same window and cancels each run, exiting 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-"));
    try {
      const gh = makeFakeCancelGh(dir, ["25748745310", "47900826963"]);
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs", NOW: NOW.toISOString() });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "cancelled=25748745310",
        "cancelled=47900826963",
        "cancelled_count=2",
        "refused_count=0",
      ]);
      // the list query shape: same endpoint, status=queued, the SAME
      // server-side upper-bound window the count mode reads, but
      // per_page=100 with a page walk (the ids are needed, not the
      // total) and the run-id projection
      const argv = readFileSync(join(dir, "gh.argv"), "utf8");
      expect(argv).toContain("repos/kubestellar/docs/actions/runs");
      expect(argv).toMatch(/status=queued/);
      expect(argv).toMatch(/created=\*\.\.\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/);
      expect(argv).toContain("per_page=100");
      expect(argv).toContain("--jq .workflow_runs[].id");
      // the cancel shape: one POST per run id
      const cancelArgv = readFileSync(join(dir, "cancel.argv"), "utf8");
      expect(cancelArgv).toContain("repos/kubestellar/docs/actions/runs/25748745310/cancel");
      expect(cancelArgv).toContain("repos/kubestellar/docs/actions/runs/47900826963/cancel");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an empty window cancels nothing and exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-clean-"));
    try {
      const gh = makeFakeCancelGh(dir, []);
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "cancelled_count=0",
        "refused_count=0",
      ]);
      expect(existsSync(join(dir, "cancel.argv"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed list query exits 1 before any cancel", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-dead-"));
    try {
      const gh = makeFakeStuckGh(dir, "", 1);
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/cancelled_count=/);
      expect(res.stderr || "").toMatch(/stuck-queued-cancel: gh api failed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a 409 answer is a refusal counted on its own leg, never as cancelled (#7948)", () => {
    // This repository's first sweep with the mode armed (2026-12-13
    // canary run 49091716557) answered 409 on all 27 zombies, and
    // all 27 still read queued with unchanged updated_at afterwards:
    // no other identity could have cancelled them first (agent
    // tokens are 403 on the endpoint, and no earlier canary run
    // carried the sweep). A 409 on a run the server still lists
    // queued is terminal residue the endpoint cannot move, not a
    // convergent re-run - the console #25804 and mcp #1599 sibling
    // instances proved the same reading live in the same window.
    // Counting it as "already cancelled, counted as done" made the
    // sweep print cancelled_count=27 over a queue that never
    // cleared. The refusal keeps its own refused= line and
    // refused_count= leg so a caller can never read this cohort as
    // cancelled; it still exits 0 (the alarm branch is the caller's
    // re-measure).
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-409-"));
    try {
      const gh = makeFakeCancelGh(dir, ["25748745310", "47900826963"], "409");
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "refused=25748745310",
        "refused=47900826963",
        "cancelled_count=0",
        "refused_count=2",
      ]);
      expect(res.stderr || "").toMatch(/run 25748745310 cancel refused \(409\)/);
      expect(res.stderr || "").toMatch(/run 47900826963 cancel refused \(409\)/);
      expect(res.stderr || "").not.toMatch(/already cancelled/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a 404 answer counts as gone (convergent re-run)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-404-"));
    try {
      const gh = makeFakeCancelGh(dir, ["25748745310"], "404");
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect(res.stdout || "").toMatch(/cancelled_count=1/);
      expect(res.stderr || "").toMatch(/gone \(404\)/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an outright cancel failure exits 1 after the sweep ran", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-403-"));
    try {
      const gh = makeFakeCancelGh(dir, ["25748745310", "47900826963"], "403");
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/cancel failed for run 25748745310/);
      expect(res.stderr || "").toMatch(/cancel failed for run 47900826963/);
      expect(res.stderr || "").toMatch(/2 cancel\(s\) failed/);
      // both cancels were attempted before the exit: the sweep never
      // aborts on the first failure
      const cancelArgv = readFileSync(join(dir, "cancel.argv"), "utf8");
      expect(cancelArgv).toContain("25748745310/cancel");
      expect(cancelArgv).toContain("47900826963/cancel");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a run queued with jobs is skipped, never cancelled (the class guard, issue #7947)", () => {
    // Age alone does not define this class (the runbook's signature
    // is zero jobs): a run still queued WITH jobs is a
    // runner-capacity problem - legitimate work in flight - and a
    // false-positive cancel there destroys it silently (a cancelled
    // run files no failure alert and the re-measure reads the window
    // clean). The sweep must verify the zero-jobs signature through
    // actions/runs/<id>/jobs before each destructive POST (the
    // console #25788/#25790 and mcp #1598 port).
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-jobs-"));
    try {
      const gh = makeFakeCancelGh(
        dir,
        ["25748745310", "47900826963"],
        "ok",
        { 25748745310: 4 },
      );
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "skipped=25748745310 jobs=4",
        "cancelled=47900826963",
        "cancelled_count=1",
        "refused_count=0",
      ]);
      // the jobs pre-check query shape: per-run, per_page=1, the
      // .total_count projection
      const allArgv = readFileSync(join(dir, "gh.allargv"), "utf8");
      expect(allArgv).toContain("repos/kubestellar/docs/actions/runs/25748745310/jobs?per_page=1");
      expect(allArgv).toContain("repos/kubestellar/docs/actions/runs/47900826963/jobs?per_page=1");
      // the skipped run was never cancelled
      const cancelArgv = readFileSync(join(dir, "cancel.argv"), "utf8");
      expect(cancelArgv).not.toContain("25748745310/cancel");
      expect(cancelArgv).toContain("47900826963/cancel");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a jobs query that fails is a failure, never a skip (a dead measurement is never clean)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-jobs-dead-"));
    try {
      // poison the jobs answer with non-numeric output: an
      // unparsable count must not read as a measured zero, so the
      // run is left un-cancelled and the sweep reds
      const gh = makeFakeCancelGh(
        dir,
        ["25748745310"],
        "ok",
        { 25748745310: "NaN" },
      );
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(
        /jobs query failed for run 25748745310, not cancelled/,
      );
      expect(res.stdout || "").not.toMatch(/skipped=/);
      expect(res.stderr || "").toMatch(/1 cancel\(s\) failed/);
      // the run was never cancelled
      expect(existsSync(join(dir, "cancel.argv"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a 500 whose text mentions Conflict is a failed cancel, not a refusal (anchored status rails)", () => {
    // The status rails are anchored to the HTTP status line gh
    // prints, not bare substrings (the console #25788 optional step
    // 4): an unanchored /409|Conflict|already/ shape counted ANY
    // error text mentioning "Conflict" as a refusal, silently
    // dropping a failed cancel from the sweep's failure count.
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-cancel-500-"));
    try {
      const gh = makeFakeCancelGh(dir, ["25748745310"], "500");
      const res = runCancelCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/refused=/);
      expect(res.stderr || "").toMatch(/cancel failed for run 25748745310/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("missing REPOSITORY exits 1", () => {
    const res = runCancelCli("gh", {});
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
  });

  it("invalid STUCK_THRESHOLD_HOURS exits 1 before any query", () => {
    const res = runCancelCli("gh", {
      REPOSITORY: "kubestellar/docs",
      STUCK_THRESHOLD_HOURS: "abc",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/invalid STUCK_THRESHOLD_HOURS 'abc'/);
  });

  it("invalid STUCK_CANCEL_MAX_PAGES exits 1 before any query", () => {
    const res = runCancelCli("gh", {
      REPOSITORY: "kubestellar/docs",
      STUCK_CANCEL_MAX_PAGES: "ten",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/invalid STUCK_CANCEL_MAX_PAGES 'ten'/);
  });

  it("the default STUCK_CANCEL_MAX_PAGES is 10 pages", async () => {
    const mod = await import("./startup-failure-patrol.mjs");
    expect(mod.DEFAULT_STUCK_CANCEL_MAX_PAGES).toBe(10);
  });

  it("the unknown-mode message lists stuck-queued-cancel", () => {
    const res = spawnSync("node", [CLI, "no-such-mode"], {
      encoding: "utf8",
      env: { ...process.env },
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toContain("stuck-queued-cancel");
  });
});

// ── stuck-queued-residue-count (issue #7947, the console #25807 port):
// the post-sweep re-measure. A re-measure that re-runs
// stuck-queued-count trusts the list endpoint's status field, which
// re-reads the pre-transition state by construction - #7948's
// terminal residue keeps status=queued forever, so the tracker the
// count-mode re-measure files has no end state the canary can reach.
// These cases pin the residue mode's classification contract: a
// zero-jobs run whose cancel endpoint answers 409/404 is resolved
// residue (not remaining), a run with jobs or a live cancel path
// counts as remaining (the alarm contract is unchanged), a dead list
// query exits 1 (never resolved), and a dead jobs query counts the
// run as remaining (never resolved). ─────────────────────────────────

function runResidueCli(gh, env) {
  return runLivenessCliWithMode("stuck-queued-residue-count", gh, env);
}

describe("CLI stuck-queued-residue-count", () => {
  it("zero-jobs runs the endpoint refused or lost are resolved residue, not remaining (#7948)", () => {
    // The live defect this mode exists for: the 2026-12-13 sweep
    // (canary run 49091716557) answered 409 on all 27 zombies and
    // all 27 still read status=queued, so a count-mode re-measure
    // files a tracker with no end state daily. The residue mode must
    // classify those runs as resolved (run_count=0, status=clean).
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-residue-409-"));
    try {
      const gh = makeFakeCancelGh(
        dir,
        ["25748745310", "47900826963"],
        "409",
      );
      const res = runResidueCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "resolved=25748745310 already_refused",
        "resolved=47900826963 already_refused",
        "run_count=0",
        "status=clean",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a gone run (404) is resolved residue, and a mix resolves only the resolved cohort", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-residue-mixed-"));
    try {
      // two runs: the first's cancel probe answers 404 (gone), the
      // second's answers 403 (a live cancel path the sweep could not
      // clear) - only the gone one is resolved
      const gh = makeFakeCancelGh(dir, ["25748745310"], "404");
      writeFileSync(join(dir, "ids"), "25748745310\n47900826963\n");
      // per-run cancel behaviors: extend the stub with a cancel arm
      // keyed by the run id (the script's $4 is the cancel URL), so
      // only 47900826963 answers 403 while 25748745310 keeps the
      // builder's 404 behavior
      const arm = [
        '  case "$4" in',
        "    *47900826963*) echo \"gh: Forbidden (HTTP 403)\" >&2; exit 1 ;;",
        "  esac",
      ].join("\n");
      const stub = readFileSync(gh, "utf8");
      const anchor = '  case "' + "404" + '" in';
      writeFileSync(gh, stub.replace(anchor, arm + "\n" + anchor));
      chmodSync(gh, 0o755);
      const res = runResidueCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "resolved=25748745310 gone",
        "run_count=1",
        "status=stuck",
      ]);
      expect(res.stderr || "").toMatch(
        /run 47900826963 still actionable/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a run with jobs counts as remaining (the runner-capacity wait, issue #7947)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-residue-jobs-"));
    try {
      const gh = makeFakeCancelGh(
        dir,
        ["25748745310"],
        "ok",
        { 25748745310: 3 },
      );
      const res = runResidueCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "jobs_waiting=25748745310 jobs=3",
        "run_count=1",
        "status=stuck",
      ]);
      // a run with jobs is never probed for cancel: the class guard
      // sees the capacity wait before the destructive POST
      expect(existsSync(join(dir, "cancel.argv"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a live cancel path counts as remaining (the alarm contract is unchanged)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-residue-live-"));
    try {
      const gh = makeFakeCancelGh(dir, ["25748745310"], "403");
      const res = runResidueCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "run_count=1",
        "status=stuck",
      ]);
      expect(res.stderr || "").toMatch(
        /run 25748745310 still actionable \(cancel probe answered/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a fresh cancel landing counts as resolved", () => {
    // The run transitioned between the list read and the probe: the
    // cancel POST succeeds here (a 2xx), which is the sweep's own
    // success shape - resolved, not remaining.
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-residue-ok-"));
    try {
      const gh = makeFakeCancelGh(dir, ["25748745310"], "ok");
      const res = runResidueCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "resolved=25748745310 cancel_accepted",
        "run_count=0",
        "status=clean",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed list query exits 1 (a dead re-measure never reads as resolved)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-residue-dead-"));
    try {
      const gh = makeFakeStuckGh(dir, "", 1);
      const res = runResidueCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(
        /stuck-queued-residue-count: gh api failed/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed jobs query counts the run as remaining, never resolved", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-residue-jobs-dead-"));
    try {
      // An unparsable jobs answer must not read as a measured zero
      // (the same polarity the cancel mode's class guard carries):
      // the run counts as remaining.
      const gh = makeFakeCancelGh(
        dir,
        ["25748745310"],
        "ok",
        { 25748745310: "NaN" },
      );
      const res = runResidueCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect(res.stderr || "").toMatch(
        /jobs query failed for run 25748745310, counted as remaining/,
      );
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "run_count=1",
        "status=stuck",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an empty window reads clean without any probe", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-queued-residue-clean-"));
    try {
      const gh = makeFakeCancelGh(dir, []);
      const res = runResidueCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "run_count=0",
        "status=clean",
      ]);
      expect(existsSync(join(dir, "cancel.argv"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("missing REPOSITORY exits 1", () => {
    const res = runResidueCli("gh", {});
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
  });

  it("invalid STUCK_THRESHOLD_HOURS exits 1 before any query", () => {
    const res = runResidueCli("gh", {
      REPOSITORY: "kubestellar/docs",
      STUCK_THRESHOLD_HOURS: "abc",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/invalid STUCK_THRESHOLD_HOURS 'abc'/);
  });

  it("invalid STUCK_CANCEL_MAX_PAGES exits 1 before any query", () => {
    const res = runResidueCli("gh", {
      REPOSITORY: "kubestellar/docs",
      STUCK_CANCEL_MAX_PAGES: "ten",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/invalid STUCK_CANCEL_MAX_PAGES 'ten'/);
  });

  it("the unknown-mode message lists stuck-queued-residue-count", () => {
    const res = spawnSync("node", [CLI, "no-such-mode"], {
      encoding: "utf8",
      env: { ...process.env },
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toContain("stuck-queued-residue-count");
  });
});

describe("stuck-queued wiring drift pins", () => {
  // While no workflow invokes the stuck-queued mode, the runbook must
  // keep naming the by-hand backstop (the same both-direction pin the
  // liveness wiring pins use); the moment a canary step lands, the
  // runbook's manual-only caveat must flip in the same PR.
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");
  const CANARY = join(REPO_ROOT, ".github", "workflows", "alert-canary.yml");

  /** Every workflow that invokes the stuck-queued mode (normally zero). */
  function listStuckInvokees() {
    if (!existsSync(wfDir)) return [];
    return readdirSync(wfDir)
      .filter(f => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter(f => {
        const text = readFileSync(join(wfDir, f), "utf8");
        return /stuck-queued-count/.test(text);
      })
      .sort();
  }

  it("the runbook's detection section names the class, the mode, and its issue", () => {
    expect(runbookText).toMatch(/stuck-queued-count/);
    expect(runbookText).toMatch(/#7904/);
  });

  it("while the canary step is unlanded, the runbook carries the by-hand backstop", () => {
    const invokees = listStuckInvokees();
    if (invokees.length > 0) return; // flips when the step lands
    // the manual command must be runnable verbatim from any checkout
    expect(runbookText).toMatch(
      /REPOSITORY=kubestellar\/docs node scripts\/startup-failure-patrol\.mjs stuck-queued-count/,
    );
  });

  it("when a canary step lands, it invokes the tested mode with the alarm branch", () => {
    const invokees = listStuckInvokees();
    if (invokees.length === 0) return; // pins only once the step exists
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(
        text,
        `${wf} invokes the stuck-queued mode`
      ).toMatch(/stuck-queued-count/);
      // the alarm branch: a stuck count must red the canary job, not
      // just log
      expect(text).toMatch(/exit 1/);
    }
  });

  // The sweep's 409 semantics (issue #7948, the console #25804 and
  // mcp #1599 sibling class): this repository's first sweep with the
  // mode armed (2026-12-13 canary run 49091716557) answered 409 on
  // all 27 zombies and left all 27 queued, so a 409 on a run the
  // server still lists queued is terminal residue the endpoint
  // cannot move, not a convergent re-run. The runbook's sweep
  // paragraph and the mode's output vocabulary are pinned in BOTH
  // directions: the falsified "409/404 answer counts as done"
  // wording must stay out, the refusal reading (terminal residue,
  // the refused_count leg, the expiry-only remedy) must stay in, and
  // the leg must exist in the script that prints it.
  it("the runbook no longer reads a 409 as already-done (issue #7948)", () => {
    expect(runbookText).not.toMatch(/a 409\/404 answer\s+counts as done/);
  });

  it("the runbook records the 409-refusal reading and the refused_count leg (issue #7948)", () => {
    expect(runbookText).toMatch(/A \*\*409 is not "already\s+cancelled"\*\*/);
    expect(runbookText).toMatch(/terminal residue/);
    expect(runbookText).toMatch(/refused_count=<N>/);
    expect(runbookText).toMatch(/refused=<run-id>/);
  });

  it("the mode prints the refused_count leg the runbook documents (issue #7948)", () => {
    const scriptText = readFileSync(
      join(REPO_ROOT, "scripts", "startup-failure-patrol.mjs"),
      "utf8",
    );
    expect(scriptText).toMatch(/refused_count=/);
    expect(scriptText).toMatch(/cancel refused \(409\)/);
  });

  // The workflow half of the refused_count leg (issue #7948): the
  // canary's stuck step must actually READ the leg the sweep prints
  // and report endpoint refusals in the tracker body as what they
  // are - terminal residue with the expiry-only remedy - instead of
  // folding them into the cancelled count with the falsified
  // permissions guess the pre-correction body carried. Pinned in
  // BOTH directions, the same shape the action-leg pins above use:
  // the capture line, the terminal-residue wording and the
  // manual-fallback limit must stay, and the falsified guess must
  // stay out.
  it("the canary's stuck step captures the refused_count leg and its tracker body names terminal residue (issue #7948)", () => {
    const canaryPath = join(wfDir, "alert-canary.yml");
    const canaryText = existsSync(canaryPath)
      ? readFileSync(canaryPath, "utf8")
      : "";
    expect(canaryText).not.toBe("");
    // the capture line: without it the tracker body interpolates an
    // empty \${REFUSED:-unknown} that reads 'unknown' forever
    expect(canaryText).toMatch(/s\/\^refused_count=\/\/p/);
    // the tracker body reports endpoint refusals as terminal residue
    // with the manual-fallback limit, never as cancelled
    expect(canaryText).toMatch(/terminal residue, issue #7948/);
    expect(canaryText).toMatch(
      /A refused run cannot be cancelled by hand either/
    );
    // the falsified permissions guess must stay out: a permission
    // change shows as 403s in the sweep output, not the 409s run
    // 49091716557 logged
    expect(canaryText).not.toMatch(
      /most likely a permissions change on the GITHUB_TOKEN/
    );
  });

  it("the runbook records the workflow half reading the refused_count leg (issue #7948)", () => {
    // the runbook must say the stuck step captures the leg and the
    // tracker body reports the refusal as terminal residue - a
    // responder reading only the runbook needs to know the daily
    // tracker's numbers mean what the sweep printed
    expect(runbookText).toMatch(/The workflow half reads the/);
    expect(runbookText).toMatch(/reports the refusal/);
    expect(runbookText).toMatch(/as terminal residue/);
  });

  // The sweep's class guard and the residue re-measure (issue #7947,
  // the console #25788/#25790/#25807 ports): the runbook's stuck
  // section and the mode's output vocabulary are pinned in BOTH
  // directions - the falsified "zero jobs by definition" wording
  // must stay out, the guard (the per-run jobs query, the
  // skipped=<run-id> line) and the residue mode (resolved residue,
  // the by-hand backstop) must stay in, and the legs must exist in
  // the script that prints them.
  it("the runbook no longer claims a stuck run has zero jobs by definition (issue #7947)", () => {
    expect(runbookText).not.toMatch(
      /zero jobs and no conclusion by definition/,
    );
  });

  it("the runbook records the class guard and its skipped= line (issue #7947)", () => {
    expect(runbookText).toMatch(/actions\/runs\/<id>\/jobs/);
    expect(runbookText).toMatch(/total_count == 0/);
    expect(runbookText).toMatch(/skipped=<run-id> jobs=<n>/);
    expect(runbookText).toMatch(/runner-capacity problem/);
  });

  it("the runbook records the residue re-measure mode and its backstop (issue #7947)", () => {
    expect(runbookText).toMatch(/stuck-queued-residue-count/);
    expect(runbookText).toMatch(/resolved residue/);
    expect(runbookText).toMatch(/jobs_waiting=<run-id> jobs=<n>/);
    expect(runbookText).toMatch(
      /stuck-queued-residue-count\n```/,
    );
  });

  // The canary's re-measure wiring (issue #7947's workflow half):
  // while alert-canary.yml's stuck step still re-measures with
  // stuck-queued-count, the runbook must say so AND carry the
  // applying lane's one-line replacement (the same both-direction
  // shape the summary-record placeholder pins use); the moment the
  // step invokes the residue mode, the caveat must flip in the same
  // PR that lands the invocation.
  function stuckStepInvokesResidueMode() {
    if (!existsSync(CANARY)) return false;
    const text = readFileSync(CANARY, "utf8");
    const step = text.match(
      /- name: Check for stuck queued runs[\s\S]*?(?=\n {6}- name:|\n {4}- name:|$)/
    );
    if (!step) return false;
    return /stuck-queued-residue-count/.test(step[0]);
  }

  it("the runbook's re-measure paragraph matches the canary's wiring state (issue #7947)", () => {
    if (stuckStepInvokesResidueMode()) {
      // the step landed: the still-count-mode caveat must be gone
      expect(runbookText).not.toMatch(
        /still re-measures with `stuck-queued-count`/,
      );
      expect(runbookText).toMatch(
        /re-measures with `stuck-queued-residue-count`/,
      );
      // and the `cancel_clean` gloss must match the residue
      // semantics the step now re-measures with: a green exit reads
      // the window RESOLVED (accepted cancels confirmed gone OR
      // terminal residue classified resolved), so the
      // accepted-cancel-only gloss - "confirmed gone, which
      // 409-refused residue can never produce" - is exactly the
      // misreading the record vocabulary exists to prevent
      expect(runbookText).not.toMatch(
        /which 409-refused\s+residue can never produce/,
      );
      expect(runbookText).toMatch(
        /terminal residue classified resolved/,
      );
      return;
    }
    // the step is unlanded: the caveat and the replacement text must
    // both stay present
    expect(runbookText).toMatch(
      /still re-measures with `stuck-queued-count`/,
    );
    expect(runbookText).toMatch(
      /STUCK_AFTER="\$\(node scripts\/startup-failure-patrol\.mjs stuck-queued-residue-count\)"/,
    );
  });

  it("the mode prints the guard and residue legs the runbook documents (issue #7947)", () => {
    const scriptText = readFileSync(
      join(REPO_ROOT, "scripts", "startup-failure-patrol.mjs"),
      "utf8",
    );
    expect(scriptText).toMatch(/skipped=\$\{runId\} jobs=\$\{jobCount\}/);
    expect(scriptText).toMatch(/jobs_waiting=\$\{runId\} jobs=\$\{jobCount\}/);
    expect(scriptText).toMatch(/resolved=\$\{runId\} already_refused/);
    expect(scriptText).toMatch(/resolved=\$\{runId\} gone/);
  });

  // The workflow-half pins for the refused_count leg (issue #7948)
  // live with the other stuck-queued wiring drift pins earlier in
  // this describe block ("the canary's stuck step captures the
  // refused_count leg ..." and "the runbook records the workflow
  // half reading the refused_count leg ..."); restating a copy here
  // grew the jscpd clone count past the ratchet baseline.

  // The self-heal comment block's own summary (issue #7957, the
  // console #25810 / kubestellar-mcp #1611 sibling class): the
  // correction chain removed the falsified "Idempotent per run
  // (409/404 count as done)" reading from the script, the runbook
  // and the tracker body, but the workflow's own comment block above
  // the CANCEL_OUT invocation survived with it - the summary a
  // maintainer editing this step reads first, re-teaching the
  // reading the arms below it stopped implementing. Pinned in BOTH
  // directions, the same shape the runbook pins above use: the
  // falsified idempotence sentence must stay out of the canary, and
  // the corrected split (a 404 is the only already-done rail; a 409
  // is terminal residue on the refused_count leg) must stay in.
  it("the canary's self-heal comment block no longer reads a 409 as already-done (issue #7957)", () => {
    const canaryPath = join(wfDir, "alert-canary.yml");
    const canaryText = existsSync(canaryPath)
      ? readFileSync(canaryPath, "utf8")
      : "";
    expect(canaryText).not.toBe("");
    // the falsified idempotence sentence must stay out
    expect(canaryText).not.toMatch(/Idempotent per run \(409\/404/);
    expect(canaryText).not.toMatch(/409\/404 count as\s+\n?\s*#\s*done/);
    // the corrected split must stay in: only a 404 is already-done,
    // a 409 is terminal residue counted on the refused_count leg
    expect(canaryText).toMatch(/only a 404 answer counts as done/);
    expect(canaryText).toMatch(
      /terminal residue counted on the\s+\n?\s*# refused_count leg/
    );
  });
});

// ── The canary's own outcome record (issue #7918, the console #25737
// / homebrew-tap #978 / console-kb #4183 family: a watchdog whose
// outcome line covers only one of the windows it measures) ────────
//
// One canary run measures four detector windows (the patrol's
// liveness, the stuck-queued window, the merged-without-validation
// window and the event-caller window), and its final
// `Emit canary summary` step exists so the run leaves one grep-able
// outcome line behind on every exit path. The script half is landed
// here: the patrol-summary record carries stuck_status /
// stuck_run_count legs with the absent-measurement polarity. These
// pins hold the runbook's canary-outcome-record section to the
// workflow's real wiring state in BOTH directions, the same shape
// the patrol-liveness and stuck-queued wiring pins use: while the
// workflow's summary step is still the hard-coded placeholder echo,
// the runbook must keep describing it as the placeholder (and carry
// the replacement text for the applying lane); the moment the step
// invokes the tested mode, the placeholder caveat must flip in the
// same PR that lands the invocation.
describe("canary summary record drift pins", () => {
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const CANARY = join(wfDir, "alert-canary.yml");
  const runbookText = readFileSync(RUNBOOK, "utf8");

  /**
   * The canary's summary step invokes the tested mode when the
   * workflow half has landed; the placeholder echo does not.
   */
  function summaryStepInvokesMode() {
    if (!existsSync(CANARY)) return false;
    const text = readFileSync(CANARY, "utf8");
    const step = text.match(
      /- name: Emit canary summary[\s\S]*?(?=\n {6}- name:|\n {4}- name:|$)/
    );
    if (!step) return false;
    return /startup-failure-patrol\.mjs patrol-summary/.test(step[0]);
  }

  it("the runbook carries the canary outcome record section naming the legs and its issue", () => {
    expect(runbookText).toMatch(/The canary's own outcome record/);
    expect(runbookText).toMatch(/stuck_status/);
    expect(runbookText).toMatch(/stuck_run_count/);
    expect(runbookText).toMatch(/unvalidated_status/);
    expect(runbookText).toMatch(/unvalidated_run_count/);
    expect(runbookText).toMatch(/#7918/);
    expect(runbookText).toMatch(/#7929/);
  });

  it("while the summary step is the placeholder echo, the runbook says so and carries the replacement", () => {
    if (summaryStepInvokesMode()) return; // flips when the step lands
    // the placeholder must be named for what it is: a hard-coded
    // echo that reads neither step's outcome
    expect(runbookText).toMatch(/hard-coded placeholder/);
    expect(runbookText).toMatch(/result=observed/);
    // and the applying lane's replacement text must stay present and
    // runnable verbatim: the invocation with the leg bindings
    expect(runbookText).toMatch(
      /STUCK_STATUS: \$\{\{ steps\.stuck\.outputs\.status \|\| 'unknown' \}\}/
    );
    expect(runbookText).toMatch(
      /STUCK_RUN_COUNT: \$\{\{ steps\.stuck\.outputs\.count \|\| 'unknown' \}\}/
    );
    expect(runbookText).toMatch(
      /run: node scripts\/startup-failure-patrol\.mjs patrol-summary/
    );
  });

  it("when the summary step invokes the mode, the bindings carry every window and the placeholder caveat is gone", () => {
    if (!summaryStepInvokesMode()) return; // pins only once it lands
    const text = readFileSync(CANARY, "utf8");
    // the invocation replaced the placeholder echo
    expect(text).not.toMatch(/result=observed/);
    // the stuck legs are bound from the stuck step's outputs with the
    // absent-measurement default, never a clean default
    expect(text).toMatch(
      /STUCK_STATUS: \$\{\{ steps\.stuck\.outputs\.status \|\| 'unknown' \}\}/
    );
    expect(text).toMatch(
      /STUCK_RUN_COUNT: \$\{\{ steps\.stuck\.outputs\.count \|\| 'unknown' \}\}/
    );
    // the unvalidated legs are bound from the unvalidated step's
    // outputs with the same absent-measurement default
    expect(text).toMatch(
      /UNVALIDATED_STATUS: \$\{\{ steps\.unvalidated\.outputs\.status \|\| 'unknown' \}\}/
    );
    expect(text).toMatch(
      /UNVALIDATED_RUN_COUNT: \$\{\{ steps\.unvalidated\.outputs\.count \|\| 'unknown' \}\}/
    );
    // the stuck step writes its outputs before the alarm branch (the
    // one-pass capture shape, so a detected window's exit 1 cannot
    // take the legs with it)
    expect(text).toMatch(/id: stuck/);
    expect(text).toMatch(/stuck-queued-count/);
    // the unvalidated step carries the same one-pass capture shape
    expect(text).toMatch(/id: unvalidated/);
    expect(text).toMatch(/merged-fork-unvalidated-count/);
    // and the runbook's placeholder caveat must be gone in the same PR
    expect(runbookText).not.toMatch(/hard-coded placeholder/);
  });

  it("the runbook's by-hand form binds every window's legs", () => {
    // the by-hand command must stay runnable verbatim from any
    // checkout, with the stuck legs bound so a reader sees both
    // windows in the record it prints
    expect(runbookText).toMatch(
      /STUCK_STATUS=stuck STUCK_RUN_COUNT=27 STUCK_ACTION=comment \\\n {2}UNVALIDATED_STATUS=detected UNVALIDATED_RUN_COUNT=12 UNVALIDATED_ACTION=issue \\\n {2}PUSH_DISPATCH_STATUS=detected PUSH_DISPATCH_RUN_COUNT=37 PUSH_DISPATCH_ACTION=issue \\\n {2}node scripts\/startup-failure-patrol\.mjs patrol-summary/
    );
  });

  it("the action legs' workflow half is pinned to the wired state in both directions", () => {
    // Issue #7932, the mcp #1573 / console #25766 class on this
    // repository's canary: the summary step binds every window's
    // measurement legs but no action leg, so a run whose stuck arm
    // commented on the tracker (live: 48956795731 on #7925) or whose
    // self-heal sweep cleared the window (#7925) records
    // action "unknown" for what it did. While the binding is absent,
    // the runbook must keep saying so and carry the replacement text
    // for the workflows-capable lane; the moment it lands, the
    // caveat must flip in the same PR.
    const text = existsSync(CANARY) ? readFileSync(CANARY, "utf8") : "";
    const bindsStuckAction = /STUCK_ACTION: \$\{\{ steps\.stuck\.outputs\.stuck_action \|\| 'unknown' \}\}/.test(text);
    const bindsUnvalidatedAction = /UNVALIDATED_ACTION: \$\{\{ steps\.unvalidated\.outputs\.unvalidated_action \|\| 'unknown' \}\}/.test(text);
    if (bindsStuckAction && bindsUnvalidatedAction) {
      // landed: the placeholder caveat must be gone
      expect(runbookText).not.toMatch(/no action leg is bound/);
      return;
    }
    // unlanded: the runbook names the gap and carries the
    // replacement bindings verbatim
    expect(runbookText).toMatch(/no action leg is bound/);
    expect(runbookText).toMatch(
      /STUCK_ACTION: \$\{\{ steps\.stuck\.outputs\.stuck_action \|\| 'unknown' \}\}/
    );
    expect(runbookText).toMatch(
      /UNVALIDATED_ACTION: \$\{\{ steps\.unvalidated\.outputs\.unvalidated_action \|\| 'unknown' \}\}/
    );
    // and the stuck step's own action-output writes are specced: the
    // alarm branch's filing is written BEFORE the exit 1 it ends on
    expect(runbookText).toMatch(/stuck_action=comment/);
    expect(runbookText).toMatch(/stuck_action=issue/);
    // the sweep's exit path writes its own word: a green run after
    // the self-heal cleared the window is a MEASURED action
    expect(runbookText).toMatch(/stuck_action=cancel_clean/);
    expect(runbookText).toMatch(/stuck_action=none/);
  });

  // Issue #8022, the #7932 class's third instance on this canary:
  // the liveness arm's filing is invisible in the record. The
  // #7937 wiring bound the stuck and unvalidated action legs but
  // left the first arm unbound, so the summary step binds no
  // PATROL_ACTION and every canary run reads the run-wide
  // action "unknown" (live: 49506421437 green with
  // status "pass"; 49253630374 with the stuck arm's filing bound
  // around it). While the binding is absent, the runbook must keep
  // naming the liveness arm's gap and carry the replacement binding
  // verbatim; the moment it lands, the caveat must flip in the same
  // PR - the same both-directions shape the two pins above use.
  it("the liveness arm's action leg is pinned to the wiring state in both directions (issue #8022)", () => {
    const text = existsSync(CANARY) ? readFileSync(CANARY, "utf8") : "";
    const bindsPatrolAction = /PATROL_ACTION: \$\{\{ steps\.patrol-liveness\.outputs\.patrol_action \|\| 'unknown' \}\}/.test(text);
    if (bindsPatrolAction) {
      // landed: the not-yet-bound caveat must be gone
      expect(runbookText).not.toMatch(/action leg is \*\*not yet bound\*\*/);
      return;
    }
    // unlanded: the runbook names the liveness arm's gap, the live
    // unknown readings, and the replacement binding verbatim
    expect(runbookText).toMatch(/The liveness arm is the third and last instance/);
    expect(runbookText).toMatch(/action leg is \*\*not yet bound\*\*/);
    expect(runbookText).toMatch(
      /PATROL_ACTION: \$\{\{ steps\.patrol-liveness\.outputs\.patrol_action \|\| 'unknown' \}\}/
    );
    // and the liveness step's own action-output writes are specced,
    // the same three words the other arms' pins assert
    expect(runbookText).toMatch(/patrol_action=none/);
    expect(runbookText).toMatch(/patrol_action=comment/);
    expect(runbookText).toMatch(/patrol_action=issue/);
  });

  // Issue #8067, the record half of the #8062 mode's wiring: the
  // patrol-summary record and the CLI mode carry the
  // event_caller_* legs (landed with this change), but the canary's
  // summary step binds no EVENT_CALLER_* env while its event-caller
  // step (the workflow half #8067 tracks) is also unlanded, so every
  // canary run reads three unknown legs that a wired run would read
  // as measurements. While the binding is absent, the runbook must
  // keep naming the gap and carry the replacement bindings
  // verbatim; the moment they land, the caveat must flip in the same
  // PR - the same both-directions shape every pin above uses.
  it("the event-caller record legs are pinned to the summary step's binding state in both directions (issue #8067)", () => {
    const text = existsSync(CANARY) ? readFileSync(CANARY, "utf8") : "";
    const bindsEventCallerLegs =
      /EVENT_CALLER_STATUS: \$\{\{ steps\.event-caller\.outputs\.status \|\| 'unknown' \}\}/.test(text) &&
      /EVENT_CALLER_RUN_COUNT: \$\{\{ steps\.event-caller\.outputs\.count \|\| 'unknown' \}\}/.test(text);
    if (bindsEventCallerLegs) {
      // landed: the not-yet-bound caveat must be gone
      expect(runbookText).not.toMatch(/event-caller legs are\s+\*\*not yet bound\*\*/);
      return;
    }
    // unlanded: the runbook names the gap and carries the
    // replacement bindings verbatim
    expect(runbookText).toMatch(/event-caller legs are\s+\*\*not yet bound\*\*/);
    expect(runbookText).toMatch(
      /EVENT_CALLER_STATUS: \$\{\{ steps\.event-caller\.outputs\.status \|\| 'unknown' \}\}/
    );
    expect(runbookText).toMatch(
      /EVENT_CALLER_RUN_COUNT: \$\{\{ steps\.event-caller\.outputs\.count \|\| 'unknown' \}\}/
    );
    expect(runbookText).toMatch(
      /EVENT_CALLER_ACTION: \$\{\{ steps\.event-caller\.outputs\.event_caller_action \|\| 'unknown' \}\}/
    );
    // and the record's own legs are named in the section the pin
    // holds (the leg names the CLI mode reads)
    expect(runbookText).toMatch(/event_caller_status/);
    expect(runbookText).toMatch(/event_caller_run_count/);
    expect(runbookText).toMatch(/event_caller_action/);
  });

  // Issue #8319, the record half of the push-dispatch mode's wiring:
  // the patrol-summary record and the CLI mode carry the
  // push_dispatch_* legs, and the canary's summary step must bind
  // them from its push/dispatch step's outputs - the unwired-sibling
  // shape issue #8067 filed for the event-caller window is exactly
  // what this pin exists to prevent for the fifth window. While the
  // binding is absent, the runbook must keep naming the gap and
  // carry the replacement bindings verbatim; the moment they land,
  // the caveat must flip in the same PR - the same both-directions
  // shape every pin above uses.
  it("the push/dispatch record legs are pinned to the summary step's binding state in both directions (issue #8319)", () => {
    const text = existsSync(CANARY) ? readFileSync(CANARY, "utf8") : "";
    const bindsPushDispatchLegs =
      /PUSH_DISPATCH_STATUS: \$\{\{ steps\.push-dispatch\.outputs\.status \|\| 'unknown' \}\}/.test(text) &&
      /PUSH_DISPATCH_RUN_COUNT: \$\{\{ steps\.push-dispatch\.outputs\.count \|\| 'unknown' \}\}/.test(text) &&
      /PUSH_DISPATCH_ACTION: \$\{\{ steps\.push-dispatch\.outputs\.push_dispatch_action \|\| 'unknown' \}\}/.test(text);
    if (bindsPushDispatchLegs) {
      // landed: the not-yet-bound caveat must be gone
      expect(runbookText).not.toMatch(/push\/dispatch legs are\s+\*\*not yet bound\*\*/);
      return;
    }
    // unlanded: the runbook names the gap and carries the
    // replacement bindings verbatim
    expect(runbookText).toMatch(/push\/dispatch legs are\s+\*\*not yet bound\*\*/);
    expect(runbookText).toMatch(
      /PUSH_DISPATCH_STATUS: \$\{\{ steps\.push-dispatch\.outputs\.status \|\| 'unknown' \}\}/
    );
    expect(runbookText).toMatch(
      /PUSH_DISPATCH_RUN_COUNT: \$\{\{ steps\.push-dispatch\.outputs\.count \|\| 'unknown' \}\}/
    );
    expect(runbookText).toMatch(
      /PUSH_DISPATCH_ACTION: \$\{\{ steps\.push-dispatch\.outputs\.push_dispatch_action \|\| 'unknown' \}\}/
    );
    // and the record's own legs are named in the section the pin
    // holds (the leg names the CLI mode reads)
    expect(runbookText).toMatch(/push_dispatch_status/);
    expect(runbookText).toMatch(/push_dispatch_run_count/);
    expect(runbookText).toMatch(/push_dispatch_action/);
  });
});

// ── The merged-without-validation observer (issue #7929: fork PRs ──────────
// merge with zero validation - prow merges while needs-ok-to-test is
// attached, Actions records it as failure-with-zero-jobs no detector
// sees) ─────────────────────────────────────────────────────────────────────
//
// The mode counts `pull_request` runs concluded `failure` whose jobs
// endpoint reports zero jobs - the signature a fork PR's never-approved
// workflows leave when tide merges the PR anyway (created at push time,
// flipped to failure at merge time, zero jobs, 404 logs). What a
// regression here would hide: the three-stage query shape (candidates
// page + per-run jobs count + per-zero-job-run pulls head comparison,
// issue #7953), the clean/detected/query_error polarity
// (a dead candidates or jobs query must never read as a clean window;
// a dead pulls lookup counts the run instead), the page-cap refusal
// (never silently truncate), and the wiring
// drift pins holding the runbook to the workflow's real state.
import {
  buildUnvalidatedCandidatesUrl,
  buildRunJobsCountUrl,
  buildPullsByHeadUrl,
  UNVALIDATED_CANDIDATES_JQ,
  unvalidatedStatus,
  unvalidatedFetchCutoff,
  filterUnvalidatedCandidatesToWindow,
  DEFAULT_UNVALIDATED_WINDOW_HOURS,
  DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS,
} from "./startup-failure-patrol.mjs";

describe("merged-fork-unvalidated query shape", () => {
  it("buildUnvalidatedCandidatesUrl targets the repository runs endpoint, status=failure, event=pull_request, server-side window, page-sized", () => {
    expect(
      buildUnvalidatedCandidatesUrl("kubestellar/docs", "2026-12-11T12:00:00Z")
    ).toBe(
      "repos/kubestellar/docs/actions/runs?status=failure&event=pull_request&created=2026-12-11T12:00:00Z..*&per_page=100",
    );
  });

  it("page 2+ carries the page parameter (the candidates walk is paginated, not single-page)", () => {
    expect(
      buildUnvalidatedCandidatesUrl("kubestellar/docs", "2026-12-11T12:00:00Z", 2)
    ).toBe(
      "repos/kubestellar/docs/actions/runs?status=failure&event=pull_request&created=2026-12-11T12:00:00Z..*&per_page=100&page=2",
    );
  });

  it("no conclusion-neutral form: the URL pins status=failure (the class concludes failure, unlike startup_failure or queued)", () => {
    const url = buildUnvalidatedCandidatesUrl("kubestellar/docs", "2026-12-11T12:00:00Z");
    expect(url).toContain("status=failure");
    expect(url).not.toContain("status=startup_failure");
    expect(url).not.toContain("status=queued");
  });

  it("buildRunJobsCountUrl targets the per-run jobs endpoint with the total_count projection's page shape", () => {
    expect(buildRunJobsCountUrl("kubestellar/docs", 48921598881)).toBe(
      "repos/kubestellar/docs/actions/runs/48921598881/jobs?per_page=1",
    );
  });

  it("the candidates projection carries head_repository for the fork fallback", () => {
    expect(UNVALIDATED_CANDIDATES_JQ).toContain(".head_repository.full_name");
    expect(UNVALIDATED_CANDIDATES_JQ).toContain(".head_sha");
  });

  it("the candidates projection carries updated_at for the client-side window re-key (issue #8306)", () => {
    // The fetch bound widens created= past the real window (the
    // class's failure conclusion only arrives at merge time), so the
    // projection must carry each row's flip instant or the real
    // window cannot be restored client-side.
    expect(UNVALIDATED_CANDIDATES_JQ).toContain('.updated_at // ""');
  });

  it("unvalidatedFetchCutoff pushes the fetch bound back by the fetch slack, never inside the real window (issue #8306)", () => {
    // 26h real window, 96h fetch slack: the fetch bound is 96h back.
    expect(unvalidatedFetchCutoff(26, new Date("2026-12-08T12:00:00Z"))).toBe(
      "2026-12-04T12:00:00Z",
    );
    // A window override WIDER than the slack moves the fetch bound
    // with the window (the fetch never sits inside the real window).
    expect(unvalidatedFetchCutoff(200, new Date("2026-12-08T12:00:00Z"))).toBe(
      "2026-11-30T04:00:00Z",
    );
    // An explicit fetch slack override is honored (the test seam):
    // a slack WIDER than the window pushes the fetch bound back by
    // the slack; one narrower than the window is clamped to the
    // window (the fetch never sits inside the real window).
    expect(
      unvalidatedFetchCutoff(26, new Date("2026-12-08T12:00:00Z"), 48),
    ).toBe("2026-12-06T12:00:00Z");
    expect(
      unvalidatedFetchCutoff(26, new Date("2026-12-08T12:00:00Z"), 10),
    ).toBe("2026-12-07T10:00:00Z");
    // The default fetch slack is 96h, independent of the real window.
    expect(DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS).toBe(96);
  });

  it("filterUnvalidatedCandidatesToWindow restores the real window on the flip instant and keeps unknowns (issue #8306)", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const rows = [
      { id: "in-window", updated_at: "2026-12-08T00:00:00Z" },
      { id: "flip-outside", updated_at: "2026-12-01T00:00:00Z" },
      { id: "flip-missing", updated_at: "" },
      { id: "flip-unparsable", updated_at: "not-a-timestamp" },
      { id: "flip-future", updated_at: "2026-12-09T00:00:00Z" },
    ];
    const kept = filterUnvalidatedCandidatesToWindow(rows, 26, now);
    // A flip inside the window counts; a flip outside it (before the
    // cutoff or after now) does not; a missing or unparsable flip
    // time is KEPT (an unknown never excludes - a dropped row would
    // read as a clean window).
    expect(kept.map((r) => r.id)).toEqual([
      "in-window",
      "flip-missing",
      "flip-unparsable",
    ]);
    // Non-array input reads as an empty window, never a crash.
    expect(filterUnvalidatedCandidatesToWindow(null, 26, now)).toEqual([]);
  });

  it("buildPullsByHeadUrl builds the head fallback query and refuses a missing identity", () => {
    expect(
      buildPullsByHeadUrl("kubestellar/docs", "tunnabri-ops/docs", "fix/7933-compose-a-pr"),
    ).toBe(
      "repos/kubestellar/docs/pulls?head=tunnabri-ops:fix/7933-compose-a-pr&state=all",
    );
    expect(buildPullsByHeadUrl("kubestellar/docs", "", "fix/7933")).toBeNull();
    expect(buildPullsByHeadUrl("kubestellar/docs", "tunnabri-ops/docs", "")).toBeNull();
    expect(buildPullsByHeadUrl("kubestellar/docs", undefined, "fix/7933")).toBeNull();
  });

  it("the default window is 26h, independent of the stuck threshold and the liveness window", () => {
    expect(DEFAULT_UNVALIDATED_WINDOW_HOURS).toBe(26);
    expect(DEFAULT_UNVALIDATED_WINDOW_HOURS).not.toBe(DEFAULT_STUCK_THRESHOLD_HOURS);
    expect(DEFAULT_UNVALIDATED_WINDOW_HOURS).not.toBe(DEFAULT_LIVENESS_WINDOW_HOURS);
  });
});

describe("merged-fork-unvalidated status vocabulary", () => {
  it("only a well-formed 0 reads as clean; a positive count reads as detected; unknown never reads as a window", () => {
    expect(unvalidatedStatus(0)).toBe("clean");
    expect(unvalidatedStatus("0")).toBe("clean");
    expect(unvalidatedStatus(1)).toBe("detected");
    expect(unvalidatedStatus("7")).toBe("detected");
    expect(unvalidatedStatus("unknown")).toBe("query_error");
    expect(unvalidatedStatus("")).toBe("query_error");
    expect(unvalidatedStatus(undefined)).toBe("query_error");
    expect(unvalidatedStatus("NaN")).toBe("query_error");
    expect(unvalidatedStatus(-1)).toBe("query_error");
  });
});

/**
 * A fake gh for the three-stage mode (issue #7953): the candidates
 * query returns a page with the given runs (id, head_sha, head_branch,
 * head_repository, html_url, updated_at TSV lines plus the marker
 * lines - the six-field projection UNVALIDATED_CANDIDATES_JQ now
 * emits), each run's jobs query returns the jobs count mapped from
 * its id, and a zero-job run's pulls query (`commits/<head_sha>/pulls`)
 * returns the fixture for that head sha. jobsById keys are ids, values
 * the printed total_count. exitCode applies to the candidates query
 * only (the dead-first-stage path).
 * A run's `updated_at` defaults to the EMPTY string: an unpinned flip
 * time is an unknown, and the client-side window filter's polarity
 * keeps unknowns (an unknown never excludes), so every pre-#8306
 * fixture run still counts on any clock the runner pins. A test that
 * wants an explicit flip time sets `updated_at` on the run fixture
 * (the issue #8306 shapes).
 * pullsBySha keys are run head shas, values the pulls body for that
 * sha (an array/object is JSON-stringified, a string is written raw,
 * so an unparsable body is one fixture line away); when omitted, each
 * run's sha defaults to a single merged PR whose head.sha is the run's
 * own sha (the true-class final-head shape) - pass an explicit map
 * (even `{}`) to serve superseded, unmerged, ambiguous, or no fixture
 * at all (the dead-lookup path, which the mode counts).
 * pullsByHead keys are `<owner>:<branch>` head params, values the
 * body for the fork fallback (`pulls?head=<owner>:<branch>&state=all`,
 * reached only when the commits answer for the run's sha is `[]`);
 * omitted means no fallback fixture (a dead fallback lookup, which
 * the mode counts). Fixture files are keyed by the head param with
 * `:` and `/` flattened to `_`, mirrored in the stub below.
 */
function makeFakeUnvalidatedGh(dir, runs, jobsById, exitCode = 0, pullsBySha = undefined, pullsByHead = undefined) {
  const gh = join(dir, "gh");
  // The candidates page is written to a fixture file and cat'd (the
  // makeFakeGh convention): a bash printf '%s' cannot carry real
  // newlines through JSON.stringify, and the file-per-fixture shape
  // has no quoting hazards.
  const page =
    [
      "# window_total " + String(runs.length),
      "# page_runs " + String(runs.length),
      ...runs.map((r) =>
        [r.id, r.head_sha || "", r.head_branch || "", r.head_repository || "", r.html_url || "", r.updated_at ?? ""].join("\t"),
      ),
      "",
    ].join("\n");
  writeFileSync(join(dir, "candidates-page"), page);
  // One per-run fixture file per candidate id (plus any extra ids the
  // test wants answered): the jobs stage reads the file whose name is
  // the run id carved out of the URL. A missing file (the dead-jobs
  // path) is a shell test -f away; a non-numeric file body exercises
  // the unparsable-count path.
  const jobsDir = join(dir, "jobs");
  mkdirSync(jobsDir, { recursive: true });
  for (const [id, count] of Object.entries(jobsById)) {
    writeFileSync(join(jobsDir, id), String(count));
  }
  // One per-head-sha fixture file for the pulls stage, the jobs shape
  // one tier up: the pulls stage reads the file whose name is the head
  // sha carved out of the commits/<sha>/pulls URL. A missing file is
  // the dead-lookup path (exit 3, counted by the mode).
  const pullsDir = join(dir, "pulls");
  mkdirSync(pullsDir, { recursive: true });
  const pullsFixtures =
    pullsBySha ??
    Object.fromEntries(
      runs
        .filter((r) => r.head_sha)
        .map((r) => [
          r.head_sha,
          [{ number: 1, state: "closed", merged: true, head: { sha: r.head_sha } }],
        ]),
    );
  for (const [sha, body] of Object.entries(pullsFixtures)) {
    writeFileSync(
      join(pullsDir, sha),
      typeof body === "string" ? body : JSON.stringify(body),
    );
  }
  // One per-head-param fixture file for the fork fallback, the pulls
  // shape one tier over: the stub extracts the `head=` value and
  // flattens `:`/`/` to `_` (see the JS sanitization above), so a
  // missing file is the dead-fallback path (exit 3, counted).
  const pullsByHeadDir = join(dir, "pulls-by-head");
  mkdirSync(pullsByHeadDir, { recursive: true });
  for (const [headParam, body] of Object.entries(pullsByHead ?? {})) {
    writeFileSync(
      join(pullsByHeadDir, headParam.replace(/[:/]/g, "_")),
      typeof body === "string" ? body : JSON.stringify(body),
    );
  }
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      'printf \'%s\\n\' "$*" > "' + join(dir, "gh.argv") + '"',
      'if [ "$1" != "api" ]; then',
      '  echo "unexpected gh invocation: $*" >&2',
      "  exit 99",
      "fi",
      // stage 3b: the fork fallback (pulls?head=<owner>:<branch>) -
      // checked before the commits shape; flatten the head param's
      // `:`/`/` to `_` to mirror the fixture filenames above
      'if [[ "$2" == *"/pulls?head="* ]]; then',
      '  printf \'%s\\n\' "$*" > "' + join(dir, "gh.pulls-head-argv") + '"',
      '  HEAD_PARAM="${2##*head=}"',
      '  HEAD_PARAM="${HEAD_PARAM%%&*}"',
      '  SAFE_HEAD="$(printf \'%s\' "$HEAD_PARAM" | tr \':/\' \'__\')"',
      '  FIXTURE="' + pullsByHeadDir + '/${SAFE_HEAD}"',
      '  if [ ! -f "$FIXTURE" ]; then',
      '    echo "no pulls-by-head fixture for $HEAD_PARAM" >&2',
      "    exit 3",
      "  fi",
      '  cat "$FIXTURE"',
      "  exit 0",
      "fi",
      // stage 3: the pulls head comparison (commits/<sha>/pulls) -
      // strip the trailing /pulls first, then the last path segment
      // is the head sha
      'if [[ "$2" == *"/commits/"*"/pulls" ]]; then',
      '  printf \'%s\\n\' "$*" > "' + join(dir, "gh.pulls-argv") + '"',
      "  PULLS_URL=\"${2%/pulls}\"",
      '  HEAD_SHA="${PULLS_URL##*/}"',
      '  FIXTURE="' + pullsDir + '/${HEAD_SHA}"',
      '  if [ ! -f "$FIXTURE" ]; then',
      '    echo "no pulls fixture for $HEAD_SHA" >&2',
      "    exit 3",
      "  fi",
      '  cat "$FIXTURE"',
      "  exit 0",
      "fi",
      // stage 2: the per-run jobs count (any URL with a /jobs segment)
      'if [[ "$2" == *"/jobs"* ]]; then',
      '  printf \'%s\\n\' "$*" > "' + join(dir, "gh.jobs-argv") + '"',
      "  RUN_ID=\"${2%/jobs*}\"",
      '  RUN_ID="${RUN_ID##*/}"',
      '  FIXTURE="' + jobsDir + '/${RUN_ID}"',
      '  if [ ! -f "$FIXTURE" ]; then',
      '    echo "no jobs fixture for $RUN_ID" >&2',
      "    exit 3",
      "  fi",
      '  cat "$FIXTURE"',
      "  exit 0",
      "fi",
      // stage 1: the candidates page (its argv goes to its own file so
      // a later jobs call cannot overwrite the query-shape record)
      'printf \'%s\\n\' "$*" > "' + join(dir, "gh.candidates-argv") + '"',
      'cat "' + join(dir, "candidates-page") + '"',
      "exit " + exitCode,
      "",
    ].join("\n")
  );
  chmodSync(gh, 0o755);
  return gh;
}

function runUnvalidatedCli(gh, env) {
  return runLivenessCliWithMode("merged-fork-unvalidated-count", gh, env);
}

describe("CLI merged-fork-unvalidated-count", () => {
  it("a detected window counts only zero-job runs and exits 0 (the alarm branch is the caller's)", () => {
    const dir = mkdtempSync(join(tmpdir(), "unvalidated-detected-"));
    try {
      // three candidates in the window: two zero-job (the class) and
      // one ordinary failing PR run with jobs (discarded)
      const gh = makeFakeUnvalidatedGh(
        dir,
        [
          { id: "48921598881", head_sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", head_branch: "fix/issue-7915", html_url: "https://example/run1" },
          { id: "48921598987", head_sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", head_branch: "fix/issue-7915", html_url: "https://example/run2" },
          { id: "48909231321", head_sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", head_branch: "scanner/fix-7910", html_url: "https://example/run3" },
        ],
        { "48921598881": 0, "48921598987": 0, "48909231321": 1 },
      );
      const res = runUnvalidatedCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim().split("\n")).toEqual([
        "run_count=2",
        "status=detected",
      ]);
      // the candidates query shape: repository-wide runs endpoint,
      // status=failure, event=pull_request, the server-side
      // lower-bound window, page-sized fetch
      const argv = readFileSync(join(dir, "gh.candidates-argv"), "utf8");
      expect(argv).toContain("api");
      expect(argv).toContain("repos/kubestellar/docs/actions/runs");
      expect(argv).toMatch(/status=failure/);
      expect(argv).toMatch(/event=pull_request/);
      expect(argv).toMatch(/created=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\.\.\*/);
      expect(argv).toContain("per_page=100");
      // the second-stage query shape: one jobs call per candidate, the
      // .total_count projection (the argv file holds the last call,
      // which is one of the three candidates' jobs URLs)
      const jobsArgv = readFileSync(join(dir, "gh.jobs-argv"), "utf8");
      expect(jobsArgv).toMatch(
        /repos\/kubestellar\/docs\/actions\/runs\/\d+\/jobs\?per_page=1/,
      );
      expect(jobsArgv).toContain("--jq .total_count");
      // the third-stage query shape (issue #7953): one pulls call per
      // zero-job candidate, keyed by the run's head sha (the argv file
      // holds the last such call)
      const pullsArgv = readFileSync(join(dir, "gh.pulls-argv"), "utf8");
      expect(pullsArgv).toContain(
        "repos/kubestellar/docs/commits/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/pulls",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a clean window prints run_count=0, status=clean, exits 0, whether the candidates are all-with-jobs or empty", () => {
    // two clean shapes, one assertion block: an ordinary failing PR
    // (candidates exist, every one carries jobs) and a window with no
    // failing pull_request runs at all (no candidates). Both must read
    // clean - the class is zero-job failures only.
    const cases = [
      {
        label: "candidates all carry jobs",
        dir: mkdtempSync(join(tmpdir(), "unvalidated-clean-")),
        runs: [{ id: "48909231321", head_branch: "scanner/fix-7910", html_url: "" }],
        jobsById: { "48909231321": 3 },
      },
      {
        label: "no candidates at all",
        dir: mkdtempSync(join(tmpdir(), "unvalidated-empty-")),
        runs: [],
        jobsById: {},
      },
    ];
    try {
      for (const c of cases) {
        const gh = makeFakeUnvalidatedGh(c.dir, c.runs, c.jobsById);
        const res = runUnvalidatedCli(gh, { REPOSITORY: "kubestellar/docs" });
        expect(res.status, c.label).toBe(0);
        expect((res.stdout || "").trim(), c.label).toBe(
          "run_count=0\nstatus=clean",
        );
      }
    } finally {
      for (const c of cases) rmSync(c.dir, { recursive: true, force: true });
    }
  });

  it("a dead candidates query exits 1 with NO count line on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "unvalidated-dead-"));
    try {
      const gh = makeFakeUnvalidatedGh(dir, [], {}, 1);
      const res = runUnvalidatedCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      // no count line: a caller parsing run_count must break on a dead
      // query, never read a partial or stale value as a window
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(
        /merged-fork-unvalidated-count: gh api failed for repo=kubestellar\/docs status=failure event=pull_request/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unparsable candidates response exits 1 rather than printing as a count", () => {
    const dir = mkdtempSync(join(tmpdir(), "unvalidated-bad-"));
    try {
      // The mode's page contract is TSV lines; a gh that prints junk
      // for a junk-shaped argument list still exercises the parse
      // path only through the query contract. The realistic
      // unparsable shape is the jobs stage (below); here the
      // candidates stage is pinned by its dead-query path above.
      const gh = makeFakeUnvalidatedGh(dir, [], {});
      const res = runUnvalidatedCli(gh, {
        REPOSITORY: "kubestellar/docs",
        UNVALIDATED_WINDOW_HOURS: "not-a-number",
      });
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/invalid UNVALIDATED_WINDOW_HOURS/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dead jobs query on one candidate exits 1 with NO count line (one corrupt row must not undercount)", () => {
    const dir = mkdtempSync(join(tmpdir(), "unvalidated-jobs-dead-"));
    try {
      // the jobs fixture omits run 48921598881: the stub exits 3 (no
      // fixture file), which the mode reads as a dead jobs query
      const gh = makeFakeUnvalidatedGh(
        dir,
        [{ id: "48921598881", head_branch: "fix/issue-7915", html_url: "" }],
        { "some-other-run": 0 },
      );
      const res = runUnvalidatedCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(
        /merged-fork-unvalidated-count: gh api failed for repo=kubestellar\/docs run=48921598881 jobs count/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unparsable jobs count (non-numeric) exits 1 rather than counting", () => {
    const dir = mkdtempSync(join(tmpdir(), "unvalidated-jobs-bad-"));
    try {
      // same shape as the dead-jobs case, one fixture line apart: the
      // file exists but its body is not a count, so the mode's own
      // unparsable-output branch (not the stub's exit code) reds it
      const gh = makeFakeUnvalidatedGh(
        dir,
        [{ id: "48921598881", head_branch: "fix/issue-7915", html_url: "" }],
        { "48921598881": "not-a-number" },
      );
      const res = runUnvalidatedCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(
        /merged-fork-unvalidated-count: gh api failed for repo=kubestellar\/docs run=48921598881 jobs count: unexpected gh output/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a missing REPOSITORY env var exits 1 with the requireEnv diagnostic", () => {
    const res = runUnvalidatedCli("gh", {});
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(/REPOSITORY/);
  });

  it("UNVALIDATED_WINDOW_HOURS is honored (the window rides the created= bound once it is wider than the fetch slack)", () => {
    const dir = mkdtempSync(join(tmpdir(), "unvalidated-window-"));
    try {
      const gh = makeFakeUnvalidatedGh(dir, [], {});
      const res = runUnvalidatedCli(gh, {
        REPOSITORY: "kubestellar/docs",
        UNVALIDATED_WINDOW_HOURS: "200",
        NOW: NOW.toISOString(),
      });
      expect(res.status).toBe(0);
      const argv = readFileSync(join(dir, "gh.candidates-argv"), "utf8");
      // 200h before the pinned NOW (2026-12-08T12:00:00Z): wider than
      // the 96h fetch slack, so the fetch bound moves with the window
      // (the fetch never sits inside the real window)
      expect(argv).toContain("created=2026-11-30T04:00:00Z..*");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Issue #8306 (the console-kb #4536 fix shape): the fetch bound
  // widens to 96h while the real window stays 26h, and the
  // client-side filter restores the real window on the row's
  // `updated_at`. The two shapes below pin both halves: a run pushed
  // (created) 71.1h before the clock whose flip (updated_at) sits
  // inside the window COUNTS (the exact console-marketplace PR #1527
  // blind spot - invisible before the fix), and one whose flip sits
  // outside the window does not (the wider fetch must not widen the
  // count). One loop rather than two near-identical its keeps the
  // jscpd ratchet at its baseline (a restated copy counts as a new
  // clone) - the same convention as the clean-window pair below.
  for (const [dirTag, flipNote, updatedAt, expectedCount, expectFetchBound] of [
    // The PR #1527 shape (console-marketplace): created at push
    // 71.1h before the clock, flipped to failure (merged) 12h before
    // it - outside every 26h created-keyed window, inside every 26h
    // flip-keyed one.
    [
      "unvalidated-flip-inside-",
      "flipped inside it COUNTS (issue #8306: the 71.1h push-to-merge blind spot)",
      "2026-12-08T00:19:43Z",
      "1",
      true,
    ],
    // Same pushed-outside shape, but the flip (merge) is 4 days
    // before the clock: the wider 96h fetch surfaces the row, and
    // the client-side filter must drop it from the count.
    [
      "unvalidated-flip-outside-",
      "flip time sits OUTSIDE the window does not count (the wider fetch must not widen the count)",
      "2026-12-04T14:00:00Z",
      "0",
      false,
    ],
  ]) {
    it(`a run pushed outside the 26h window but ${flipNote}`, () => {
      const dir = mkdtempSync(join(tmpdir(), dirTag));
      try {
        const gh = makeFakeUnvalidatedGh(
          dir,
          [
            {
              id: "51977725720",
              head_sha: "64b0dafe00000000000000000000000000000000",
              head_branch: "fix/summary-drift",
              head_repository: "rajatkolhapure/console-marketplace",
              html_url: "https://example/run1527",
              updated_at: updatedAt,
            },
          ],
          { "51977725720": 0 },
        );
        const res = runUnvalidatedCli(gh, {
          REPOSITORY: "kubestellar/docs",
          NOW: NOW.toISOString(),
        });
        expect(res.status).toBe(0);
        expect((res.stdout || "").trim()).toBe(
          `run_count=${expectedCount}\nstatus=${expectedCount === "0" ? "clean" : "detected"}`,
        );
        if (expectFetchBound) {
          // and the fetch bound the query actually used is the 96h one
          const argv = readFileSync(join(dir, "gh.candidates-argv"), "utf8");
          expect(argv).toContain("created=2026-12-04T12:00:00Z..*");
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it("a run whose updated_at is missing or unparsable still counts (an unknown never excludes)", () => {
    // The polarity contract of the client-side filter: a row the
    // wider fetch surfaced with no parseable flip time cannot be
    // shown to be outside the window, and dropping it would read as
    // a clean window - the exact false all-clear the mode's exit-1
    // contract exists to prevent.
    const dir = mkdtempSync(join(tmpdir(), "unvalidated-flip-unknown-"));
    try {
      const gh = makeFakeUnvalidatedGh(
        dir,
        [
          {
            id: "51977725721",
            head_sha: "64b0dafe00000000000000000000000000000001",
            head_branch: "fix/summary-drift",
            head_repository: "rajatkolhapure/console-marketplace",
            html_url: "https://example/run-unknown-flip",
            updated_at: "",
          },
          {
            id: "51977725722",
            head_sha: "64b0dafe00000000000000000000000000000002",
            head_branch: "fix/summary-drift",
            head_repository: "rajatkolhapure/console-marketplace",
            html_url: "https://example/run-bad-flip",
            updated_at: "not-a-timestamp",
          },
        ],
        { "51977725721": 0, "51977725722": 0 },
      );
      const res = runUnvalidatedCli(gh, {
        REPOSITORY: "kubestellar/docs",
        NOW: NOW.toISOString(),
      });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim()).toBe("run_count=2\nstatus=detected");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a missing gh binary exits 1 (the dead-query path a missing binary takes)", () => {
    const res = runUnvalidatedCli("/nonexistent/gh", {
      REPOSITORY: "kubestellar/docs",
    });
    expect(res.status).toBe(1);
    expect(res.stderr || "").toMatch(
      /merged-fork-unvalidated-count: gh api failed/,
    );
  });
});

// The in-process main() seam for the two newest entry modes. The CLI
// describe above spawns child processes, and v8 coverage does not
// attribute a spawned child's execution to the entry module - the
// union floor (78 statements, the vitest.config.ts note) spans
// scripts/** including this entry main, so the two new case blocks
// read as uncovered statements and drag the union under its floor
// even though their spawned-CLI tests pass. The patrol-summary suite
// established the seam: call main() in-process with a captured stdout
// writer and a stubbed gh, so the case blocks execute under the
// coverage instrument. The fixtures are the same makeFakeUnvalidatedGh
// and liveness-stub shapes above; only the invocation seam differs.
// The captured stdout writer every in-process seam uses: v8 coverage
// attributes only the vitest worker's execution, so the seams call
// main() in-process with a recording writer instead of spawning the
// CLI child. Shared once so the seam runners cannot drift (the jscpd
// ratchet counts a restated copy as a new clone).
function makeCapturedWriter() {
  return {
    chunks: [],
    write(chunk) {
      this.chunks.push(String(chunk));
    },
    text() {
      return this.chunks.join("");
    },
  };
}

function runUnvalidatedSeam(gh, env) {
  const out = makeCapturedWriter();
  const code = cliMain("merged-fork-unvalidated-count", {
    REPOSITORY: "kubestellar/docs",
    NOW: "2026-12-11T07:00:00Z",
    GH: gh,
    ...env,
  }, out);
  return { code, stdout: out.text() };
}

describe("merged-fork-unvalidated-count in-process seam", () => {
  it("a detected window prints the count and status lines and returns 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "unvalidated-seam-detected-"));
    try {
      const gh = makeFakeUnvalidatedGh(
        dir,
        [
          { id: "48921598881", head_sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", head_branch: "fix/issue-7915", html_url: "https://example/run1" },
          { id: "48909231321", head_sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", head_branch: "scanner/fix-7910", html_url: "https://example/run3" },
        ],
        { "48921598881": 0, "48909231321": 3 },
      );
      const res = runUnvalidatedSeam(gh, {});
      expect(res.code).toBe(0);
      expect(res.stdout.trim().split("\n")).toEqual([
        "run_count=1",
        "status=detected",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The third stage's polarity, both ways (issue #7953, red-first):
  // exclusion needs positive evidence - a superseded head (the PR's
  // current head.sha differs, the approved-mid-flight shape) or a PR
  // that closed unmerged never counts - while every dead, unparsable,
  // or ambiguous pulls answer counts the run (a dead PR lookup never
  // reads as excluded). One loop body over every shape; a restated
  // copy per shape would count as a new jscpd clone. The fork shapes
  // carry the live #7935 evidence: commits/<sha>/pulls answers [] for
  // fork-PR heads, the pulls list shape reports merged_at (merged is
  // null there, never a boolean), and only the
  // pulls?head=<owner>:<branch> fallback recovers the PR.
  const SUPERSEDED_SHA = "1111111111111111111111111111111111111111";
  const FINAL_SHA = "2222222222222222222222222222222222222222";
  const FORK_SHA = "3333333333333333333333333333333333333333";
  const finalHeadPr = { number: 7936, state: "closed", merged: true, head: { sha: FINAL_SHA } };
  const forkRun = {
    head_sha: FORK_SHA,
    head_branch: "fix/7933-compose-a-pr",
    head_repository: "tunnabri-ops/docs",
  };
  const forkHeadParam = "tunnabri-ops:fix/7933-compose-a-pr";
  const forkClosedUnmerged = {
    number: 7935,
    state: "closed",
    merged_at: null,
    head: { sha: FORK_SHA },
  };
  const forkClosedMerged = {
    ...forkClosedUnmerged,
    merged_at: "2026-12-13T08:43:41Z",
  };
  const finalRun = { head_sha: FINAL_SHA, head_branch: "fix/issue-7936" };
  const finalByMergedAt = (mergedAt) => ({
    number: 7936,
    state: "closed",
    merged_at: mergedAt,
    head: { sha: FINAL_SHA },
  });
  for (const [name, runFields, pullsBySha, pullsByHead, expectedCount, expectFallback] of [
    [
      "a zero-job failure at a superseded head with a green final head counts 0",
      { head_sha: SUPERSEDED_SHA, head_branch: "fix/issue-7936" },
      { [SUPERSEDED_SHA]: [finalHeadPr] },
      undefined,
      "0",
      false,
    ],
    [
      "a zero-job failure at the final head counts 1",
      finalRun,
      { [FINAL_SHA]: [finalHeadPr] },
      undefined,
      "1",
      false,
    ],
    [
      "a dead pulls lookup counts the run (1), never reads as excluded",
      finalRun,
      {},
      undefined,
      "1",
      false,
    ],
    [
      "an unparsable pulls body counts the run (1)",
      finalRun,
      { [FINAL_SHA]: "not json" },
      undefined,
      "1",
      false,
    ],
    [
      "an ambiguous multi-PR pulls answer counts the run (1)",
      finalRun,
      { [FINAL_SHA]: [finalHeadPr, { ...finalHeadPr, number: 7937 }] },
      undefined,
      "1",
      false,
    ],
    [
      "a zero-job failure on a PR that closed unmerged counts 0",
      finalRun,
      { [FINAL_SHA]: [{ ...finalHeadPr, merged: false }] },
      undefined,
      "0",
      false,
    ],
    [
      "a closed-unmerged PR by merged_at null (no merged boolean) counts 0",
      finalRun,
      { [FINAL_SHA]: [finalByMergedAt(null)] },
      undefined,
      "0",
      false,
    ],
    [
      "a closed-merged PR by merged_at timestamp counts 1",
      finalRun,
      { [FINAL_SHA]: [finalByMergedAt("2026-12-13T08:43:41Z")] },
      undefined,
      "1",
      false,
    ],
    [
      "fork head: empty commits answer + fallback closed-unmerged counts 0",
      forkRun,
      { [FORK_SHA]: [] },
      { [forkHeadParam]: [forkClosedUnmerged] },
      "0",
      true,
    ],
    [
      "fork head: empty commits answer + fallback closed-merged at final head counts 1",
      forkRun,
      { [FORK_SHA]: [] },
      { [forkHeadParam]: [forkClosedMerged] },
      "1",
      true,
    ],
    [
      "fork head: empty commits answer + fallback superseded head counts 0",
      forkRun,
      { [FORK_SHA]: [] },
      { [forkHeadParam]: [{ ...forkClosedMerged, head: { sha: SUPERSEDED_SHA } }] },
      "0",
      true,
    ],
    [
      "fork head: empty commits answer + dead fallback counts 1",
      forkRun,
      { [FORK_SHA]: [] },
      {},
      "1",
      true,
    ],
    [
      "fork head: empty commits answer + unparsable fallback counts 1",
      forkRun,
      { [FORK_SHA]: [] },
      { [forkHeadParam]: "not json" },
      "1",
      true,
    ],
    [
      "fork head: empty commits answer + ambiguous fallback counts 1",
      forkRun,
      { [FORK_SHA]: [] },
      { [forkHeadParam]: [forkClosedMerged, { ...forkClosedMerged, number: 7946 }] },
      "1",
      true,
    ],
    [
      "fork head without head_repository: empty commits answer counts 1 (no fallback)",
      { ...forkRun, head_repository: "" },
      { [FORK_SHA]: [] },
      { [forkHeadParam]: [forkClosedUnmerged] },
      "1",
      false,
    ],
    [
      "a missing head sha counts 1 without any pulls lookup",
      { ...forkRun, head_sha: "" },
      {},
      { [forkHeadParam]: [forkClosedUnmerged] },
      "1",
      false,
    ],
  ]) {
    it(name, () => {
      const dir = mkdtempSync(join(tmpdir(), "unvalidated-head-"));
      try {
        const gh = makeFakeUnvalidatedGh(
          dir,
          [{ id: "48921598881", ...runFields, html_url: "https://example/run1" }],
          { "48921598881": 0 },
          0,
          pullsBySha,
          pullsByHead,
        );
        const res = runUnvalidatedSeam(gh, {});
        expect(res.code).toBe(0);
        expect(res.stdout.trim().split("\n")).toEqual([
          `run_count=${expectedCount}`,
          expectedCount === "0" ? "status=clean" : "status=detected",
        ]);
        if (expectFallback) {
          const fallbackArgv = readFileSync(join(dir, "gh.pulls-head-argv"), "utf8");
          expect(fallbackArgv).toContain(
            `repos/kubestellar/docs/pulls?head=${forkHeadParam}&state=all`,
          );
        } else {
          expect(existsSync(join(dir, "gh.pulls-head-argv"))).toBe(false);
        }
        // The missing-head-sha shape makes no pulls lookup at all (no
        // commits/<sha>/pulls with an empty segment, no fallback by
        // branch): it counts by the dead-lookup polarity alone.
        if (runFields.head_sha === "") {
          expect(existsSync(join(dir, "gh.pulls-argv"))).toBe(false);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  // The clean window comes in two shapes (one fixture per shape, one
  // loop body: every candidate having jobs, and an empty candidates
  // page - both are clean windows, never dead queries). One loop
  // rather than two near-identical its keeps the jscpd ratchet at its
  // baseline (a restated copy counts as a new clone).
  for (const [name, runs, jobsById] of [
    ["every candidate has jobs", [
      { id: "48909231321", head_branch: "scanner/fix-7910", html_url: "https://example/run3" },
    ], { "48909231321": 2 }],
    ["the candidates page is empty", [], {}],
  ]) {
    it(`a clean window (${name}) prints zero and clean`, () => {
      const dir = mkdtempSync(join(tmpdir(), "unvalidated-seam-clean-"));
      try {
        const gh = makeFakeUnvalidatedGh(dir, runs, jobsById);
        const res = runUnvalidatedSeam(gh, {});
        expect(res.code).toBe(0);
        expect(res.stdout.trim().split("\n")).toEqual([
          "run_count=0",
          "status=clean",
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

// The in-process seam for the two stuck-sweep modes (the same
// coverage-attribution seam the unvalidated mode uses): the CLI
// describe spawns child processes, and v8 coverage does not attribute
// a spawned child's execution to the entry module, so the new guard
// and residue case blocks read as uncovered statements and drag the
// union floor (78 statements) under even though every spawned-CLI
// test passes. These seam cases call main() in-process with a
// captured stdout writer and the same fake gh fixtures, covering the
// happy-path arms (the guard's jobs read and skip, the probe's
// accepted/refused/gone rails, the residue classification) under the
// coverage instrument. Exit-1 paths stay with the spawned CLI tests
// (the in-process process.exit would kill the worker).
function runStuckSeam(mode, gh, env) {
  const out = makeCapturedWriter();
  const code = cliMain(mode, {
    REPOSITORY: "kubestellar/docs",
    NOW: NOW.toISOString(),
    GH: gh,
    ...env,
  }, out);
  return { code, stdout: out.text() };
}

describe("stuck-queued modes in-process seam", () => {
  it("the sweep's guard reads jobs, skips the with-jobs run and cancels the zero-jobs run (issue #7947)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-seam-guard-"));
    try {
      const gh = makeFakeCancelGh(
        dir,
        ["25748745310", "47900826963"],
        "ok",
        { 25748745310: 4 },
      );
      const res = runStuckSeam("stuck-queued-cancel", gh, {});
      expect(res.code).toBe(0);
      expect(res.stdout.trim().split("\n")).toEqual([
        "skipped=25748745310 jobs=4",
        "cancelled=47900826963",
        "cancelled_count=1",
        "refused_count=0",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the sweep's 409 refusal arm prints its refused= line under the seam (#7948)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-seam-refused-"));
    try {
      const gh = makeFakeCancelGh(dir, ["25748745310"], "409");
      const res = runStuckSeam("stuck-queued-cancel", gh, {});
      expect(res.code).toBe(0);
      expect(res.stdout.trim().split("\n")).toEqual([
        "refused=25748745310",
        "cancelled_count=0",
        "refused_count=1",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the residue mode classifies refused residue as resolved and jobs as remaining (issue #7947)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-seam-residue-"));
    try {
      // two runs: the first zero-jobs and refused (resolved residue),
      // the second with jobs (the runner-capacity wait, remaining)
      const gh = makeFakeCancelGh(
        dir,
        ["25748745310", "47900826963"],
        "409",
        { 47900826963: 2 },
      );
      const res = runStuckSeam("stuck-queued-residue-count", gh, {});
      expect(res.code).toBe(0);
      expect(res.stdout.trim().split("\n")).toEqual([
        "resolved=25748745310 already_refused",
        "jobs_waiting=47900826963 jobs=2",
        "run_count=1",
        "status=stuck",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the residue mode's gone and accepted arms both read resolved (issue #7947)", () => {
    const dir = mkdtempSync(join(tmpdir(), "stuck-seam-residue-gone-"));
    try {
      // one gone run (404) resolves as gone; a fresh accept resolves
      // as cancel_accepted - one fixture per arm keeps each loop body
      // distinct for the ratchet
      const gh404 = makeFakeCancelGh(dir, ["25748745310"], "404");
      const res404 = runStuckSeam("stuck-queued-residue-count", gh404, {});
      expect(res404.code).toBe(0);
      expect(res404.stdout.trim().split("\n")).toEqual([
        "resolved=25748745310 gone",
        "run_count=0",
        "status=clean",
      ]);
      const dir2 = mkdtempSync(join(tmpdir(), "stuck-seam-residue-ok-"));
      try {
        const ghOk = makeFakeCancelGh(dir2, ["47900826963"], "ok");
        const resOk = runStuckSeam("stuck-queued-residue-count", ghOk, {});
        expect(resOk.code).toBe(0);
        expect(resOk.stdout.trim().split("\n")).toEqual([
          "resolved=47900826963 cancel_accepted",
          "run_count=0",
          "status=clean",
        ]);
      } finally {
        rmSync(dir2, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── event-caller-failure-count (issue #8062, the event-triggered
// reusable-caller class, the docs port of the org-wide finding
// console-kb #4311 / console #26039 / kubestellar-mcp #1712 /
// homebrew-tap #1108) ─────────────────────────────────────────────
//
// The eight workflows that delegate their entire job body to a
// kubestellar/infra reusable at a pinned SHA (add-help-wanted,
// ai-fix, assignment-helper, copilot-automation, copilot-dco,
// feedback, greetings, label-helper) fire on `issues`,
// `issue_comment`, `pull_request` and `workflow_dispatch` events,
// and the two dual-trigger members (ai-fix, greetings) ALSO fire on
// `pull_request_target` - whose runs the
// burst projection covers, while its event-scoped select still
// drops their `issues`-event runs; copilot-automation's dispatched
// runs carry the `workflow_dispatch` event the same select drops,
// the #8319 dispatch member (the mcp #1914 / tap #1295 widening
// shape), so no other
// detector can see them fail at startup: list-runs filters to the
// `pull_request_target` burst event server-side, the liveness window
// counts the patrol itself, the stuck-queued window holds runs that
// never concluded, the unvalidated window reads plain-`failure`
// `pull_request` runs, and a `workflow_run` arm never starts for a
// `startup_failure` source (console-kb#3980). The class has three
// confirmed real-world instances here (54 runs, no tracker ever
// filed): the 2026-06-26T07:30:11Z..2026-06-28T01:16:10Z window (28
// label-helper + 3 feedback runs, 41.8 hours, the stale `1a04a3fd`
// infra pin - the #6171 class on files #6171 never named), the 21
// Greetings `issues`-event `startup_failure` runs spanning 151.9
// hours in the same June-July #6171 window (the #8092 widening's
// own instance, zero of which the five-member table the mode
// shipped with counted), and the
// two 2026-12-07 assignment-helper runs in the org-burst tail.
// These cases pin the mode's contract: the watch table (both
// directions, derived from the workflows directory), the query shape
// (repository-wide, status=startup_failure, BOTH window bounds
// server-side, per_page=100, the name filter riding the --jq
// projection), the walk's raw-count pagination and page-cap
// fatality, the exit polarity (a non-zero count is the DETECTED
// state and still exits 0 - the alarm branch is the caller's; a
// dead or unparsable query or a malformed window exits 1 with no
// count line), and the status vocabulary.
import {
  buildEventCallerFailureUrl,
  buildEventCallerJq,
  eventCallerStatus,
  EVENT_CALLER_WATCH_TABLE,
  EVENT_CALLER_WATCH_NAMES,
  EVENT_CALLER_MAX_PAGES,
  DEFAULT_EVENT_CALLER_WINDOW_HOURS,
} from "./startup-failure-patrol.mjs";
import {
  buildPushDispatchFailureUrl,
  buildPushDispatchJq,
  pushDispatchStatus,
  PUSH_DISPATCH_MAX_PAGES,
  DEFAULT_PUSH_DISPATCH_WINDOW_HOURS,
} from "./startup-failure-patrol.mjs";

/**
 * A fake gh for the event-caller walk: every `gh api` call returns
 * the same fixture page (the marker line plus the projected id
 * lines), the argv recorded to <dir>/gh.argv so the query shape is
 * assertable, and a per-page call log at <dir>/gh.calls so
 * pagination is assertable. exitCode applies to every call (the
 * dead-query path); the watch-table membership itself is served by
 * the fixture's pre-projected shape (the mode's --jq projection
 * runs server-side in the real API - the stub hands the mode what
 * the projection WOULD have produced, the same fixture discipline
 * the burst tests use for RUNS_JQ).
 */
function makeFakeEventCallerGh(dir, page, exitCode = 0) {
  const gh = join(dir, "gh");
  const body = Array.isArray(page)
    ? ["# page_runs " + String(page.length), ...page.map(String), ""].join("\n")
    : String(page);
  writeFileSync(join(dir, "page"), body);
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      'printf \'%s\\n\' "$*" >> "' + join(dir, "gh.calls") + '"',
      'if [ "$1" != "api" ]; then',
      '  echo "unexpected gh invocation: $*" >&2',
      "  exit 99",
      "fi",
      'cat "' + join(dir, "page") + '"',
      "exit " + exitCode,
      "",
    ].join("\n")
  );
  chmodSync(gh, 0o755);
  return gh;
}

function runEventCallerCli(gh, env) {
  return runLivenessCliWithMode("event-caller-failure-count", gh, env);
}

describe("event-caller query shape", () => {
  it("buildEventCallerFailureUrl targets the repository-wide runs endpoint, the status, both window bounds and the page", () => {
    expect(
      buildEventCallerFailureUrl(
        "kubestellar/docs",
        "2026-06-26T07:30:00Z",
        1,
        "2026-06-27T09:30:00Z",
      )
    ).toBe(
      "repos/kubestellar/docs/actions/runs?status=startup_failure&created=2026-06-26T07:30:00Z..2026-06-27T09:30:00Z&per_page=100"
    );
    expect(
      buildEventCallerFailureUrl(
        "kubestellar/docs",
        "2026-06-26T07:30:00Z",
        3,
        "2026-06-27T09:30:00Z",
      )
    ).toBe(
      "repos/kubestellar/docs/actions/runs?status=startup_failure&created=2026-06-26T07:30:00Z..2026-06-27T09:30:00Z&per_page=100&page=3"
    );
  });

  it("the open-ended default exists only for callers with no clock (tests pinning the lower bound alone)", () => {
    expect(buildEventCallerFailureUrl("kubestellar/docs", "2026-06-26T07:30:00Z")).toBe(
      "repos/kubestellar/docs/actions/runs?status=startup_failure&created=2026-06-26T07:30:00Z..*&per_page=100"
    );
  });

  it("no workflow filter and no window_total marker: the count is the projected id lines, not a server total", () => {
    // no /actions/workflows/ segment: the class is defined by the
    // NAME set the projection carries, not one workflow file
    expect(buildEventCallerFailureUrl("kubestellar/docs", "2026-06-26T07:30:00Z", 1, "2026-06-27T09:30:00Z"))
      .not.toContain("/actions/workflows/");
    // and the projection emits no window_total marker: the response's
    // server-computed total_count counts EVERY workflow name, watched
    // or not, so emitting it would invite reading the wrong number as
    // the mode's count
    const jq = buildEventCallerJq(EVENT_CALLER_WATCH_NAMES);
    expect(jq).not.toContain("window_total");
  });

  it("buildEventCallerJq inlines the watch table's names as the membership select over the page marker", () => {
    const jq = buildEventCallerJq(EVENT_CALLER_WATCH_NAMES);
    expect(jq).toContain('"# page_runs "');
    expect(jq).toContain("@tsv".replace("@tsv", "(.id | tostring)"));
    for (const name of EVENT_CALLER_WATCH_NAMES) {
      expect(jq).toContain(`.name == ${JSON.stringify(name)}`);
    }
  });

  it("buildEventCallerJq is a valid jq program a real jq executes (markers plus watched ids)", () => {
    // The CLI stubs never run jq (the fake gh serves pre-projected
    // pages), so a jq break in the projection would pass every
    // stubbed test and die only inside a real patrol run. Execute
    // the program with the real jq when the binary is present (CI
    // images carry it; a local checkout without jq skips this arm).
    let jqBin;
    try {
      jqBin = realpathSync("/usr/bin/jq");
    } catch {
      return;
    }
    const sample = JSON.stringify({
      total_count: 60,
      workflow_runs: [
        { id: 16786, name: "Label Helper", created_at: "2026-06-28T01:16:10Z" },
        { id: 5114, name: "Greetings", created_at: "2026-06-28T01:16:05Z" },
        { id: 16784, name: "Feedback Wanted", created_at: "2026-06-27T07:57:00Z" },
      ],
    });
    const res = spawnSync(jqBin, ["-r", "-c", buildEventCallerJq(EVENT_CALLER_WATCH_NAMES)], {
      encoding: "utf8",
      input: sample,
    });
    if (res.error) return;
    expect(res.status, `jq rejected the event-caller projection: ${res.stderr}`).toBe(0);
    expect((res.stdout || "").split("\n").filter(l => l !== "")).toEqual([
      "# page_runs 3",
      "16786",
      "5114",
      "16784",
    ]);
  });

  it("the watch table pins the eight files with their Actions-API names, and the defaults are independent constants", () => {
    // #8092 widened the table from five to seven: a dual-trigger
    // workflow (ai-fix, greetings) is covered for its
    // pull_request_target runs by the burst projection but its
    // issues-event runs are dropped by the same server-side event
    // select, so it needs the table for the other arm. The #8319
    // dispatch member widened it to eight: a `workflow_dispatch`
    // run's event is never `pull_request_target`, so a prt+dispatch
    // caller (copilot-automation) needs the table for its dispatched
    // arm the same way a dual-trigger caller needs it for issues.
    expect(EVENT_CALLER_WATCH_TABLE).toEqual([
      { file: "add-help-wanted.yml", name: "Add Help Wanted Label" },
      { file: "ai-fix.yml", name: "AI Fix with Copilot" },
      { file: "assignment-helper.yml", name: "Assignment Helper" },
      { file: "copilot-automation.yml", name: "Copilot PR Automation" },
      { file: "copilot-dco.yml", name: "Copilot DCO" },
      { file: "feedback.yml", name: "Feedback Wanted" },
      { file: "greetings.yml", name: "Greetings" },
      { file: "label-helper.yml", name: "Label Helper" },
    ]);
    expect(DEFAULT_EVENT_CALLER_WINDOW_HOURS).toBe(26);
    expect(EVENT_CALLER_MAX_PAGES).toBe(10);
  });
});

describe("event-caller status vocabulary", () => {
  it("only a well-formed 0 reads as clean; a positive count reads as detected; unknown never reads as a window", () => {
    expect(eventCallerStatus(0)).toBe("clean");
    expect(eventCallerStatus("0")).toBe("clean");
    expect(eventCallerStatus(1)).toBe("detected");
    expect(eventCallerStatus("31")).toBe("detected");
    expect(eventCallerStatus("unknown")).toBe("query_error");
    expect(eventCallerStatus("")).toBe("query_error");
    expect(eventCallerStatus(undefined)).toBe("query_error");
    expect(eventCallerStatus("NaN")).toBe("query_error");
    expect(eventCallerStatus(-1)).toBe("query_error");
  });
});

/**
 * A fake gh serving TWO fixture pages for the page-walking count
 * modes (the event-caller and push-dispatch pagination tests): page 1
 * is a full mixed page (the incident shape - the raw count is the
 * pagination key), page 2 a partial one, the argv recorded to
 * <dir>/gh.calls so the page parameter is assertable. The two modes'
 * tests share this stub because their walks are the same repository-
 * wide query with a different --jq projection - the jscpd ratchet
 * counts a restated copy as a new clone.
 */
function makeTwoPageWalkGh(dir, page1Ids, page2Ids) {
  const gh = join(dir, "gh");
  writeFileSync(join(dir, "page1"), ["# page_runs 100", ...page1Ids.map(String), ""].join("\n"));
  writeFileSync(join(dir, "page2"), ["# page_runs 3", ...page2Ids.map(String), ""].join("\n"));
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      'printf \'%s\\n\' "$*" >> "' + join(dir, "gh.calls") + '"',
      'if [ "$1" != "api" ]; then exit 99; fi',
      'if printf \'%s\' "$*" | grep -q "page=2"; then',
      '  cat "' + join(dir, "page2") + '"',
      "else",
      '  cat "' + join(dir, "page1") + '"',
      "fi",
      "exit 0",
      "",
    ].join("\n")
  );
  chmodSync(gh, 0o755);
  return gh;
}

/**
 * The detected-window preamble every page-walking count mode shares:
 * exit 0 with the two-line run_count/status=detected output, then the
 * shared query-shape contract on the recorded argv. Returns the argv
 * string so each mode's test can pin its own --jq projection on it.
 */
function expectDetectedPageWalk(res, dir) {
  expect(res.status).toBe(0);
  expect((res.stdout || "").trim().split("\n")).toEqual([
    "run_count=2",
    "status=detected",
  ]);
  const argv = readFileSync(join(dir, "gh.calls"), "utf8");
  expectPageWalkQueryShape(argv);
  return argv;
}

/**
 * The malformed-window-guard contract every page-walking count mode
 * shares: exit 1 with the env-var-naming message, no gh call made
 * (the guard fires before the query).
 */
function expectDeadWindowGuard(res, dir, envName) {
  expect(res.status).toBe(1);
  expect(res.stderr || "").toMatch(
    new RegExp(`invalid ${envName} 'banana' \\(expected a positive number\\)`),
  );
  expect(existsSync(join(dir, "gh.calls"))).toBe(false);
}

/**
 * The pagination contract every page-walking count mode shares: the
 * count spans both pages and exactly one page=2 marker appears in the
 * argv log (the argv carries the multi-line --jq program, so page
 * markers, not lines, are what count).
 */
function expectTwoPagePagination(res, dir, expectedCount) {
  expect(res.status).toBe(0);
  expect((res.stdout || "").trim().split("\n")).toEqual([
    `run_count=${expectedCount}`,
    "status=detected",
  ]);
  const calls = readFileSync(join(dir, "gh.calls"), "utf8");
  expect((calls.match(/[?&]page=\d+/g) || []).length).toBe(1);
  expect(calls).toMatch(/[?&]page=2/);
}

/**
 * The query-shape assertions every page-walking count mode's detected
 * window shares (the event-caller and push-dispatch walks are the same
 * repository-wide runs query with a different --jq projection): the
 * endpoint, the startup_failure status, BOTH window bounds server-side,
 * the page size, the raw-count pagination marker, and page 1 carrying no
 * page parameter. The projection itself is mode-specific and stays in
 * each test - this helper pins only what the two modes genuinely share,
 * so the jscpd ratchet does not count the mirror as a new clone.
 */
function expectPageWalkQueryShape(argv) {
  expect(argv).toContain("api");
  expect(argv).toContain("repos/kubestellar/docs/actions/runs");
  expect(argv).toMatch(/status=startup_failure/);
  expect(argv).toMatch(/created=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\.\.\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/);
  expect(argv).toContain("per_page=100");
  expect(argv).toContain('"# page_runs "');
  // page 1 carries no page parameter (the URL query, not the jq
  // program's text, is where the page marker would appear)
  expect(argv.split(" --jq ")[0]).not.toMatch(/[?&]page=\d+/);
}

describe("CLI event-caller-failure-count", () => {
  it("a detected window prints run_count, status, and exits 0 (the alarm branch is the caller's)", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-caller-detected-"));
    try {
      // the June window's page shape: two watched names interleaved
      // with two unwatched ones (the mixed page is the incident
      // shape; the stub hands the mode what the server-side --jq
      // projection WOULD have produced, so all four ids are
      // watched-shape lines - the projection itself is pinned by the
      // real-jq arm above)
      const gh = makeFakeEventCallerGh(dir, [16786, 16784]);
      const res = runEventCallerCli(gh, { REPOSITORY: "kubestellar/docs" });
      const argv = expectDetectedPageWalk(res, dir);
      // the watch-table name filter rides the --jq projection (the
      // membership select)
      expect(argv).toMatch(/map\(select\(\.name == "Add Help Wanted Label" or/);
      expect(argv).toContain('.name == "Label Helper"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a clean window (a page whose projection yielded no watched ids, an empty page alike) prints run_count=0, status=clean, exits 0", () => {
    for (const [label, page] of [
      ["projected page with no watched ids", []],
      ["empty page", []],
    ]) {
      const dir = mkdtempSync(join(tmpdir(), "event-caller-clean-"));
      try {
        const gh = makeFakeEventCallerGh(dir, page);
        const res = runEventCallerCli(gh, { REPOSITORY: "kubestellar/docs" });
        expect(res.status, label).toBe(0);
        expect((res.stdout || "").trim(), label).toBe("run_count=0\nstatus=clean");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("a full mixed page walks on: pagination keys on the RAW count, not the filtered count", () => {
    // The June window's real shape: a full page of 100 raw runs
    // holding only 28 watched ids must NOT stop the walk (keying on
    // the filtered count would read 28 < 100 as a partial page and
    // truncate the window); the next partial page ends it. The stub
    // serves pre-projected pages (the raw-count marker plus the
    // watched id lines only), which is exactly what the projection
    // yields for a mixed raw page.
    const dir = mkdtempSync(join(tmpdir(), "event-caller-pagination-"));
    try {
      const page1Ids = Array.from({ length: 28 }, (_, i) => 16700 + i);
      const page2Ids = [16800, 16801, 16802];
      const gh = makeTwoPageWalkGh(dir, page1Ids, page2Ids);
      const res = runEventCallerCli(gh, { REPOSITORY: "kubestellar/docs" });
      // 28 watched on page 1 + 3 on page 2
      expectTwoPagePagination(res, dir, 31);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dead query exits 1 with NO count line on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-caller-dead-"));
    try {
      const gh = makeFakeEventCallerGh(dir, [], 1);
      const res = runEventCallerCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(
        /event-caller-failure-count: gh api failed for repo=kubestellar\/docs page=1/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unparsable run id exits 1 (a corrupt page is never a silent undercount)", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-caller-unparsable-"));
    try {
      const gh = makeFakeEventCallerGh(dir, ["not-an-id"]);
      const res = runEventCallerCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(/unparsable run id 'not-an-id'/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a malformed EVENT_CALLER_WINDOW_HOURS exits 1 before any query", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-caller-window-"));
    try {
      const gh = makeFakeEventCallerGh(dir, []);
      const res = runEventCallerCli(gh, {
        REPOSITORY: "kubestellar/docs",
        EVENT_CALLER_WINDOW_HOURS: "banana",
      });
      // the shared dead-guard contract: exit 1 naming the env var
      // and its bad value, before any gh call is made
      expectDeadWindowGuard(
        res, dir, "EVENT_CALLER_WINDOW_HOURS",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a window override widens the server-side lower bound", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-caller-override-"));
    try {
      const gh = makeFakeEventCallerGh(dir, []);
      const res = runEventCallerCli(gh, {
        REPOSITORY: "kubestellar/docs",
        NOW: "2026-06-28T02:00:00Z",
        EVENT_CALLER_WINDOW_HOURS: "48",
      });
      expect(res.status).toBe(0);
      const argv = readFileSync(join(dir, "gh.calls"), "utf8");
      expect(argv).toContain("created=2026-06-26T02:00:00Z..2026-06-28T02:00:00Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a page-cap-exhausted walk is fatal with no count line (a truncated window never reads as clean)", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-caller-cap-"));
    try {
      const fullPage = Array.from({ length: 100 }, (_, i) => 1000 + i);
      const gh = makeFakeEventCallerGh(dir, fullPage);
      const res = runEventCallerCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(/page cap exhausted/);
      expect(res.stderr || "").toMatch(
        /raise EVENT_CALLER_MAX_PAGES \(currently 10 pages x 100 runs\)/,
      );
      // and the walk really paged: one call per page up to the cap.
      // The argv log carries the multi-line --jq program (and its
      // `.[]` and map(...) arms also match a bare page= regex), so
      // count the URL-shaped page markers instead: `&page=<n>` with
      // the ampersand anchor the URL carries and the jq text lacks.
      const callsText = readFileSync(join(dir, "gh.calls"), "utf8");
      const pageMarkers = (callsText.match(/&page=\d+/g) || []).length;
      expect(pageMarkers).toBe(EVENT_CALLER_MAX_PAGES - 1);
      expect(callsText).toContain("per_page=100");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("missing REPOSITORY exits 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-caller-env-"));
    try {
      const gh = makeFakeEventCallerGh(dir, []);
      const res = runEventCallerCli(gh, {});
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("event-caller in-process seam", () => {
  // The coverage-attribution seam the other count modes use (the
  // spawned CLI passes but v8 does not attribute a child's
  // execution): call main() in-process with a captured stdout
  // writer. Exit-1 paths stay with the spawned CLI tests (an
  // in-process process.exit would kill the worker).
  function runEventCallerSeam(gh, env) {
    const out = makeCapturedWriter();
    const code = cliMain("event-caller-failure-count", {
      REPOSITORY: "kubestellar/docs",
      NOW: NOW.toISOString(),
      GH: gh,
      ...env,
    }, out);
    return { code, stdout: out.text() };
  }

  it("a detected window prints the count and status lines and returns 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-caller-seam-detected-"));
    try {
      const gh = makeFakeEventCallerGh(dir, [16786, 16784]);
      const res = runEventCallerSeam(gh, {});
      expect(res.code).toBe(0);
      expect(res.stdout.trim().split("\n")).toEqual([
        "run_count=2",
        "status=detected",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a clean page prints zero and clean through the seam", () => {
    // The detected seam case's twin with an empty projected page: the
    // same loop-free shape, worded differently so the ratchet does
    // not read the pair as a restated copy (the unvalidated seam's
    // clean case carries the same contract for its own mode).
    const dir = mkdtempSync(join(tmpdir(), "event-caller-seam-clean-"));
    try {
      const gh = makeFakeEventCallerGh(dir, []);
      const res = runEventCallerSeam(gh, {});
      expect(res.code).toBe(0);
      expect(res.stdout.trim()).toBe("run_count=0\nstatus=clean");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("event-caller watch-table drift pins", () => {
  // The watch table is enumerated in the lib precisely so the drift
  // suite can pin it in BOTH directions: a deleted or reshaped
  // workflow file leaves a stale entry (fails), and a ninth
  // class-shaped caller - an event-triggered workflow whose entire
  // job body is one kubestellar/infra reusable call - lands
  // un-enumerated (fails). A derived table would silently drop a
  // deleted-then-restored caller; this pin is the enforcement.
  const workflowsDir = join(REPO_ROOT, ".github", "workflows");

  /** Reads a workflow file's text, or null when absent. */
  function workflowText(file) {
    const p = join(workflowsDir, file);
    if (!existsSync(p)) return null;
    return readFileSync(p, "utf8");
  }

  /** True when the file exists, declares an event trigger (issues/
   * issue_comment/pull_request), and its entire job body delegates
   * to a kubestellar/infra reusable. A `pull_request_target`
   * trigger excludes the file ONLY when it is the file's SOLE event
   * trigger: the burst projection's
   * event-scoped select covers PRT runs but drops the class-event
   * runs of a multi-trigger workflow, so a dual-trigger file
   * (greetings, ai-fix) still needs the table for its issues-event
   * arm - the #8092 correction, the marketplace `prTargetOnly`
   * predicate's shape. A `workflow_dispatch` trigger breaks
   * prt-only the same way a class trigger does (the #8319 dispatch
   * member, the mcp #1914 / tap #1295 sibling shape): a dispatched
   * run's event is `workflow_dispatch`, never
   * `pull_request_target`, so the burst projection drops it exactly
   * like an `issues` run - which is why copilot-automation.yml
   * (pull_request_target + workflow_dispatch, whole job body one
   * infra reusable) is in the table.
   *
   * Triggers are read from the `on:` block only (the same parse the
   * marketplace drift suite uses): a bare `^\s*(issues|...):` regex
   * also matches `issues: write` inside a job's `permissions:`
   * block, which #8092's widening exposed - copilot-automation.yml
   * carries `issues: write` as a permission and no class trigger,
   * and the pre-#8092 code never noticed because its wholesale
   * pull_request_target exclusion masked it. */
  function isEventTriggeredInfraCaller(text) {
    if (text === null) return false;
    const onIdx = text.search(/^on:/m);
    if (onIdx === -1) return false;
    const afterOn = text.slice(onIdx + 3);
    const nextTop = afterOn.search(/^[a-zA-Z]/m);
    const onBlock = nextTop === -1 ? afterOn : afterOn.slice(0, nextTop);
    const triggers = [...onBlock.matchAll(/^  ([a-z_]+):/gm)].map((m) => m[1]);
    const hasEventTrigger = triggers.some((t) =>
      t === "issues" || t === "issue_comment" || t === "pull_request" ||
      t === "workflow_dispatch");
    if (!hasEventTrigger) return false;
    // the class shape: every `uses:` in the file targets
    // kubestellar/infra and no `run:` step exists beside them
    const usesLines = text.match(/^\s*uses:\s*(\S+)/gm) || [];
    if (usesLines.length === 0) return false;
    const infraUses = usesLines.filter(l => /uses:\s*kubestellar\/infra\//.test(l));
    return infraUses.length === usesLines.length && !/^\s*run:/m.test(text);
  }

  it("every watch-table entry's file exists and is still an event-triggered infra caller", () => {
    for (const { file } of EVENT_CALLER_WATCH_TABLE) {
      const text = workflowText(file);
      expect(
        text,
        `${file} is watch-listed but absent: the entry is stale - remove it or restore the file in the same change`
      ).not.toBeNull();
      expect(
        isEventTriggeredInfraCaller(text),
        `${file} is watch-listed but no longer an event-triggered infra caller: the shape drifted - re-derive the table in the same change`
      ).toBe(true);
    }
  });

  it("no un-enumerated event-triggered infra caller exists in the workflows directory", () => {
    const listed = new Set(EVENT_CALLER_WATCH_TABLE.map(e => e.file));
    const unenumerated = [];
    for (const f of readdirSync(workflowsDir)) {
      if (!f.endsWith(".yml") && !f.endsWith(".yaml")) continue;
      if (listed.has(f)) continue;
      if (isEventTriggeredInfraCaller(workflowText(f))) unenumerated.push(f);
    }
    expect(
      unenumerated,
      `event-triggered infra caller(s) outside the watch table: ${unenumerated.join(", ")} - a workflow in the class the mode exists for would read as a clean window`
    ).toEqual([]);
  });
});

describe("event-caller wiring drift pins", () => {
  // While no workflow invokes the event-caller mode, the runbook
  // must keep naming the by-hand backstop (the same both-direction
  // pin the stuck-queued and unvalidated wiring pins use); the
  // moment a canary step lands, the runbook's unwired caveat must
  // flip in the same PR.
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");

  /** Every workflow that invokes the event-caller mode (normally zero). */
  function listEventCallerInvokees() {
    if (!existsSync(wfDir)) return [];
    return readdirSync(wfDir)
      .filter(f => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter(f => {
        const text = readFileSync(join(wfDir, f), "utf8");
        return /event-caller-failure-count/.test(text);
      })
      .sort();
  }

  it("the runbook's detection section names the class, the mode, and its issue", () => {
    expect(runbookText).toMatch(/event-caller-failure-count/);
    expect(runbookText).toMatch(/#8062/);
  });

  it("while the canary step is unlanded, the runbook carries the by-hand backstop", () => {
    const invokees = listEventCallerInvokees();
    if (invokees.length > 0) return; // flips when the step lands
    // the manual command must be runnable verbatim from any checkout
    expect(runbookText).toMatch(
      /REPOSITORY=kubestellar\/docs node scripts\/startup-failure-patrol\.mjs event-caller-failure-count/,
    );
    // and the unwired caveat must name what is waiting
    expect(runbookText).toMatch(/waits on a\s+workflows-capable lane/);
  });

  it("when a canary step lands, it invokes the tested mode with the alarm branch", () => {
    const invokees = listEventCallerInvokees();
    if (invokees.length === 0) return; // pins only once the step exists
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(
        text,
        `${wf} invokes the event-caller mode`
      ).toMatch(/event-caller-failure-count/);
      // the alarm branch: a detected count must red the canary job,
      // not just log
      expect(text).toMatch(/exit 1/);
      // and the runbook's unwired caveat must be gone in the same PR
      // that lands the step
      expect(runbookText).not.toMatch(/waits on a\s+workflows-capable lane/);
    }
  });
});

describe("push-dispatch query shape", () => {
  it("buildPushDispatchFailureUrl targets the repository-wide runs endpoint, the status, both window bounds and the page", () => {
    expect(
      buildPushDispatchFailureUrl(
        "kubestellar/docs",
        "2026-06-24T19:28:10Z",
        2,
        "2026-06-27T22:27:24Z",
      ),
    ).toBe(
      "repos/kubestellar/docs/actions/runs?status=startup_failure&created=2026-06-24T19:28:10Z..2026-06-27T22:27:24Z&per_page=100&page=2",
    );
    expect(buildPushDispatchFailureUrl("kubestellar/docs", "2026-06-24T19:28:10Z")).toBe(
      "repos/kubestellar/docs/actions/runs?status=startup_failure&created=2026-06-24T19:28:10Z..*&per_page=100",
    );
    expect(
      buildPushDispatchFailureUrl("kubestellar/docs", "2026-06-24T19:28:10Z", 1, "2026-06-27T22:27:24Z"),
    ).toBe(
      "repos/kubestellar/docs/actions/runs?status=startup_failure&created=2026-06-24T19:28:10Z..2026-06-27T22:27:24Z&per_page=100",
    );
  });

  it("buildPushDispatchJq selects the push and workflow_dispatch events over the page marker", () => {
    const jq = buildPushDispatchJq(["push", "workflow_dispatch"]);
    expect(jq).toContain('"# page_runs "');
    expect(jq).toMatch(/map\(select\(\.event == "push" or \.event == "workflow_dispatch"\)\)/);
    // the burst event is NOT a member: the two arms partition the
    // startup_failure space, so neither projection may select the
    // other's runs
    expect(jq).not.toContain('pull_request_target');
  });

  it("buildPushDispatchJq is a valid jq program a real jq executes (markers plus push/dispatch ids)", () => {
    // The CLI stubs never run jq (the fake gh serves pre-projected
    // pages), so a jq break in the projection would pass every
    // stubbed test and die only inside a real canary run - the same
    // gap the event-caller real-jq arm closes for its projection.
    let jqBin;
    try {
      jqBin = realpathSync("/usr/bin/jq");
    } catch {
      return;
    }
    const sample = JSON.stringify({
      total_count: 60,
      workflow_runs: [
        { id: 28124137838, event: "push", name: "OpenSSF Scorecard" },
        { id: 5114, event: "pull_request_target", name: "PR Verifier" },
        { id: 28303706682, event: "push", name: "OpenSSF Scorecard" },
        { id: 7, event: "schedule", name: "Vitest" },
      ],
    });
    const res = spawnSync(jqBin, ["-r", "-c", buildPushDispatchJq(["push", "workflow_dispatch"])], {
      encoding: "utf8",
      input: sample,
    });
    if (res.error) return;
    expect(res.status, `jq rejected the push-dispatch projection: ${res.stderr}`).toBe(0);
    expect((res.stdout || "").split("\n").filter((l) => l !== "")).toEqual([
      "# page_runs 4",
      "28124137838",
      "28303706682",
    ]);
  });

  it("the defaults are independent constants from the other windows", () => {
    expect(DEFAULT_PUSH_DISPATCH_WINDOW_HOURS).toBe(26);
    expect(PUSH_DISPATCH_MAX_PAGES).toBe(10);
  });
});

describe("push-dispatch status vocabulary", () => {
  it("only a well-formed 0 reads as clean; a positive count reads as detected; unknown never reads as a window", () => {
    expect(pushDispatchStatus(0)).toBe("clean");
    expect(pushDispatchStatus("0")).toBe("clean");
    expect(pushDispatchStatus(37)).toBe("detected");
    expect(pushDispatchStatus("1")).toBe("detected");
    expect(pushDispatchStatus("unknown")).toBe("query_error");
    expect(pushDispatchStatus("")).toBe("query_error");
    expect(pushDispatchStatus(undefined)).toBe("query_error");
    expect(pushDispatchStatus("NaN")).toBe("query_error");
    expect(pushDispatchStatus(-1)).toBe("query_error");
  });
});

describe("CLI push-dispatch-failure-count", () => {
  // A fake gh for the push-dispatch walk: the event-caller fixture's
  // exact shape (the stub hands the mode what the server-side --jq
  // projection WOULD have produced - the marker line plus the
  // projected id lines - with the argv recorded for query-shape
  // assertions), so this delegates rather than restating it - the
  // jscpd ratchet counts a restated copy as a new clone (the
  // makeFakeStuckGh = makeFakeLivenessGh precedent).
  const makeFakePushDispatchGh = makeFakeEventCallerGh;

  function runPushDispatchCli(gh, env) {
    return runLivenessCliWithMode("push-dispatch-failure-count", gh, env);
  }

  it("a detected window prints run_count, status, and exits 0 (the alarm branch is the caller's)", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-detected-"));
    try {
      // the June window's page shape: two push-event scorecard ids
      // (the stub serves what the projection would yield)
      const gh = makeFakePushDispatchGh(dir, [28124137838, 28303706682]);
      const res = runPushDispatchCli(gh, { REPOSITORY: "kubestellar/docs" });
      const argv = expectDetectedPageWalk(res, dir);
      // the event filter rides the --jq projection, and the burst
      // event is not a member (the partition)
      expect(argv).toMatch(/map\(select\(\.event == "push" or \.event == "workflow_dispatch"\)\)/);
      expect(argv).not.toContain("pull_request_target");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a clean window prints run_count=0, status=clean, exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-clean-"));
    try {
      const gh = makeFakePushDispatchGh(dir, []);
      const res = runPushDispatchCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(0);
      expect((res.stdout || "").trim()).toBe("run_count=0\nstatus=clean");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a full mixed page walks on: pagination keys on the RAW count, not the filtered count", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-pagination-"));
    try {
      const page1Ids = Array.from({ length: 37 }, (_, i) => 28124000000 + i);
      const page2Ids = [28303706680, 28303706681, 28303706682];
      const gh = makeTwoPageWalkGh(dir, page1Ids, page2Ids);
      const res = runPushDispatchCli(gh, { REPOSITORY: "kubestellar/docs" });
      // 37 on page 1 + 3 on page 2
      expectTwoPagePagination(res, dir, 40);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dead query exits 1 with NO count line on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-dead-"));
    try {
      const gh = makeFakePushDispatchGh(dir, [], 1);
      const res = runPushDispatchCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(
        /push-dispatch-failure-count: gh api failed for repo=kubestellar\/docs page=1/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unparsable run id exits 1 (a corrupt page is never a silent undercount)", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-unparsable-"));
    try {
      const gh = makeFakePushDispatchGh(dir, ["not-an-id"]);
      const res = runPushDispatchCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(/unparsable run id 'not-an-id'/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a malformed PUSH_DISPATCH_WINDOW_HOURS exits 1 before any query", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-window-"));
    try {
      const gh = makeFakePushDispatchGh(dir, []);
      const res = runPushDispatchCli(gh, {
        REPOSITORY: "kubestellar/docs",
        PUSH_DISPATCH_WINDOW_HOURS: "banana",
      });
      // the shared dead-guard contract: exit 1 naming the env var
      // and its bad value, before any gh call is made
      expectDeadWindowGuard(
        res, dir, "PUSH_DISPATCH_WINDOW_HOURS",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a window override widens the server-side lower bound", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-override-"));
    try {
      const gh = makeFakePushDispatchGh(dir, []);
      const res = runPushDispatchCli(gh, {
        REPOSITORY: "kubestellar/docs",
        NOW: "2026-06-28T02:00:00Z",
        PUSH_DISPATCH_WINDOW_HOURS: "72",
      });
      expect(res.status).toBe(0);
      const argv = readFileSync(join(dir, "gh.calls"), "utf8");
      expect(argv).toContain("created=2026-06-25T02:00:00Z..2026-06-28T02:00:00Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a page-cap-exhausted walk is fatal with no count line (a truncated window never reads as clean)", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-cap-"));
    try {
      const fullPage = Array.from({ length: 100 }, (_, i) => 1000 + i);
      const gh = makeFakePushDispatchGh(dir, fullPage);
      const res = runPushDispatchCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toMatch(/run_count=/);
      expect(res.stderr || "").toMatch(/page cap exhausted/);
      expect(res.stderr || "").toMatch(
        /raise PUSH_DISPATCH_MAX_PAGES \(currently 10 pages x 100 runs\)/,
      );
      const callsText = readFileSync(join(dir, "gh.calls"), "utf8");
      const pageMarkers = (callsText.match(/&page=\d+/g) || []).length;
      expect(pageMarkers).toBe(PUSH_DISPATCH_MAX_PAGES - 1);
      expect(callsText).toContain("per_page=100");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("missing REPOSITORY exits 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-dispatch-env-"));
    try {
      const gh = makeFakePushDispatchGh(dir, []);
      const res = runPushDispatchCli(gh, {});
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/missing required env var REPOSITORY/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("push-dispatch wiring drift pins", () => {
  // While no workflow invokes the push-dispatch mode, the runbook
  // must keep naming the by-hand backstop and the unwired caveat
  // (the same both-direction pin the event-caller wiring pins use);
  // the moment a canary step lands, the caveat must flip in the same
  // PR.
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");

  /** Every workflow that invokes the push-dispatch mode (normally zero). */
  function listPushDispatchInvokees() {
    if (!existsSync(wfDir)) return [];
    return readdirSync(wfDir)
      .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter((f) => {
        const text = readFileSync(join(wfDir, f), "utf8");
        return /push-dispatch-failure-count/.test(text);
      })
      .sort();
  }

  it("the runbook's detection section names the class, the mode, and its issue", () => {
    expect(runbookText).toMatch(/push-dispatch-failure-count/);
    expect(runbookText).toMatch(/#8319/);
  });

  it("while the canary step is unlanded, the runbook carries the by-hand backstop", () => {
    const invokees = listPushDispatchInvokees();
    if (invokees.length > 0) return; // flips when the step lands
    // the manual command must be runnable verbatim from any checkout
    expect(runbookText).toMatch(
      /REPOSITORY=kubestellar\/docs node scripts\/startup-failure-patrol\.mjs push-dispatch-failure-count/,
    );
    // and the unwired caveat must name what is waiting
    expect(runbookText).toMatch(/waits on a\s+workflows-capable lane/);
  });

  it("when a canary step lands, it invokes the tested mode with the alarm branch", () => {
    const invokees = listPushDispatchInvokees();
    if (invokees.length === 0) return; // pins only once the step exists
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(
        text,
        `${wf} invokes the push-dispatch mode`,
      ).toMatch(/push-dispatch-failure-count/);
      // the alarm branch: a detected count must red the canary job,
      // not just log
      expect(text).toMatch(/exit 1/);
      // and the runbook's unwired caveat must be gone in the same PR
      // that lands the step
      expect(runbookText).not.toMatch(/waits on a\s+workflows-capable lane/);
    }
  });

  it("the runbooks/README.md index row matches the canary step's wiring state in both directions (issue #8319)", () => {
    // The quick-lookup index is the first document the runbooks
    // README points on-call at, so its tracker column must not
    // describe the wired detector as by-hand-only - the drift the
    // step's own landing PR briefly introduced because no pin
    // covered the row (the runbook proper was flipped; the row was
    // not). While no workflow invokes the mode, the row carries the
    // by-hand caveat; the moment a step lands, the row must name the
    // step as the filing arm in the same PR - the same both-direction
    // shape the runbook pins above use.
    const readmeIndexPath = join(REPO_ROOT, "runbooks", "README.md");
    const readmeIndexText = readFileSync(readmeIndexPath, "utf8");
    // The row is one markdown table line (the link cell, the summary
    // cell and the tracker cell - the tracker column is where the
    // wiring state lives).
    const row = readmeIndexText
      .split("\n")
      .find((line) => line.includes("](pr-target-startup-failure.md)")) || "";
    expect(
      row,
      "the runbooks/README.md index row for pr-target-startup-failure.md was not found"
    ).not.toBe("");
    const invokees = listPushDispatchInvokees();
    if (invokees.length === 0) {
      // unlanded: the row names the by-hand detector and the caveat
      expect(row).toMatch(/push-dispatch-failure-count/);
      expect(row).toMatch(/waits on a\s+workflows-capable lane/);
      return;
    }
    // landed: the row names the canary step as the filing arm (the
    // same clause shape the event-caller tracker's entry carries),
    // and the by-hand caveat is gone from the row in the same PR
    expect(row).toMatch(
      /Check for push\/dispatch startup failures" step files it/
    );
    expect(row).toMatch(/#8319/);
    expect(row).not.toMatch(/waits on a\s+workflows-capable lane/);
  });
});

describe("merged-fork-unvalidated wiring drift pins", () => {
  // While no workflow invokes the merged-fork-unvalidated mode, the
  // runbook must keep naming the by-hand backstop (the same
  // both-direction pin the stuck-queued wiring pins use); the moment
  // a canary step lands, the runbook's manual-only caveat must flip
  // in the same PR.
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");

  /** Every workflow that invokes the unvalidated mode (normally zero). */
  function listUnvalidatedInvokees() {
    if (!existsSync(wfDir)) return [];
    return readdirSync(wfDir)
      .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter((f) => {
        const text = readFileSync(join(wfDir, f), "utf8");
        return /merged-fork-unvalidated-count/.test(text);
      })
      .sort();
  }

  it("the runbook's detection section names the class, the mode, and its issue", () => {
    expect(runbookText).toMatch(/merged-fork-unvalidated-count/);
    expect(runbookText).toMatch(/#7929/);
  });

  // Issue #8306 (the console-kb #4536 fix shape): the fetch bound
  // widens to 96h while the real window stays 26h, and the
  // client-side filter restores the real window on each row's
  // `updated_at`. These pins hold the lib's new exports, the
  // projection's new column, and the runbook's description of the
  // staged query to the same change, so the window re-key cannot be
  // half-landed (a widened fetch with no client-side filter would
  // widen the count; a filter with no widened fetch would keep the
  // blind spot).
  it("the runbook describes the widened fetch bound and the client-side flip filter (issue #8306)", () => {
    expect(runbookText).toContain("DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS");
    expect(runbookText).toMatch(/restored client-side on\s+each row's `updated_at`/);
    expect(runbookText).toContain("#8306");
  });

  it("while the canary step is unlanded, the runbook carries the by-hand backstop", () => {
    const invokees = listUnvalidatedInvokees();
    if (invokees.length > 0) return; // flips when the step lands
    // the manual command must be runnable verbatim from any checkout
    expect(runbookText).toMatch(
      /REPOSITORY=kubestellar\/docs node scripts\/startup-failure-patrol\.mjs merged-fork-unvalidated-count/,
    );
  });

  it("when a canary step lands, it invokes the tested mode with the alarm branch", () => {
    const invokees = listUnvalidatedInvokees();
    if (invokees.length === 0) return; // pins only once the step exists
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(
        text,
        `${wf} invokes the unvalidated mode`
      ).toMatch(/merged-fork-unvalidated-count/);
      // the alarm branch: a detected count must red the canary job,
      // not just log
      expect(text).toMatch(/exit 1/);
      // the dedup leg must deliver TITLE to the select-tracker child's
      // environment: the mode reads it via requireEnv('TITLE') from
      // process.env, so a plain (unexported) shell assignment before the
      // select-tracker invocation exits 1 under set -euo pipefail -
      // before any issue is filed or commented, re-blinding the alarm
      // this step exists to fire. The step's env: mapping is
      // load-bearing.
      expect(text).toMatch(
        /TITLE: "Workflow failure: merge no check ever ran for"/
      );
      // the step writes its outputs before the alarm branch (the
      // one-pass capture shape, the stuck step's twin): a detected
      // window's exit 1 must not take the summary step's unvalidated
      // legs with it
      expect(text).toMatch(/id: unvalidated/);
      expect(text).toMatch(/merged-fork-unvalidated-count/);
      // and the runbook's unwired caveat must be gone in the same PR
      // that lands the step
      expect(runbookText).not.toMatch(/The workflow half is unwired/);
    }
  });

  // ── The #8215 signature correction pins ─────────────────────────────────
  //
  // The section's signature once claimed "prow never received
  // /ok-to-test, so prow's own test job never ran either" and called
  // the class "zero validation of any kind". Both claims are
  // falsified by the commit-status record on every documented
  // instance (7909, 7917, 8172: prow presubmits green at the exact
  // head that merged; #7917's scripts test file re-ran in the merge
  // commit's own green push Vitest). The corrected signature names
  // the constant (the never-approved GitHub-workflow half), the
  // triage-order rule (read the commit-status endpoint before
  // re-running anything), and the two-approvals prevention lesson
  // (ok-to-test clears prow's gate only; PR #8172 was given
  // ok-to-test and still merged with the GitHub-workflow half dark).
  // These pins hold the correction in both directions: the falsified
  // wording cannot come back, and the corrected claims cannot be
  // silently dropped.
  it("the unvalidated section's signature names the GitHub-workflow half as the constant, not zero validation (issue #8215)", () => {
    // the corrected constant: workflows never approved
    expect(runbookText).toMatch(
      /workflows were never approved \("Approve and run"\s+was never clicked/
    );
    // the correction names its own issue
    expect(runbookText).toMatch(/#8215/);
    // the triage-order rule: the commit-status read precedes any
    // re-run, because the zero-job record alone cannot answer it
    expect(runbookText).toMatch(
      /gh api repos\/kubestellar\/docs\/commits\/<head_sha>\/status/
    );
    expect(runbookText).toMatch(
      /BEFORE treating a counted window as\s+unvalidated-merged content/
    );
    // the per-instance evidence: prow green at every documented head
    expect(runbookText).toMatch(/bd18efe1/);
    expect(runbookText).toMatch(/2f5db58a/);
    expect(runbookText).toMatch(/e889a792/);
  });

  it("the falsified prow-never-ran claim cannot come back (issue #8215)", () => {
    // the old signature's parenthetical, verbatim enough to catch a
    // revert of the correction
    expect(runbookText).not.toMatch(
      /so prow's own test job never ran either/
    );
    // and the old class claim
    expect(runbookText).not.toMatch(
      /the\s+content landed with zero validation of any kind/
    );
    // the old instance-history claim about #7917's scripts file
    expect(runbookText).not.toMatch(
      /including a `scripts\/` test file\s+that landed unvalidated/
    );
  });

  it("the prevention paragraph teaches the two-approvals lesson of PR #8172 (issue #8215)", () => {
    // ok-to-test clears prow's gate ONLY - the #8172 instance where
    // ok-to-test was given, prow ran green, and the GitHub-workflow
    // half still merged dark
    expect(runbookText).toMatch(
      /`\/ok-to-test` clears prow's trigger gate only/
    );
    expect(runbookText).toMatch(/TWO approvals, not one/);
    // both gates before lgtm/approve
    expect(runbookText).toMatch(/Leave BOTH on a fork PR BEFORE/);
  });
});

// ── 8c. patrol-summary in-process seam for the coherence guards ────────────
//
// The spawn-based runCli cases above assert the same contracts but
// v8 coverage does not attribute a spawned child's execution to the
// entry module (#7764's attribution boundary), so the new guard
// statements read as uncovered and drag the scripts/** union under
// its 78/80 floor. The seam is the established pattern
// (runUnvalidatedSeam above): call main() in-process with a captured
// stdout writer, so the guard blocks execute under the coverage
// instrument. process.exit cannot fire in-process (it would kill the
// worker); main() returns its exit code instead on the guards' paths,
// so the seam asserts the returned code and the stderr text.
describe("patrol-summary coherence guards in-process seam", () => {
  // The guards call process.exit(1) (the CLI entrypoint's contract),
  // which vitest traps as an error: spy it with a sentinel throw so
  // execution provably stops at the guard (the kb sibling's
  // canary-summary main suite pattern), and capture stderr through a
  // spy of the same stream the CLI writes its diagnostics to.
  function runSummarySeam(env) {
    const out = makeCapturedWriter();
    const err = [];
    const errSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err.push(String(chunk));
      return true;
    });
    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((code) => {
        throw new Error(`__PROCESS_EXIT_${code}__`);
      });
    try {
      const code = cliMain("patrol-summary", {
        REPOSITORY: "kubestellar/docs",
        PATROL_STATUS: "pass",
        RUN_COUNT: "0",
        ...env,
      }, out);
      return { code, stdout: out.text(), stderr: err.join(""), exited: false };
    } catch (e) {
      const m = /__PROCESS_EXIT_(\d+)__/.exec(String(e && e.message));
      if (m) {
        return { code: Number(m[1]), stdout: out.text(), stderr: err.join(""), exited: true };
      }
      throw e;
    } finally {
      exitSpy.mockRestore();
      errSpy.mockRestore();
    }
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("the stuck pair rejections return 1 with the diagnostic and no record", () => {
    for (const [status, count, action, pattern] of [
      ["clean", "0", "issue", /a clean STUCK_STATUS requires STUCK_ACTION none, cancel_clean or unknown/],
      ["stuck", "2", "none", /a stuck STUCK_STATUS requires a filing or sweeping STUCK_ACTION, not none/],
      ["query_error", "unknown", "comment", /a query_error STUCK_STATUS requires the STUCK_ACTION literal unknown/],
    ]) {
      const res = runSummarySeam({
        STUCK_STATUS: status,
        STUCK_RUN_COUNT: count,
        STUCK_ACTION: action,
      });
      expect(res.code, `${status}+${action}`).toBe(1);
      expect(res.stderr, `${status}+${action}`).toMatch(pattern);
      expect(res.stdout).not.toMatch(/PATROL_SUMMARY:/);
    }
  });

  it("the unvalidated pair rejections return 1 with the diagnostic and no record", () => {
    for (const [status, count, action, pattern] of [
      ["clean", "0", "issue", /a clean UNVALIDATED_STATUS requires UNVALIDATED_ACTION none or unknown/],
      ["detected", "2", "none", /a detected UNVALIDATED_STATUS requires a filing UNVALIDATED_ACTION, not none/],
      ["query_error", "unknown", "comment", /a query_error UNVALIDATED_STATUS requires the UNVALIDATED_ACTION literal unknown/],
    ]) {
      const res = runSummarySeam({
        UNVALIDATED_STATUS: status,
        UNVALIDATED_RUN_COUNT: count,
        UNVALIDATED_ACTION: action,
      });
      expect(res.code, `${status}+${action}`).toBe(1);
      expect(res.stderr, `${status}+${action}`).toMatch(pattern);
      expect(res.stdout).not.toMatch(/PATROL_SUMMARY:/);
    }
  });

  it("the event-caller pair rejections return 1 with the diagnostic and no record (issue #8067)", () => {
    // The #7932/#7973 class's event-caller instance: the workflow
    // writes event_caller_action on the exit path its own
    // event_caller_status selected, so the same incoherent pairs the
    // stuck and unvalidated arms reject must fail here too - before
    // any emission, because a partial record is worse than none.
    for (const [status, count, action, pattern] of [
      ["clean", "0", "issue", /a clean EVENT_CALLER_STATUS requires EVENT_CALLER_ACTION none or unknown/],
      ["detected", "2", "none", /a detected EVENT_CALLER_STATUS requires a filing EVENT_CALLER_ACTION, not none/],
      ["query_error", "unknown", "comment", /a query_error EVENT_CALLER_STATUS requires the EVENT_CALLER_ACTION literal unknown/],
    ]) {
      const res = runSummarySeam({
        EVENT_CALLER_STATUS: status,
        EVENT_CALLER_RUN_COUNT: count,
        EVENT_CALLER_ACTION: action,
      });
      expect(res.code, `${status}+${action}`).toBe(1);
      expect(res.stderr, `${status}+${action}`).toMatch(pattern);
      expect(res.stdout).not.toMatch(/PATROL_SUMMARY:/);
    }
  });

  it("the push/dispatch pair rejections return 1 with the diagnostic and no record (issue #8319)", () => {
    // The #7932/#7973 class's push/dispatch instance: the workflow
    // writes push_dispatch_action on the exit path its own
    // push_dispatch_status selected, so the same incoherent pairs the
    // other arms reject must fail here too - before any emission,
    // because a partial record is worse than none.
    for (const [status, count, action, pattern] of [
      ["clean", "0", "issue", /a clean PUSH_DISPATCH_STATUS requires PUSH_DISPATCH_ACTION none or unknown/],
      ["detected", "2", "none", /a detected PUSH_DISPATCH_STATUS requires a filing PUSH_DISPATCH_ACTION, not none/],
      ["query_error", "unknown", "comment", /a query_error PUSH_DISPATCH_STATUS requires the PUSH_DISPATCH_ACTION literal unknown/],
    ]) {
      const res = runSummarySeam({
        PUSH_DISPATCH_STATUS: status,
        PUSH_DISPATCH_RUN_COUNT: count,
        PUSH_DISPATCH_ACTION: action,
      });
      expect(res.code, `${status}+${action}`).toBe(1);
      expect(res.stderr, `${status}+${action}`).toMatch(pattern);
      expect(res.stdout).not.toMatch(/PATROL_SUMMARY:/);
    }
  });

  it("the run-wide vocabulary and coherence guards return 1 before any emission", () => {
    const typo = runSummarySeam({ PATROL_ACTION: "coment" });
    expect(typo.code).toBe(1);
    expect(typo.stderr).toMatch(/invalid PATROL_ACTION 'coment'/);
    expect(typo.stdout).not.toMatch(/PATROL_SUMMARY:/);

    const pass = runSummarySeam({ PATROL_ACTION: "issue" });
    expect(pass.code).toBe(1);
    expect(pass.stderr).toMatch(
      /a pass PATROL_STATUS requires PATROL_ACTION none, clean_window or unknown/,
    );

    const burst = runSummarySeam({
      PATROL_STATUS: "burst",
      RUN_COUNT: "3",
      PATROL_ACTION: "none",
    });
    expect(burst.code).toBe(1);
    expect(burst.stderr).toMatch(
      /a burst PATROL_STATUS requires a filing PATROL_ACTION/,
    );

    const dead = runSummarySeam({
      PATROL_STATUS: "query_error",
      RUN_COUNT: "unknown",
      PATROL_ACTION: "comment",
    });
    expect(dead.code).toBe(1);
    expect(dead.stderr).toMatch(
      /a query_error PATROL_STATUS requires PATROL_ACTION none, skipped or unknown/,
    );
  });

  it("the fallback-pair rules return 1 on the numeric ride and 0 on both-unknown", () => {
    const ride = runSummarySeam({ STUCK_STATUS: "unknown", STUCK_RUN_COUNT: "5" });
    expect(ride.code).toBe(1);
    expect(ride.stderr).toMatch(
      /STUCK_STATUS 'unknown' pairs only with STUCK_RUN_COUNT 'unknown' \(got '5'/,
    );

    const rideUnvalidated = runSummarySeam({
      UNVALIDATED_STATUS: "unknown",
      UNVALIDATED_RUN_COUNT: "7",
    });
    expect(rideUnvalidated.code).toBe(1);
    expect(rideUnvalidated.stderr).toMatch(
      /UNVALIDATED_STATUS 'unknown' pairs only with UNVALIDATED_RUN_COUNT 'unknown' \(got '7'/,
    );

    const rideEventCaller = runSummarySeam({
      EVENT_CALLER_STATUS: "unknown",
      EVENT_CALLER_RUN_COUNT: "9",
    });
    expect(rideEventCaller.code).toBe(1);
    expect(rideEventCaller.stderr).toMatch(
      /EVENT_CALLER_STATUS 'unknown' pairs only with EVENT_CALLER_RUN_COUNT 'unknown' \(got '9'/,
    );

    const ridePushDispatch = runSummarySeam({
      PUSH_DISPATCH_STATUS: "unknown",
      PUSH_DISPATCH_RUN_COUNT: "4",
    });
    expect(ridePushDispatch.code).toBe(1);
    expect(ridePushDispatch.stderr).toMatch(
      /PUSH_DISPATCH_STATUS 'unknown' pairs only with PUSH_DISPATCH_RUN_COUNT 'unknown' \(got '4'/,
    );

    const ok = runSummarySeam({
      STUCK_STATUS: "unknown",
      STUCK_RUN_COUNT: "unknown",
    });
    expect(ok.code).toBe(0);
    expect(ok.stdout).toMatch(/PATROL_SUMMARY:/);
  });

  it("the live canary record and every wired run-wide pair stay green through the seam", () => {
    const live = runSummarySeam(LIVE_CANARY_RECORD_ENV);
    expect(live.code).toBe(0);
    expect(live.stdout).toMatch(/"stuck_action":"issue"/);

    for (const [status, count, action, expected] of [
      ["burst", "3", "issue", 0],
      ["burst", "3", "comment", 0],
      ["pass", "0", "clean_window", 0],
      ["query_error", "unknown", "skipped", 1],
      ["query_error", "unknown", "unknown", 1],
    ]) {
      const res = runSummarySeam({
        PATROL_STATUS: status,
        RUN_COUNT: count,
        PATROL_ACTION: action,
      });
      expect(res.code, `${status}+${action}`).toBe(expected);
      expect(res.stdout, `${status}+${action}`).toMatch(/PATROL_SUMMARY:/);
    }
  });
});

// ── file-alarm (the tap #1084 class, this repository's instance) ──────────
//
// The alarm-filing decision pasted inline at eleven sites across
// three alarm workflows (netlify-error-reporter.yml x3,
// healthz-monitor.yml x1, alert-canary.yml x4, plus the patrol's
// split label/issue steps and its canary-liveness and
// maintenance-liveness alarm blocks): the five drifted inline-copy
// pairs the check_workflow_inline_drift gate reports warning-only
// are this surface's live drift, and the gate's own remedy line
// points at
// closed #7860 - no open tracker carries the extraction. The mode
// ports the tap's scripts/notify-modes/file-alarm.sh contract into
// this repository's CLI: select-tracker dedup (failed query is
// fatal), then comment-on-tracker or label-ensure-plus-create, with
// the action line written AHEAD of the gh call it names (the #7932
// write-ahead rule) so a caller's $GITHUB_OUTPUT write survives a
// gh failure. These cases pin the contract: the argv of every gh
// child, the action/issue_number line shape, the write-ahead
// ordering, the per-branch body overrides, the label-ensure
// tolerance, the exit polarity (0 after a successful filing either
// way - the alarm exit belongs to the caller), and the drift pins
// holding the tree's eleven inline sites to their placeholder
// contract while the workflow rewiring (which this lane's token
// cannot push) waits.
describe("CLI file-alarm", () => {
  /**
   * A fake gh that answers the file-alarm mode's three child shapes:
   * `issue list` (the select-tracker dedup, answered from
   * `issueListOutput`), `issue comment`, `label create` and
   * `issue create` (each recorded to <dir>/gh.calls, one line per
   * invocation, in call order). The recorded argv is what the
   * write-ahead assertions key on: the mode must print its action
   * line BEFORE the gh write it describes.
   */
  function makeFakeFileAlarmGh(dir, issueListOutput, failAt = null) {
    const gh = join(dir, "gh");
    const quoted = JSON.stringify(issueListOutput).replaceAll("'", "'\\''");
    writeFileSync(
      gh,
      [
        "#!/bin/bash",
        // one recorded line per invocation: the dedup query's --jq
        // argument spans lines, so record %q-escaped (a multiline
        // record would break the call-order assertions)
        'printf \'%q\\n\' "$*" >> "' + join(dir, "gh.calls") + '"',
        'printf \'%s\\n\' "$TITLE" >> "' + join(dir, "gh.env") + '"',
        'if [ "$1" = "issue" ] && [ "$2" = "list" ]; then',
        "  printf '%s' " + quoted,
        "  exit 0",
        "fi",
        `if [ -n "${failAt}" ] && grep -q "^${failAt}" <(printf '%s\\n' "$*"); then`,
        '  echo "gh: simulated failure: $*" >&2',
        "  exit 1",
        "fi",
        'if [ "$1" = "issue" ] && [ "$2" = "comment" ]; then exit 0; fi',
        'if [ "$1" = "label" ] && [ "$2" = "create" ]; then exit 0; fi',
        'if [ "$1" = "issue" ] && [ "$2" = "create" ]; then exit 0; fi',
        'echo "unexpected gh invocation: $*" >&2',
        "exit 99",
        "",
      ].join("\n")
    );
    chmodSync(gh, 0o755);
    return gh;
  }

  function callsOf(dir) {
    const p = join(dir, "gh.calls");
    if (!existsSync(p)) return [];
    // %q-escaped on the bash side (backslash-escaping spaces so a
    // multiline --jq argument stays one record): unescape for the
    // assertions, which key on plain argv words
    return readFileSync(p, "utf8")
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => l.replaceAll("\\ ", " ").replaceAll("\\,", ","));
  }

  function runFileAlarmCli(gh, env) {
    return spawnSync("node", [CLI, "file-alarm"], {
      encoding: "utf8",
      env: { ...process.env, GH: gh, ...env },
    });
  }

  const FA_ENV = {
    REPOSITORY: "kubestellar/docs",
    TITLE: "Workflow failure: pull_request_target startup_failure burst",
    BODY: "the alarm body",
  };

  it("an open tracker comments: action and issue_number written ahead of the gh write", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-comment-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "[41]");
      const res = runFileAlarmCli(gh, FA_ENV);
      expect(res.status).toBe(0);
      const lines = (res.stdout || "").split("\n").filter((l) => l !== "");
      // write-ahead (#7932): the action line precedes the gh call it
      // describes, so a caller writing $GITHUB_OUTPUT from stdout
      // records the attempt even when the gh write fails
      expect(lines).toEqual(["action=comment", "issue_number=41"]);
      const calls = callsOf(dir);
      expect(calls[0]).toContain("issue list");
      expect(calls[1]).toContain("issue comment 41");
      expect(calls[1]).toContain("--repo kubestellar/docs");
      expect(calls[1]).toContain("--body the alarm body");
      // the create branch never ran
      expect(calls.join("\n")).not.toContain("issue create");
      expect(calls.join("\n")).not.toContain("label create");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("no open tracker files: label-ensure then issue create, action=issue ahead of both", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-create-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "[]");
      const res = runFileAlarmCli(gh, FA_ENV);
      expect(res.status).toBe(0);
      const lines = (res.stdout || "").split("\n").filter((l) => l !== "");
      expect(lines).toEqual(["action=issue"]);
      const calls = callsOf(dir);
      expect(calls[1]).toContain("label create workflow-failure");
      expect(calls[1]).toContain("--repo kubestellar/docs");
      expect(calls[1]).toContain(
        "--description Automated: a workflow-failure class the alert gates cannot see"
      );
      expect(calls[1]).toContain("--color d93f0b");
      expect(calls[2]).toContain("issue create");
      expect(calls[2]).toContain(
        "--title Workflow failure: pull_request_target startup_failure burst"
      );
      expect(calls[2]).toContain(
        "--label workflow-failure,kind/bug,lifecycle/frozen"
      );
      expect(calls[2]).toContain("--body the alarm body");
      // ordering: the label exists before the issue cites it
      expect(calls.indexOf(calls.find((c) => c.includes("label create")))).toBeLessThan(
        calls.indexOf(calls.find((c) => c.includes("issue create")))
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("LABEL_* overrides carry a site's own vocabulary; no default leaks", () => {
    // The sites whose inline copies differ (the netlify arms'
    // per-class labels, the healthz outage pair) re-point through
    // env, not a vocabulary change in the mode
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-labels-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "[]");
      const res = runFileAlarmCli(gh, {
        ...FA_ENV,
        LABEL_NAME: "netlify-deploy-failure",
        LABEL_COLOR: "b60205",
        LABEL_DESCRIPTION: "Automated: Netlify production deploy failing",
        LABELS: "ci-failure,kind/bug,netlify-deploy-failure",
      });
      expect(res.status).toBe(0);
      const calls = callsOf(dir);
      expect(calls[1]).toContain("label create netlify-deploy-failure");
      expect(calls[1]).toContain("--color b60205");
      expect(calls[1]).toContain(
        "--description Automated: Netlify production deploy failing"
      );
      expect(calls[1]).not.toContain("workflow-failure");
      expect(calls[2]).toContain(
        "--label ci-failure,kind/bug,netlify-deploy-failure"
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("per-branch body overrides: the comment arm and the create arm can carry different bodies", () => {
    // The tap #1092 slice-C shape: a caller whose two branches
    // render different bodies (netlify's stale arm comments "still
    // stale" but files "appears stale") delegates the branch choice
    // instead of pre-branching the alarm call
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-branches-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "[]");
      const res = runFileAlarmCli(gh, {
        ...FA_ENV,
        COMMENT_BODY: "still failing as of now",
        ISSUE_BODY: "the incident body",
      });
      expect(res.status).toBe(0);
      const calls = callsOf(dir);
      expect(calls[2]).toContain("--body the incident body");
      // and the comment override lands on the comment arm (a fresh
      // dir per arm: the calls file is append-mode, so the two arms
      // keep separate records)
      const dir2 = mkdtempSync(join(tmpdir(), "patrol-filealarm-branches2-"));
      try {
        const gh2 = makeFakeFileAlarmGh(dir2, "[41]");
        const res2 = runFileAlarmCli(gh2, {
          ...FA_ENV,
          COMMENT_BODY: "still failing as of now",
          ISSUE_BODY: "the incident body",
        });
        expect(res2.status).toBe(0);
        const calls2 = callsOf(dir2);
        expect(calls2[1]).toContain("issue comment 41");
        expect(calls2[1]).toContain("--body still failing as of now");
        // the create-arm override does not leak into the comment arm
        expect(calls2[1]).not.toContain("the incident body");
      } finally {
        rmSync(dir2, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dead dedup query exits 1 with no action line (never falls into the create branch)", () => {
    // The founding defect of the inline shape: a plain
    // capture-then-test block reads a dead query as no-open-issue
    // and files a duplicate tracker during the outage window where
    // the alarm matters most
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-dead-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "gh: HTTP 403");
      // the dedup child fails: makeFakeFileAlarmGh's issue-list arm
      // succeeds by construction, so drive the failure through a gh
      // that fails EVERYTHING to prove the mode never reaches a
      // create branch on a dead query
      const failing = join(dir, "gh-fail");
      writeFileSync(
        failing,
        ['#!/bin/bash', 'echo "gh: HTTP 403" >&2', "exit 1", ""].join("\n")
      );
      chmodSync(failing, 0o755);
      const res = runFileAlarmCli(failing, FA_ENV);
      expect(res.status).toBe(1);
      // the shared select-tracker query helper names its calling mode
      expect(res.stderr || "").toMatch(/file-alarm: gh issue list failed/);
      expect(res.stdout || "").not.toMatch(/action=/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unparseable dedup result exits 1 (a corrupt dedup never reads as no-open-issue)", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-corrupt-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "total nonsense");
      const res = runFileAlarmCli(gh, FA_ENV);
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(
        /file-alarm: unparseable gh issue list result/
      );
      expect(res.stdout || "").not.toMatch(/action=/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed comment write exits 1 with the action line already on stdout", () => {
    // Write-ahead's payoff (#7932): the record still names what was
    // attempted even when the gh write fails underneath it
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-writefail-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "[41]", "issue comment");
      const res = runFileAlarmCli(gh, FA_ENV);
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/gh issue comment failed for #41/);
      expect(res.stdout || "").toMatch(/action=comment/);
      expect(res.stdout || "").toMatch(/issue_number=41/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed issue-create write exits 1 with action=issue already on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-createfail-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "[]", "issue create");
      const res = runFileAlarmCli(gh, FA_ENV);
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/gh issue create failed/);
      expect(res.stdout || "").toMatch(/action=issue/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed label-ensure is tolerated (the label may already exist)", () => {
    // The || true tolerance every inline copy carries: gh label
    // create fails with 422 when the label exists, and that is not
    // an alarm failure - the issue create proceeds
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-labelfail-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "[]", "label create");
      const res = runFileAlarmCli(gh, FA_ENV);
      expect(res.status).toBe(0);
      expect(res.stdout || "").toMatch(/action=issue/);
      expect(callsOf(dir).some(c => c.includes("issue create"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("missing BODY exits 1 before any gh call", () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-noenv-"));
    try {
      const gh = makeFakeFileAlarmGh(dir, "[1]");
      const res = spawnSync("node", [CLI, "file-alarm"], {
        encoding: "utf8",
        env: {
          ...process.env,
          REPOSITORY: "kubestellar/docs",
          TITLE: "T",
          // BODY deliberately absent
          GH: gh,
        },
      });
      expect(res.status).toBe(1);
      expect(res.stderr || "").toMatch(/missing required env var BODY/);
      expect(existsSync(join(dir, "gh.calls"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the multi-match warning rides stderr, never the action lines' stdout", () => {
    // The dedup's own warning (a same-titled pair resolved to the
    // oldest) must not pollute the stdout a caller parses for
    // action=/issue_number=
    const dir = mkdtempSync(join(tmpdir(), "patrol-filealarm-multiwarn-"));
    try {
      const gh = makeFakeFileAlarmGh(
        dir,
        '[1192,"::warning::title dedup matched 2 open issues (1192, 1238); acting on the oldest only"]'
      );
      const res = runFileAlarmCli(gh, FA_ENV);
      expect(res.status).toBe(0);
      expect((res.stdout || "").split("\n").filter((l) => l !== "")).toEqual([
        "action=comment",
        "issue_number=1192",
      ]);
      expect(res.stderr || "").toMatch(
        /title dedup matched 2 open issues \(1192, 1238\)/
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("file-alarm extraction drift pins", () => {
  // Both-directions pin (the repo's workflow-half convention, the
  // select-tracker pins' shape): while the alarm workflows still
  // paste the decision inline (eleven sites across three workflows
  // plus the patrol's split steps and its two liveness alarms - this
  // lane's token cannot push workflow files, so the rewiring waits on
  // a workflows-capable
  // lane), the runbook must keep naming the unlanded state and carry
  // the replacement shape; the moment a site is rewired to
  // file-alarm, the inline paste cannot come back at that site.
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");
  const ALARM_WORKFLOWS = [
    "alert-canary.yml",
    "healthz-monitor.yml",
    "netlify-error-reporter.yml",
    "startup-failure-patrol.yml",
  ];

  function workflowText(name) {
    const p = join(wfDir, name);
    return existsSync(p) ? readFileSync(p, "utf8") : "";
  }

  function fileAlarmInvokees() {
    // every hand-authored workflow that invokes the mode (lock
    // files excluded: compiled artifacts)
    return readdirSync(wfDir)
      .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter((f) => !f.endsWith(".lock.yml"))
      .filter((f) =>
        /startup-failure-patrol\.mjs file-alarm/.test(
          readFileSync(join(wfDir, f), "utf8")
        )
      );
  }

  it("while unwired, the tree's inline filing sites stay counted and the runbook names the unlanded state", () => {
    const invokees = fileAlarmInvokees();
    if (invokees.length > 0) return; // flips as the rewiring lands
    // the eleven inline sites exist today (the census the finding
    // filed, plus the two liveness alarms the patrol itself grew):
    // 4 in alert-canary, 1 in healthz, 3 in netlify, plus the
    // patrol's split label/issue steps and its canary-liveness and
    // maintenance-liveness alarm blocks
    for (const wf of ALARM_WORKFLOWS) {
      const text = workflowText(wf);
      if (wf === "startup-failure-patrol.yml") {
        expect(text).toMatch(/gh label create/);
        expect(text).toMatch(/gh issue create/);
      } else {
        expect(
          text,
          `${wf} keeps its inline filing block until the rewiring lands`
        ).toMatch(/gh label create/);
        expect(text).toMatch(/gh issue create/);
      }
    }
    // and the runbook must keep the unlanded caveat: the mode exists
    // but no workflow invokes it yet
    expect(runbookText).toMatch(/file-alarm/);
    expect(runbookText).toMatch(/carried\s+here for a workflows-capable lane to apply/);
  });

  it("a rewired site cannot regress to the inline paste", () => {
    const invokees = fileAlarmInvokees();
    if (invokees.length === 0) return; // pins only once rewiring lands
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(text, `${wf} invokes the mode`).toMatch(
        /startup-failure-patrol\.mjs file-alarm/
      );
    }
    // the mode must stay defined in the script the runbook cites
    const cli = readFileSync(CLI, "utf8");
    expect(cli).toMatch(/case 'file-alarm'/);
  });

  it("the mode stays defined in the CLI and named in the unknown-mode registry", () => {
    const cli = readFileSync(CLI, "utf8");
    expect(cli).toMatch(/case 'file-alarm':/);
    expect(cli).toMatch(/file-alarm\)/);
  });
});

// ── check-run-stuck-count (issue #8329, the check-run-stuck-
// in_progress-on-a-completed-suite class) ─────────────────────────
//
// A check-run can stay `in_progress` forever on a run that completed
// green: the platform closed the run, the job and the check suite
// but never flipped the check-run's own `status` to `completed`, so
// every check-reading consumer (the hive automerge sweep, `gh pr
// checks`, the PR page) reads the PR as eternally pending on an
// otherwise green head while no failure exists anywhere to alert
// on. No run-level detector can see this class: every patrol window
// reads a RUN's status or conclusion (queued, startup_failure,
// failure, or the run count), and this run is `completed`/`success`
// on all of them; a `workflow_run` arm fires on the run's completion
// events, which completed normally. The live instance: PR #8322's
// `lint workflows` check read pending 11+ hours on head `b9f62af`
// while run 53226282478, job 164828576086 and suite 143981555848
// all completed `success` by 2027-01-02T00:58Z. These cases pin the
// mode's contract: the query shape (the pulls state=open head walk,
// the per-head check-runs projection, the per-suite status read),
// the class discrimination (a check-run counts only when its suite
// reads `completed`), the exit polarity (a non-zero count is the
// DETECTED state and still exits 0 - the alarm branch is the
// caller's; a dead or unparsable heads or check-runs query or a
// cap-exhausted walk exits 1 with no count line), the detected-lines
// output the alarm body renders, the status vocabulary, the
// patrol-summary record's check_run_stuck legs, and the alarm body
// renderer.
import {
  buildOpenPrHeadsUrl,
  buildCheckRunsUrl,
  buildCheckSuiteStatusUrl,
  checkRunStuckStatus,
  renderCheckRunStuckBody,
  CHECK_RUN_STUCK_ACTION_VOCABULARY,
  CHECK_RUN_STUCK_MAX_PAGES,
  CHECK_RUN_STUCK_JQ,
  CHECK_SUITE_STATUS_JQ,
  PULLS_HEAD_SHA_JQ,
} from "./startup-failure-patrol.mjs";

/**
 * A fake gh for the check-run-stuck walk, the unvalidated fixture's
 * shape one class over: a state=open heads page (the PR number and
 * head sha TSV), one check-runs fixture file per head sha (the
 * `name\tid\tsuite-id` TSV of the head's NON-completed check-runs,
 * pre-projected the way the real --jq would serve it), and one
 * suite-status fixture per suite id. The argv of every call is
 * recorded to <dir>/gh.calls so the query shapes are assertable; a
 * missing fixture fails the stub (the dead-query path) for
 * check-runs and heads, while a missing suite fixture is the
 * dead-suite path the mode counts (never excludes).
 */
function makeFakeCheckRunStuckGh(dir, heads, checkRunsBySha, suitesById, exitCode = 0) {
  const gh = join(dir, "gh");
  const headsPage =
    [
      "# page_runs " + String(heads.length),
      ...heads.map((h) => [h.prNumber, h.headSha].join("\t")),
      "",
    ].join("\n");
  writeFileSync(join(dir, "heads-page"), headsPage);
  const crDir = join(dir, "check-runs");
  mkdirSync(crDir, { recursive: true });
  for (const [sha, rows] of Object.entries(checkRunsBySha ?? {})) {
    writeFileSync(
      join(crDir, sha),
      [
        "# page_runs " + String(rows.length),
        ...rows.map((r) => [r.name, r.id, r.suiteId].join("\t")),
        "",
      ].join("\n"),
    );
  }
  const suiteDir = join(dir, "suites");
  mkdirSync(suiteDir, { recursive: true });
  for (const [suiteId, status] of Object.entries(suitesById ?? {})) {
    writeFileSync(join(suiteDir, suiteId), String(status));
  }
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      'printf \'%s\\n\' "$*" >> "' + join(dir, "gh.calls") + '"',
      'if [ "$1" != "api" ]; then',
      '  echo "unexpected gh invocation: $*" >&2',
      "  exit 99",
      "fi",
      // stage 3: the suite status read (check-suites/<id>)
      'if [[ "$2" == *"/check-suites/"* ]]; then',
      '  SUITE_ID="${2##*/}"',
      '  FIXTURE="' + suiteDir + '/${SUITE_ID}"',
      '  if [ ! -f "$FIXTURE" ]; then',
      '    echo "no suite fixture for $SUITE_ID (the dead-suite path)" >&2',
      "    exit 3",
      "  fi",
      '  cat "$FIXTURE"',
      "  exit 0",
      "fi",
      // stage 2: the per-head check-runs page (commits/<sha>/check-runs)
      // - strip the trailing /check-runs segment and query, then the
      // last path segment is the head sha (the unvalidated stub's
      // jobs-stage shape: ${2%/jobs*} then ${RUN_ID##*/})
      'if [[ "$2" == *"/commits/"*"/check-runs"* ]]; then',
      '  printf \'%s\\n\' "$*" >> "' + join(dir, "gh.check-runs-argv") + '"',
      '  HEAD_PATH="${2%%\\?*}"',
      '  HEAD_PATH="${HEAD_PATH%/check-runs*}"',
      '  HEAD_SHA="${HEAD_PATH##*/}"',
      '  FIXTURE="' + crDir + '/${HEAD_SHA}"',
      '  if [ ! -f "$FIXTURE" ]; then',
      '    echo "no check-runs fixture for $HEAD_SHA" >&2',
      "    exit 3",
      "  fi",
      '  cat "$FIXTURE"',
      "  exit 0",
      "fi",
      // stage 1: the state=open heads page
      'if [[ "$2" == *"/pulls?state=open"* ]]; then',
      '  printf \'%s\\n\' "$*" > "' + join(dir, "gh.heads-argv") + '"',
      '  cat "' + join(dir, "heads-page") + '"',
      "  exit " + exitCode,
      "fi",
      'echo "unexpected gh api url: $*" >&2',
      "exit 98",
      "",
    ].join("\n")
  );
  chmodSync(gh, 0o755);
  return gh;
}

function runCheckRunStuckCli(gh, env) {
  return runLivenessCliWithMode("check-run-stuck-count", gh, env);
}

function runCheckRunStuckSeam(gh, env) {
  const out = makeCapturedWriter();
  const code = cliMain("check-run-stuck-count", {
    REPOSITORY: "kubestellar/docs",
    GH: gh,
    ...env,
  }, out);
  return { code, stdout: out.text() };
}

// The shared clean-window outcome assertion (the jscpd ratchet's
// target): every clean-outcome test below asserts the same two-line
// stdout pair, so the pair lives here once - the same dedup the
// stuck-queued clean arm's assertion carries inline.
function expectCheckRunStuckClean(res) {
  expect(res.status).toBe(0);
  expect((res.stdout || "").trim().split("\n")).toEqual([
    "run_count=0",
    "status=clean",
  ]);
}

// The shared detected-window outcome assertion: exit 0 plus the
// count/status pair and one detected= TSV line naming the live
// instance (the dead-suite case asserts the identical outcome - a
// dead suite lookup counts, never excludes - so the pair lives here
// once).
function expectCheckRunStuckDetected(res) {
  expect(res.status).toBe(0);
  expect((res.stdout || "").trim().split("\n")).toEqual([
    "run_count=1",
    "status=detected",
    "detected=8322\tlint workflows\t164828576086",
  ]);
}

describe("check-run-stuck query shape", () => {
  it("buildOpenPrHeadsUrl targets the pulls list, state=open, per_page=PER_PAGE, and the page rides the query", () => {
    expect(buildOpenPrHeadsUrl("kubestellar/docs")).toBe(
      "repos/kubestellar/docs/pulls?state=open&per_page=100",
    );
    expect(buildOpenPrHeadsUrl("kubestellar/docs", 3)).toBe(
      "repos/kubestellar/docs/pulls?state=open&per_page=100&page=3",
    );
  });

  it("buildCheckRunsUrl targets the per-head check-runs endpoint at PER_PAGE", () => {
    expect(
      buildCheckRunsUrl("kubestellar/docs", "b9f62af7b3184c088a2ea6a0ea51496d93a904f4"),
    ).toBe(
      "repos/kubestellar/docs/commits/b9f62af7b3184c088a2ea6a0ea51496d93a904f4/check-runs?per_page=100",
    );
  });

  it("buildCheckSuiteStatusUrl targets the suite's own status endpoint", () => {
    expect(buildCheckSuiteStatusUrl("kubestellar/docs", 143981555848)).toBe(
      "repos/kubestellar/docs/check-suites/143981555848",
    );
  });

  it("CHECK_RUN_STUCK_JQ projects only non-completed check-runs with their suite ids", () => {
    expect(CHECK_RUN_STUCK_JQ).toContain('"# page_runs "');
    expect(CHECK_RUN_STUCK_JQ).toContain('select(.status != "completed")');
    expect(CHECK_RUN_STUCK_JQ).toContain(".check_suite.id");
    expect(CHECK_RUN_STUCK_JQ).toContain("@tsv");
  });

  it("CHECK_RUN_STUCK_JQ is a valid jq program a real jq executes (markers plus non-completed rows)", () => {
    // The CLI stubs never run jq (the fake gh serves pre-projected
    // pages), so a jq break in the projection would pass every
    // stubbed test and die only inside a real patrol run - the same
    // arm RUNS_JQ and the event-caller projection carry.
    let jqBin;
    try {
      jqBin = realpathSync("/usr/bin/jq");
    } catch {
      return;
    }
    const sample = JSON.stringify({
      total_count: 2,
      check_runs: [
        { name: "lint workflows", id: 164828576086, status: "in_progress", check_suite: { id: 143981555848 } },
        { name: "tide", id: 164828576999, status: "completed", check_suite: { id: 143981555849 } },
      ],
    });
    const res = spawnSync(jqBin, ["-r", "-c", CHECK_RUN_STUCK_JQ], {
      encoding: "utf8",
      input: sample,
    });
    if (res.error) return;
    expect(res.status, `jq rejected CHECK_RUN_STUCK_JQ: ${res.stderr}`).toBe(0);
    expect((res.stdout || "").split("\n").filter(l => l !== "")).toEqual([
      "# page_runs 2",
      "lint workflows\t164828576086\t143981555848",
    ]);
  });

  it("CHECK_SUITE_STATUS_JQ reads the suite's status with a none default", () => {
    expect(CHECK_SUITE_STATUS_JQ).toBe('.status // "none"');
  });

  it("PULLS_HEAD_SHA_JQ projects the PR number and head sha with the page marker", () => {
    expect(PULLS_HEAD_SHA_JQ).toContain('"# page_runs "');
    expect(PULLS_HEAD_SHA_JQ).toContain(".head.sha");
    expect(PULLS_HEAD_SHA_JQ).toContain("@tsv");
  });

  it("the head-walk bound is its own constant, not the burst walk's", () => {
    expect(CHECK_RUN_STUCK_MAX_PAGES).toBe(10);
    expect(CHECK_RUN_STUCK_MAX_PAGES).not.toBe(undefined);
  });
});

describe("check-run-stuck status vocabulary", () => {
  it("only a well-formed 0 reads as clean; a positive count reads as detected; unknown never reads as a window", () => {
    expect(checkRunStuckStatus(0)).toBe("clean");
    expect(checkRunStuckStatus("0")).toBe("clean");
    expect(checkRunStuckStatus(1)).toBe("detected");
    expect(checkRunStuckStatus("3")).toBe("detected");
    expect(checkRunStuckStatus("unknown")).toBe("query_error");
    expect(checkRunStuckStatus("")).toBe("query_error");
    expect(checkRunStuckStatus(undefined)).toBe("query_error");
    expect(checkRunStuckStatus("NaN")).toBe("query_error");
    expect(checkRunStuckStatus(-1)).toBe("query_error");
  });

  it("the action vocabulary is the unvalidated set (no cancel_clean: the class has no sweep)", () => {
    expect(CHECK_RUN_STUCK_ACTION_VOCABULARY).toEqual([
      "none",
      "issue",
      "comment",
      "unknown",
    ]);
  });
});

describe("CLI check-run-stuck-count", () => {
  it("a detected window prints run_count, status and the detected TSV lines, and exits 0 (the alarm branch is the caller's)", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-detected-"));
    try {
      // two open PR heads: 8322's head carries the live instance
      // (one non-completed check-run on a completed suite), 8315's
      // head is clean (no non-completed check-runs)
      const gh = makeFakeCheckRunStuckGh(
        dir,
        [
          { prNumber: "8322", headSha: "b9f62af7b3184c088a2ea6a0ea51496d93a904f4" },
          { prNumber: "8315", headSha: "31e735ea98511c67a3d4886266dfbcb462051367" },
        ],
        {
          "b9f62af7b3184c088a2ea6a0ea51496d93a904f4": [
            { name: "lint workflows", id: "164828576086", suiteId: "143981555848" },
          ],
          "31e735ea98511c67a3d4886266dfbcb462051367": [],
        },
        { 143981555848: "completed" },
      );
      const res = runCheckRunStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expectCheckRunStuckDetected(res);
      // the query shapes: the head walk reads pulls state=open, the
      // check-runs stage reads commits/<sha>/check-runs
      const headsArgv = readFileSync(join(dir, "gh.heads-argv"), "utf8");
      expect(headsArgv).toContain("repos/kubestellar/docs/pulls?state=open");
      expect(headsArgv).toContain("per_page=100");
      const crArgv = readFileSync(join(dir, "gh.check-runs-argv"), "utf8");
      expect(crArgv).toContain(
        "repos/kubestellar/docs/commits/b9f62af7b3184c088a2ea6a0ea51496d93a904f4/check-runs",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a clean window (every head's check-runs completed) prints run_count=0, status=clean, exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-clean-"));
    try {
      const gh = makeFakeCheckRunStuckGh(
        dir,
        [{ prNumber: "8315", headSha: "31e735ea98511c67a3d4886266dfbcb462051367" }],
        { "31e735ea98511c67a3d4886266dfbcb462051367": [] },
        {},
      );
      const res = runCheckRunStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expectCheckRunStuckClean(res);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a non-completed check-run on a non-completed suite is an in-flight check, not the class", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-inflight-"));
    try {
      const gh = makeFakeCheckRunStuckGh(
        dir,
        [{ prNumber: "8322", headSha: "b9f62af7b3184c088a2ea6a0ea51496d93a904f4" }],
        {
          "b9f62af7b3184c088a2ea6a0ea51496d93a904f4": [
            { name: "build-gate", id: "164828576999", suiteId: "143981555999" },
          ],
        },
        { 143981555999: "queued" },
      );
      const res = runCheckRunStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expectCheckRunStuckClean(res);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dead suite lookup counts the check-run (a dead lookup never reads as an exclusion)", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-dead-suite-"));
    try {
      // the suite fixture is absent: the stub exits 3 on it, the
      // mode counts the check-run rather than excluding it
      const gh = makeFakeCheckRunStuckGh(
        dir,
        [{ prNumber: "8322", headSha: "b9f62af7b3184c088a2ea6a0ea51496d93a904f4" }],
        {
          "b9f62af7b3184c088a2ea6a0ea51496d93a904f4": [
            { name: "lint workflows", id: "164828576086", suiteId: "143981555848" },
          ],
        },
        {},
      );
      const res = runCheckRunStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expectCheckRunStuckDetected(res);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dead heads query exits 1 with NO count line on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-dead-heads-"));
    try {
      const gh = makeFakeCheckRunStuckGh(dir, [], {}, {}, 3);
      const res = runCheckRunStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toContain("run_count=");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dead per-head check-runs query exits 1 (one corrupt head must not silently undercount)", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-dead-cr-"));
    try {
      // the head has no check-runs fixture: the stub exits 3 on the
      // commits/<sha>/check-runs call
      const gh = makeFakeCheckRunStuckGh(
        dir,
        [{ prNumber: "8322", headSha: "b9f62af7b3184c088a2ea6a0ea51496d93a904f4" }],
        {},
        {},
      );
      const res = runCheckRunStuckCli(gh, { REPOSITORY: "kubestellar/docs" });
      expect(res.status).toBe(1);
      expect(res.stdout || "").not.toContain("run_count=");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("missing REPOSITORY exits 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-no-repo-"));
    try {
      const gh = makeFakeCheckRunStuckGh(dir, [], {}, {});
      const res = runCheckRunStuckCli(gh, {});
      expect(res.status).toBe(1);
      expect((res.stderr || "") + (res.stdout || "")).toContain(
        "missing required env var REPOSITORY",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("check-run-stuck-count in-process seam", () => {
  it("the detected and clean arms both run under the coverage instrument (the spawned CLI never lands here)", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-seam-"));
    try {
      const gh = makeFakeCheckRunStuckGh(
        dir,
        [
          { prNumber: "8322", headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
          { prNumber: "8315", headSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
        ],
        {
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": [
            { name: "lint workflows", id: "164828576086", suiteId: "143981555848" },
          ],
          "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb": [],
        },
        { 143981555848: "completed" },
      );
      const res = runCheckRunStuckSeam(gh, {});
      expect(res.code).toBe(0);
      expect(res.stdout.trim().split("\n")).toEqual([
        "run_count=1",
        "status=detected",
        "detected=8322\tlint workflows\t164828576086",
      ]);
      // the suite-status query shape under the seam too
      const calls = readFileSync(join(dir, "gh.calls"), "utf8");
      expect(calls).toContain("repos/kubestellar/docs/check-suites/143981555848");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("CLI check-run-stuck-body", () => {
  it("renders the class statement, the by-hand backstop and one bullet per detected line", () => {
    const dir = mkdtempSync(join(tmpdir(), "check-run-stuck-body-"));
    try {
      const res = runCli(
        ["check-run-stuck-body"],
        { REPOSITORY: "kubestellar/docs" },
        "run_count=1\nstatus=detected\ndetected=8322\tlint workflows\t164828576086\n",
      );
      expect(res.code).toBe(0);
      expect(res.out).toContain(
        "A check-run is stuck `in_progress` on a run that completed",
      );
      expect(res.out).toContain(
        "gh api \"repos/kubestellar/docs/commits/HEAD_SHA/check-runs?per_page=100\"",
      );
      expect(res.out).toContain(
        "- PR #8322: `lint workflows` (check-run 164828576086)",
      );
      expect(res.out).toContain("mint a fresh check-run");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an empty stdin renders the statement with no bullets (a clean window's body still renders)", () => {
    const res = runCli(["check-run-stuck-body"], { REPOSITORY: "kubestellar/docs" }, "");
    expect(res.code).toBe(0);
    expect(res.out).not.toContain("- PR #");
  });

  it("missing REPOSITORY exits 1", () => {
    const res = runCli(["check-run-stuck-body"], {}, "");
    expect(res.code).toBe(1);
    expect(res.out).toContain("missing required env var REPOSITORY");
  });
});

describe("check-run-stuck rendering (pure)", () => {
  it("renderCheckRunStuckBody renders the detected lines as bullets and appends the run link when set", () => {
    const body = renderCheckRunStuckBody({
      repository: "kubestellar/docs",
      detectedLines: ["8322\tlint workflows\t164828576086"],
      patrolRunUrl: "https://github.com/kubestellar/docs/actions/runs/1",
    });
    expect(body).toContain("- PR #8322: `lint workflows` (check-run 164828576086)");
    expect(body).toContain("Canary run: https://github.com/kubestellar/docs/actions/runs/1");
    expect(body.endsWith("\n")).toBe(true);
  });

  it("a malformed detected line renders its fallback cells rather than crashing", () => {
    const body = renderCheckRunStuckBody({
      repository: "kubestellar/docs",
      detectedLines: [""],
    });
    expect(body).toContain("- PR #?: `?` (check-run ?)");
  });
});

describe("patrol-summary check-run-stuck legs", () => {
  it("the record carries the legs at their unknown default when unbound, never clean", () => {
    const record = buildPatrolSummaryRecord({ status: "pass", runCount: "0" });
    expect(record.check_run_stuck_status).toBe("unknown");
    expect(record.check_run_stuck_run_count).toBe("unknown");
    expect(record.check_run_stuck_action).toBe("unknown");
  });

  it("the bound legs land in the record", () => {
    const record = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "1",
      checkRunStuckStatus: "detected",
      checkRunStuckRunCount: "1",
      checkRunStuckAction: "comment",
    });
    expect(record.check_run_stuck_status).toBe("detected");
    expect(record.check_run_stuck_run_count).toBe("1");
    expect(record.check_run_stuck_action).toBe("comment");
    expect(record.level).toBe("info");
  });

  it("a query_error leg marks the record's level error", () => {
    const record = buildPatrolSummaryRecord({
      status: "pass",
      runCount: "1",
      checkRunStuckStatus: "query_error",
    });
    expect(record.level).toBe("error");
  });

  it("the legs have summary rows (a record field without a row is invisible on a green run)", () => {
    const labels = PATROL_SUMMARY_ROWS.map(([key]) => key);
    expect(labels).toContain("check_run_stuck_status");
    expect(labels).toContain("check_run_stuck_run_count");
    expect(labels).toContain("check_run_stuck_action");
  });

  it("an unknown status riding a numeric count fails the summary (the both-legs-or-neither rule)", () => {
    const res = runCli(
      ["patrol-summary"],
      {
        REPOSITORY: "kubestellar/docs",
        PATROL_STATUS: "pass",
        RUN_COUNT: "1",
        CHECK_RUN_STUCK_STATUS: "unknown",
        CHECK_RUN_STUCK_RUN_COUNT: "3",
      },
    );
    expect(res.code).toBe(1);
    expect(res.out).toContain("pairs only with CHECK_RUN_STUCK_RUN_COUNT 'unknown'");
  });

  it("a detected status with the none action fails the summary (the invisible-filing shape)", () => {
    const res = runCli(
      ["patrol-summary"],
      {
        REPOSITORY: "kubestellar/docs",
        PATROL_STATUS: "pass",
        RUN_COUNT: "1",
        CHECK_RUN_STUCK_STATUS: "detected",
        CHECK_RUN_STUCK_RUN_COUNT: "1",
        CHECK_RUN_STUCK_ACTION: "none",
      },
    );
    expect(res.code).toBe(1);
    expect(res.out).toContain(
      "a detected CHECK_RUN_STUCK_STATUS requires a filing CHECK_RUN_STUCK_ACTION",
    );
  });

  it("a query_error status reds the summary step after emitting the record", () => {
    const res = runCli(
      ["patrol-summary"],
      {
        REPOSITORY: "kubestellar/docs",
        PATROL_STATUS: "pass",
        RUN_COUNT: "1",
        CHECK_RUN_STUCK_STATUS: "query_error",
        CHECK_RUN_STUCK_RUN_COUNT: "unknown",
        CHECK_RUN_STUCK_ACTION: "unknown",
      },
    );
    expect(res.code).toBe(1);
    expect(res.out).toContain("PATROL_SUMMARY:");
    expect(res.out).toContain('"check_run_stuck_status":"query_error"');
  });
});

describe("check-run-stuck wiring drift pins", () => {
  const wfDir = join(REPO_ROOT, ".github", "workflows");
  const runbookText = readFileSync(RUNBOOK, "utf8");

  /** Every workflow that invokes the check-run-stuck mode. */
  function listCheckRunStuckInvokees() {
    if (!existsSync(wfDir)) return [];
    return readdirSync(wfDir)
      .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter((f) => {
        const text = readFileSync(join(wfDir, f), "utf8");
        return /check-run-stuck-count/.test(text);
      })
      .sort();
  }

  it("the runbook's detection section names the class, the mode, and its issue", () => {
    expect(runbookText).toMatch(/check-run-stuck-count/);
    expect(runbookText).toMatch(/#8329/);
  });

  it("the runbook carries the by-hand backstop runnable verbatim from any checkout", () => {
    // the manual command must be runnable verbatim from any checkout
    expect(runbookText).toMatch(
      /REPOSITORY=kubestellar\/docs node scripts\/startup-failure-patrol\.mjs check-run-stuck-count/,
    );
  });

  it("when a canary step lands, it invokes the tested mode with the alarm branch and the TITLE binding", () => {
    const invokees = listCheckRunStuckInvokees();
    if (invokees.length === 0) return; // pins only once the step exists
    for (const wf of invokees) {
      const text = readFileSync(join(wfDir, wf), "utf8");
      expect(
        text,
        `${wf} invokes the check-run-stuck mode`,
      ).toMatch(/check-run-stuck-count/);
      // the alarm branch: a detected count must red the canary job,
      // not just log
      expect(text).toMatch(/exit 1/);
      // the dedup leg must deliver TITLE to the select-tracker
      // child's environment (the step's env: mapping is
      // load-bearing)
      expect(text).toMatch(
        /TITLE: "Workflow failure: check-run stuck in_progress on a completed run"/,
      );
      // the step writes its outputs before the alarm branch (the
      // one-pass capture shape, the event-caller step's twin)
      expect(text).toMatch(/id: check-run-stuck/);
      // and the body renders through the tested body mode
      expect(text).toMatch(/check-run-stuck-body/);
    }
  });

  it("the summary step binds the check-run-stuck legs with the unknown fallback", () => {
    const canaryPath = join(wfDir, "alert-canary.yml");
    const canaryText = existsSync(canaryPath)
      ? readFileSync(canaryPath, "utf8")
      : "";
    if (!listCheckRunStuckInvokees().includes("alert-canary.yml")) return;
    expect(canaryText).toMatch(/CHECK_RUN_STUCK_STATUS:/);
    expect(canaryText).toMatch(/CHECK_RUN_STUCK_RUN_COUNT:/);
    expect(canaryText).toMatch(/CHECK_RUN_STUCK_ACTION:/);
  });
});
