/**
 * Pure helpers extracted from scripts/lint-dashboard.mjs so the classification
 * logic (metric-name extraction, PromQL expression validation, dashboard/alert
 * shape checks) can be unit-tested independently of the runner's disk I/O.
 *
 * Everything here is a pure function of its inputs. The runner reads files
 * and js-yaml-parses alerts.yaml, then hands the parsed objects to these
 * helpers. See scripts/lint-dashboard-helpers.test.mjs for the contract.
 *
 * The CI-observability record builders (buildLintSummaryRecord +
 * renderSummaryMarkdown, issue #8009) live here too, following the
 * buildSummaryRecord/renderSummaryMarkdown pair scripts/jscpd-ratchet-helpers.mjs
 * and scripts/lib/acmm-history-summary.mjs established: the record shape is
 * pinned by unit test independently of the runner's reads.
 */

/**
 * Extract declared metric names from the source of src/lib/metrics.ts.
 * Matches `name: "<lower_snake>"` entries. Returns an array (may be empty).
 */
export function extractDeclaredMetrics(metricsSource) {
  return [...metricsSource.matchAll(/name:\s*"([a-z0-9_]+)"/g)].map((m) => m[1]);
}

/**
 * Build a RegExp that matches any of the declared metric names, allowing
 * the implicit PromQL histogram suffixes `_bucket`, `_sum`, `_count`.
 * Returns null when no metric names are declared (caller must treat that as
 * an error separately - matching the runner's `No metric names found` fail).
 */
export function buildKnownMetricPattern(declaredMetrics) {
  if (!declaredMetrics || declaredMetrics.length === 0) return null;
  return new RegExp(
    "\\b(" +
      declaredMetrics.map((name) => `${name}(_bucket|_sum|_count)?`).join("|") +
      ")\\b"
  );
}

/**
 * Return true iff `expr` mentions at least one known metric name.
 * A null pattern (no metrics declared) always returns false.
 */
export function exprReferencesKnownMetric(expr, knownPattern) {
  if (!knownPattern) return false;
  return knownPattern.test(expr);
}

/**
 * Validate a parsed dashboard.json object. Returns { errors: string[] } -
 * empty array means the dashboard is well-formed.
 *
 * Rules (mirror the runner exactly):
 *   - dashboard.panels must be a non-empty array.
 *   - Each panel.targets[].expr must be a non-empty string.
 *   - Each expr must reference at least one known metric.
 *
 * `declaredMetrics` is used only to format the "known metrics" list in the
 * error message, matching the runner's message shape.
 */
export function validateDashboard(dashboard, knownPattern, declaredMetrics = []) {
  const errors = [];
  const panels = Array.isArray(dashboard?.panels) ? dashboard.panels : [];
  if (panels.length === 0) {
    errors.push("dashboard.json has no panels");
  }
  for (const panel of panels) {
    const label = panel.title ?? panel.id;
    const targets = Array.isArray(panel.targets) ? panel.targets : [];
    for (const target of targets) {
      if (typeof target.expr !== "string" || target.expr.length === 0) {
        errors.push(`Panel "${label}" has an empty/missing target.expr`);
        continue;
      }
      if (!exprReferencesKnownMetric(target.expr, knownPattern)) {
        errors.push(
          `Panel "${label}" expr does not reference any known metric from metrics.ts (${declaredMetrics.join(", ")})`
        );
      }
    }
  }
  return { errors };
}

/**
 * Validate a parsed alerts.yaml document. Returns { errors: string[] }.
 *
 * Rules (mirror the runner exactly):
 *   - doc.spec.groups must be a non-empty array.
 *   - Each group.rules must be a non-empty array.
 *   - Each rule.expr must be a non-empty string.
 *   - Each rule.expr must reference at least one known metric.
 *   - Each rule.annotations.summary must be present (truthy).
 */
export function validateAlerts(doc, knownPattern, declaredMetrics = []) {
  const errors = [];
  const groups = doc?.spec?.groups;
  if (!Array.isArray(groups) || groups.length === 0) {
    errors.push("alerts.yaml has no spec.groups");
    return { errors };
  }
  for (const group of groups) {
    const rules = Array.isArray(group.rules) ? group.rules : [];
    if (rules.length === 0) {
      errors.push(`Group "${group.name}" has no rules`);
    }
    for (const rule of rules) {
      if (typeof rule.expr !== "string" || rule.expr.length === 0) {
        errors.push(`Alert "${rule.alert}" has an empty/missing expr`);
        continue;
      }
      if (!exprReferencesKnownMetric(rule.expr, knownPattern)) {
        errors.push(
          `Alert "${rule.alert}" expr does not reference any known metric from metrics.ts (${declaredMetrics.join(", ")})`
        );
      }
      if (!rule.annotations?.summary) {
        errors.push(`Alert "${rule.alert}" is missing an annotations.summary`);
      }
    }
  }
  return { errors };
}

/**
 * The closed status vocabulary for the dashboard-lint CI-observability
 * record, one value per runner outcome (issue #8009):
 *   - "pass":  every check passed (the runner exits 0).
 *   - "fail":  at least one check failed (the runner exits 1).
 *   - "parse_error": a file the runner reads could not be parsed at all
 *                  (JSON.parse or the YAML load threw; the runner exits 1).
 *                  Kept disjoint from "fail" so a malformed artifact is
 *                  distinguishable at a glance from a shape/metric check
 *                  failure, the same way jscpd's "regression" is kept
 *                  disjoint from a jscpd crash.
 */
export const DASHBOARD_LINT_STATUSES = ["pass", "fail", "parse_error"];

/**
 * Build the fixed-shape CI-observability summary record for one
 * dashboard-lint run (issue #8009): one bounded `DASHBOARD_LINT_SUMMARY
 * {...}` JSON line on stdout plus a short Markdown block appended to
 * $GITHUB_STEP_SUMMARY by the runner, so the dashboard-lint CI job has
 * a machine-readable verdict and a Summary-tab table instead of only
 * free-text ✓/✖ lines (the same gap class #7724 closed for
 * duplication-check and #6855 for typecheck).
 *
 * Field discipline (the same cardinality rules the sibling summaries
 * carry): every field is a number or a value from the closed status
 * vocabulary above - no panel titles, alert names, error strings, or
 * file paths. The counts are the drift signal: a silently-dropped
 * panel, rule, or declared metric changes a count before the next
 * #6891-class dashboard drift incident can recur unnoticed.
 *
 * @param {object} counts
 * @param {number} counts.panels - panels in dashboard.json (0 when the
 *   file could not be parsed).
 * @param {number} counts.targets - PromQL targets across those panels
 *   (the expressions actually validated against the known-metric list).
 * @param {number} counts.alertRules - rules across alerts.yaml's groups
 *   (0 when the file could not be parsed).
 * @param {number} counts.declaredMetrics - metric names declared in
 *   src/lib/metrics.ts (the allow-list everything else is checked
 *   against).
 * @param {number} counts.errors - total ✓→✖ failures recorded this run
 *   (classification errors plus parse errors).
 * @param {boolean} counts.parseError - true when a read file could not
 *   be parsed at all.
 * @returns {{
 *   event: string,
 *   success: boolean,
 *   status: string,
 *   panels: number,
 *   targets: number,
 *   alert_rules: number,
 *   metrics: number,
 *   errors: number
 * }} summary - `success` mirrors the runner's exit code (false iff the
 *   run recorded any error); the record reports the outcome, it never
 *   changes it.
 */
export function buildLintSummaryRecord({
  panels,
  targets,
  alertRules,
  declaredMetrics,
  errors,
  parseError = false,
}) {
  return {
    event: "dashboard_lint_summary",
    success: errors === 0,
    status:
      errors === 0 ? "pass" : parseError ? "parse_error" : "fail",
    panels,
    targets,
    alert_rules: alertRules,
    metrics: declaredMetrics,
    errors,
  };
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the summary record; the runner only
 * decides whether to call it based on env presence (and a failed
 * append must never fail the lint - the MDX compile sweep's try/catch
 * shape).
 *
 * @param {ReturnType<typeof buildLintSummaryRecord>} summary
 * @returns {string} markdown
 */
export function renderSummaryMarkdown(summary) {
  const status =
    summary.status === "pass"
      ? "✅ pass"
      : summary.status === "parse_error"
        ? "💥 parse_error"
        : "❌ fail";
  return [
    "### Dashboard / Alert-Rule Lint",
    "",
    `**Status:** ${status}`,
    "",
    "| Panels | Targets | Alert rules | Declared metrics | Errors |",
    "|---|---|---|---|---|",
    `| ${summary.panels} | ${summary.targets} | ${summary.alert_rules} | ${summary.metrics} | ${summary.errors} |`,
    "",
  ].join("\n");
}
