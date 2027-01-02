/**
 * The leg-set derivation gate for the docs-side startup-failure
 * patrol's patrol-summary record (issue #8073, the port of the
 * accepted console-kb #4315 gate-proposal ruling - the same
 * drift-gate class as the #8025 mode-registry gate this file sits
 * beside, itself the console-marketplace #1379/#1383 shape).
 *
 * `scripts/startup-failure-patrol.mjs`'s `patrol-summary` mode
 * builds its outcome record from a set of per-window env legs, and
 * every window that lands adds its legs by hand-copying a ~50-line
 * validation block (bind env.<PREFIX>_STATUS /
 * env.<PREFIX>_RUN_COUNT / env.<PREFIX>_ACTION with the
 * unknown-default, validate against the window's status vocabulary,
 * cross-check status<->count coherence, validate the action
 * vocabulary, pass the legs into buildPatrolSummaryRecord). This
 * copy carries the stuck, unvalidated and run-wide legs (ported
 * with #7929/#7930), and nothing derives the record's leg set from
 * anything: the record, the summary table, the PATROL_SUMMARY line
 * and the canary workflow's env map are four lockstep sites per
 * window, none derived from the others.
 *
 * This suite derives the leg set from the record builder (the
 * source of truth for "what the record says") and holds every other
 * site to it in BOTH directions:
 *
 * - Legs <-> buildPatrolSummaryRecord: every window leg the
 *   patrol-summary mode validates must be a parameter the record
 *   builder accepts AND a key the emitted record carries AND a row
 *   PATROL_SUMMARY_ROWS renders - a window that forgets its record
 *   row, or a record key whose env binding was dropped, fails here.
 * - Legs <-> the workflow env map: every patrol leg the mode
 *   validates must be bound in the canary's "Emit canary summary"
 *   step env: map (.github/workflows/alert-canary.yml), and every
 *   patrol-shaped leg bound there must be validated by the mode -
 *   the unwired-sibling shape issue #8067 filed for the event-caller
 *   window while its record legs waited for this repo's workflow
 *   half.
 *
 * The next window landing costs one derivation-verified addition
 * instead of a hand-copied block whose missed arms surface as a
 * follow-up issue a week later.
 *
 * Pure filesystem reads: no network, no GitHub API calls, no
 * workflow changes (the workflow's env map is the ledger being
 * pinned, not the deliverable).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(__dirname, "..", "startup-failure-patrol.mjs");
const LIB = join(__dirname, "startup-failure-patrol.mjs");
const WORKFLOW = join(
  __dirname,
  "..",
  "..",
  ".github",
  "workflows",
  "alert-canary.yml"
);

const script = readFileSync(SCRIPT, "utf8");
const lib = readFileSync(LIB, "utf8");
const workflow = readFileSync(WORKFLOW, "utf8");

/**
 * The patrol-summary mode's case block, sliced from its `case` line
 * to the next `case` line at the same indent (the mode-registry
 * gate's slicing convention).
 */
function patrolSummaryBlock() {
  const start = script.indexOf("    case 'patrol-summary': {");
  if (start === -1) return "";
  const rest = script.slice(start + 1);
  const next = rest.search(/^    case '[a-z0-9-]+': \{$/m);
  return next === -1 ? rest : rest.slice(0, next);
}

/**
 * Derivation 1: the window-leg names the mode validates - every
 * env.<LEG> / requireEnv('<LEG>') read of the shape
 * <PREFIX>_STATUS / <PREFIX>_RUN_COUNT / <PREFIX>_ACTION inside the
 * patrol-summary block, PLUS the per-window validator's call sites
 * (issue #8329's readWindowLegs extraction): a window whose legs ride
 * the shared validator names its prefix in the call's `prefix:`
 * argument, and the three legs the validator reads for it
 * (<PREFIX>_STATUS / <PREFIX>_RUN_COUNT / <PREFIX>_ACTION) are that
 * window's validated set, same as the literal env.<LEG> reads the
 * inline blocks carried.
 */
function validatedLegNames() {
  const block = patrolSummaryBlock();
  const names = new Set();
  for (const match of block.matchAll(
    /\benv\.([A-Z][A-Z0-9_]*(?:_STATUS|_RUN_COUNT|_ACTION))\b/g
  )) {
    names.add(match[1]);
  }
  for (const match of block.matchAll(
    /\brequireEnv\('([A-Z][A-Z0-9_]*(?:_STATUS|_RUN_COUNT|_ACTION))'/g
  )) {
    names.add(match[1]);
  }
  // The extracted per-window validator's call sites (readWindowLegs):
  // each names its leg prefix, which expands to the same three legs.
  for (const match of block.matchAll(/\bprefix: '([A-Z][A-Z0-9_]+)',/g)) {
    names.add(`${match[1]}_STATUS`);
    names.add(`${match[1]}_RUN_COUNT`);
    names.add(`${match[1]}_ACTION`);
  }
  return [...names].sort();
}

/**
 * Derivation 2: the record builder's accepted leg parameters
 * (buildPatrolSummaryRecord's destructured options).
 */
function recordLegParameters() {
  const start = lib.indexOf("export function buildPatrolSummaryRecord(");
  if (start === -1) return [];
  const rest = lib.slice(start);
  const end = rest.indexOf("} = {}) {");
  if (end === -1) return [];
  const head = rest.slice(0, end);
  const params = [];
  for (const match of head.matchAll(/^\s{2}([a-z][A-Za-z0-9]*)[ =,]/gm)) {
    params.push(match[1]);
  }
  return params;
}

/**
 * Derivation 3: the emitted record's keys. Shorthand properties
 * (`status,`) carry no colon, so both the `key:` and the `key,`
 * line shapes count.
 */
function recordKeys() {
  const start = lib.indexOf("export function buildPatrolSummaryRecord(");
  const rest = lib.slice(start);
  const ret = rest.indexOf("return {");
  const end = rest.indexOf("\n  }", ret);
  const body = rest.slice(ret, end);
  const keys = [];
  for (const line of body.split("\n")) {
    const match = line.match(/^\s{4}([a-z_]+)(?::|,\s*$)/);
    if (match) keys.push(match[1]);
  }
  return keys;
}

/** Derivation 4: PATROL_SUMMARY_ROWS' record keys. */
function rowKeys() {
  const start = lib.indexOf("export const PATROL_SUMMARY_ROWS = [");
  if (start === -1) return [];
  const rest = lib.slice(start);
  const end = rest.indexOf("\n]", start);
  const body = rest.slice(0, end);
  const keys = [];
  for (const match of body.matchAll(/\['([a-z_]+)', /g)) {
    keys.push(match[1]);
  }
  return keys;
}

/**
 * Derivation 5: the workflow summary step's env-map leg bindings.
 * The "Emit canary summary" step's env: map binds each leg as
 * `LEGNAME: ${{ ... }}`; the patrol-shaped leg names are exactly
 * the mode's contract names.
 */
function workflowLegBindings() {
  const stepStart = workflow.indexOf("- name: Emit canary summary");
  if (stepStart === -1) return [];
  const rest = workflow.slice(stepStart);
  const nextStep = rest.indexOf("\n      - name: ", 10);
  const block = nextStep === -1 ? rest : rest.slice(0, nextStep);
  const names = [];
  for (const match of block.matchAll(
    /^\s{10}([A-Z][A-Z0-9_]*(?:_STATUS|_RUN_COUNT|_ACTION)):/gm
  )) {
    names.push(match[1]);
  }
  return names.sort();
}

/**
 * The snake_case record keys the legs map to. The per-window legs
 * follow the mode's naming rule (STUCK_RUN_COUNT ->
 * stuck_run_count); the three run-wide legs keep the record's
 * historical names.
 */
const RUN_WIDE_LEG_RECORD_KEYS = {
  PATROL_STATUS: "status",
  RUN_COUNT: "run_count",
  PATROL_ACTION: "action",
};

function envNameToRecordKey(envName) {
  if (RUN_WIDE_LEG_RECORD_KEYS[envName] !== undefined) {
    return RUN_WIDE_LEG_RECORD_KEYS[envName];
  }
  return envName.toLowerCase();
}

const RUN_WIDE_LEG_PARAMETERS = {
  PATROL_STATUS: "status",
  RUN_COUNT: "runCount",
  PATROL_ACTION: "action",
};

function envNameToParameter(envName) {
  if (RUN_WIDE_LEG_PARAMETERS[envName] !== undefined) {
    return RUN_WIDE_LEG_PARAMETERS[envName];
  }
  return envName
    .toLowerCase()
    .split("_")
    .map((part, index) =>
      index === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)
    )
    .join("");
}

describe("patrol-summary leg-set derivation (issue #8073)", () => {
  it("the derivations found the block, the builder and the env map", () => {
    // The regex-rot guard (the mode-registry gate's convention): a
    // failing derivation here fails loudly instead of every pin
    // below quietly vacuously passing on an empty set.
    expect(
      patrolSummaryBlock().length,
      "the patrol-summary case block was not found in scripts/startup-failure-patrol.mjs - the dispatch moved or was split; update patrolSummaryBlock() in the same change"
    ).toBeGreaterThan(0);
    const legs = validatedLegNames();
    expect(
      legs.length,
      "the env-leg derivation found no window legs inside the patrol-summary block - update validatedLegNames() in the same change"
    ).toBeGreaterThan(0);
    const params = recordLegParameters();
    expect(
      params.length,
      "buildPatrolSummaryRecord's parameter list was not found - update recordLegParameters() in the same change"
    ).toBeGreaterThan(0);
    const keys = recordKeys();
    expect(
      keys.length,
      "buildPatrolSummaryRecord's returned record keys were not found - update recordKeys() in the same change"
    ).toBeGreaterThan(0);
    const rows = rowKeys();
    expect(
      rows.length,
      "PATROL_SUMMARY_ROWS was not found or carries no rows - update rowKeys() in the same change"
    ).toBeGreaterThan(0);
    const bound = workflowLegBindings();
    expect(
      bound.length,
      "the canary's 'Emit canary summary' step binds no patrol-shaped legs - update workflowLegBindings() in the same change"
    ).toBeGreaterThan(0);
  });

  it("every env leg the mode validates is a record key the builder emits", () => {
    const keys = recordKeys();
    const missing = validatedLegNames().filter(
      leg => !keys.includes(envNameToRecordKey(leg))
    );
    expect(
      missing,
      `env leg(s) validated by the patrol-summary mode but absent from buildPatrolSummaryRecord's emitted record: ${missing.join(", ")} - add the record key (and its parameter) in the same change that adds the validation block`
    ).toEqual([]);
  });

  it("every env leg the mode validates is a parameter the builder accepts", () => {
    const params = recordLegParameters();
    const missing = validatedLegNames().filter(
      leg => !params.includes(envNameToParameter(leg))
    );
    expect(
      missing,
      `env leg(s) validated by the patrol-summary mode but absent from buildPatrolSummaryRecord's parameter list: ${missing.join(", ")} - the leg would silently ride its unknown default`
    ).toEqual([]);
  });

  it("every env leg the mode validates has a PATROL_SUMMARY_ROWS row", () => {
    const rows = rowKeys();
    const missing = validatedLegNames().filter(
      leg => !rows.includes(envNameToRecordKey(leg))
    );
    expect(
      missing,
      `env leg(s) validated by the patrol-summary mode but absent from PATROL_SUMMARY_ROWS: ${missing.join(", ")} - a record field without a row is invisible in the step-summary table`
    ).toEqual([]);
  });

  it("every record key the builder emits is a row (and no row names a missing key)", () => {
    const keys = recordKeys();
    const rows = rowKeys();
    const unrowed = keys.filter(key => key !== "level" && !rows.includes(key));
    expect(
      unrowed,
      `buildPatrolSummaryRecord emits record key(s) with no PATROL_SUMMARY_ROWS row: ${unrowed.join(", ")}`
    ).toEqual([]);
    const orphanRows = rows.filter(key => !keys.includes(key));
    expect(
      orphanRows,
      `PATROL_SUMMARY_ROWS carries row(s) naming no record key: ${orphanRows.join(", ")} - the table would render undefined`
    ).toEqual([]);
  });

  it("every env leg the mode validates is bound in the canary summary step", () => {
    const bound = workflowLegBindings();
    const missing = validatedLegNames().filter(leg => !bound.includes(leg));
    expect(
      missing,
      `env leg(s) validated by the patrol-summary mode but not bound in the canary's 'Emit canary summary' step: ${missing.join(", ")} - bind each leg (with its || 'unknown' default) in the same change that lands the window`
    ).toEqual([]);
  });

  it("every patrol-shaped leg the canary binds is validated by the mode", () => {
    const legs = validatedLegNames();
    const unvalidated = workflowLegBindings().filter(
      leg => !legs.includes(leg)
    );
    expect(
      unvalidated,
      `the canary's 'Emit canary summary' step binds leg(s) the patrol-summary mode never reads: ${unvalidated.join(", ")} - either the mode lost its validation block or the binding is dead`
    ).toEqual([]);
  });
});
