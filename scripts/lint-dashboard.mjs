#!/usr/bin/env node
/**
 * Dashboard/alert-rule lint: validates that the static observability
 * artifacts in cluster-objects/ (dashboard.json, alerts.yaml) are
 * well-formed and only reference metric names that actually exist in
 * src/lib/metrics.ts. This catches drift (renamed/removed metrics,
 * malformed JSON/YAML) at PR time, before anyone tries to import the
 * dashboard or apply the PrometheusRule.
 *
 * No network calls, no external services - pure static-file checks.
 *
 * The classification logic lives in scripts/lint-dashboard-helpers.mjs so
 * it can be unit-tested independently of disk I/O. This runner just wires
 * files to the helpers and prints results.
 *
 * CI observability (issue #8009): the runner emits one bounded
 * `DASHBOARD_LINT_SUMMARY {...}` JSON line on stdout on every exit path
 * (pass and fail, ahead of process.exit - the record-first contract the
 * patrol-summary mode carries), and appends a short Markdown table to
 * $GITHUB_STEP_SUMMARY when that variable is set. Same convention as
 * scripts/jscpd-ratchet.mjs (JSCPD_RATCHET_SUMMARY) and
 * scripts/generate-acmm-history.mjs (ACMM_HISTORY_SUMMARY): a green run
 * is distinguishable from a skipped one without opening the raw step
 * log, and the validated-surface counts (panels/targets/alert rules/
 * declared metrics) make a silently-dropped artifact visible as a count
 * change in the record itself.
 */
import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"
import { load as loadYaml } from "js-yaml"
import {
  extractDeclaredMetrics,
  buildKnownMetricPattern,
  validateDashboard,
  validateAlerts,
  buildLintSummaryRecord,
  renderSummaryMarkdown,
} from "./lint-dashboard-helpers.mjs"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, "..")
const dashboardPath = path.join(repoRoot, "cluster-objects/dashboard.json")
const alertsPath = path.join(repoRoot, "cluster-objects/alerts.yaml")
const metricsSourcePath = path.join(repoRoot, "src/lib/metrics.ts")

let failed = false
let errorCount = 0
let parseError = false
let panelCount = 0
let targetCount = 0
let alertRuleCount = 0

function fail(message) {
  console.error(`✖ ${message}`)
  failed = true
  errorCount++
}

function ok(message) {
  console.log(`✓ ${message}`)
}

// Known metric names, derived from the `name:` fields declared in
// src/lib/metrics.ts. Histogram metrics also expose an implicit
// `_bucket`/`_sum`/`_count` suffix family in PromQL.
const metricsSource = fs.readFileSync(metricsSourcePath, "utf8")
const declaredMetrics = extractDeclaredMetrics(metricsSource)
if (declaredMetrics.length === 0) {
  fail(`No metric names found in ${path.relative(repoRoot, metricsSourcePath)}`)
}

const knownMetricPattern = buildKnownMetricPattern(declaredMetrics)

// --- dashboard.json ---
try {
  const raw = fs.readFileSync(dashboardPath, "utf8")
  const dashboard = JSON.parse(raw)
  ok(`${path.relative(repoRoot, dashboardPath)} is valid JSON`)
  panelCount = Array.isArray(dashboard?.panels) ? dashboard.panels.length : 0
  targetCount = Array.isArray(dashboard?.panels)
    ? dashboard.panels.reduce(
        (n, panel) => n + (Array.isArray(panel?.targets) ? panel.targets.length : 0),
        0,
      )
    : 0

  const { errors } = validateDashboard(dashboard, knownMetricPattern, declaredMetrics)
  for (const err of errors) fail(err)
} catch (err) {
  fail(`Failed to parse ${path.relative(repoRoot, dashboardPath)}: ${err.message}`)
  parseError = true
}

// --- alerts.yaml ---
try {
  const raw = fs.readFileSync(alertsPath, "utf8")
  const doc = loadYaml(raw)
  ok(`${path.relative(repoRoot, alertsPath)} is valid YAML`)
  alertRuleCount = Array.isArray(doc?.spec?.groups)
    ? doc.spec.groups.reduce(
        (n, group) => n + (Array.isArray(group?.rules) ? group.rules.length : 0),
        0,
      )
    : 0

  const { errors } = validateAlerts(doc, knownMetricPattern, declaredMetrics)
  for (const err of errors) fail(err)
} catch (err) {
  fail(`Failed to parse ${path.relative(repoRoot, alertsPath)}: ${err.message}`)
  parseError = true
}

// The CI-observability record: emitted on every exit path, ahead of
// the exit itself, so a failing run still leaves its record behind
// (the record-first contract). The counts ride the record on a red run
// too. A step-summary append failure must not fail the lint - the
// summary is observability, never a gate (the MDX compile sweep's
// try/catch shape).
const summary = buildLintSummaryRecord({
  panels: panelCount,
  targets: targetCount,
  alertRules: alertRuleCount,
  declaredMetrics: declaredMetrics.length,
  errors: errorCount,
  parseError,
})
console.log(`DASHBOARD_LINT_SUMMARY ${JSON.stringify(summary)}`)
if (process.env.GITHUB_STEP_SUMMARY) {
  try {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderSummaryMarkdown(summary))
  } catch {
    // Read-only filesystem in a fork run: the stdout line above is
    // still the record.
  }
}

if (failed) {
  console.error("\nDashboard/alert lint failed.")
  process.exit(1)
}
console.log("\nDashboard/alert lint passed.")
