# Runbook: The GA4 Site Monitor (client-side failure outcomes)

## Scope

Applies to the docs site's GA4 property (measurement ID `G-PXWNVQ8D1T`,
`src/components/GoogleAnalytics.tsx`) and the monitor that reads it
back: `scripts/ga4-site-monitor.mjs` (script half,
[#8226](https://github.com/kubestellar/docs/issues/8226)) and the
scheduled workflow that runs it (`.github/workflows/ga4-site-monitor.yml`,
the workflow half on that issue's folded spec).

The property is the site's only signal that reaches real user sessions:
the docs site is a static Netlify deploy with no server-side request
log, no error tracker, and a `/api/healthz` that checks content
presence, not whether any page's client-side dependencies actually work
in a browser. Every failure an end user hits that the site itself
survives — a blocked registry fetch, a rejected form POST, an install
funnel degrading to its manual arm — lands in GA4 as a bounded outcome
label and nowhere else.

The monitor watches the three outcome-bearing events:

| Event                       | Failure outcomes   | What a burst means                                                              |
| --------------------------- | ------------------ | ------------------------------------------------------------------------------- |
| `marketplace_registry_load` | `error`, `timeout` | the marketplace section failing wholesale for visitors (the #8223 CSP instance) |
| `marketplace_install`       | `manual_fallback`  | the one-click install degrading to the manual link                              |
| `contact_form_submit`       | `error`            | contact form submissions failing (Netlify POST rejected)                        |

The full event set the site emits (22 names, 33 call sites) is wider
than the watch list; an event joins the watch list when its emitter
lands a bounded failure outcome and a row here in the same change.

## Current Status

**Script half landed; workflow half waiting on the owner's credentials.**
The query/aggregation/threshold/rendering logic lives in
`scripts/lib/ga4-site-monitor.mjs` (pure functions, tested by
`scripts/lib/ga4-site-monitor.test.mjs` in the Vitest suite at the
repo's scripts/lib coverage floor) with the auth and process plumbing
in the thin CLI `scripts/ga4-site-monitor.mjs` (the lib-plus-CLI
convention `scripts/startup-failure-patrol.mjs` established). The
scheduled workflow and the repository secrets it needs
(`GA4_SERVICE_ACCOUNT_KEY` with `analytics.readonly` on the property,
`GA4_PROPERTY_ID`) are the folded spec plus owner step on
[#8226](https://github.com/kubestellar/docs/issues/8226): no agent lane
can create the Google service account or add the secrets.

Until the workflow half lands, the manual detection command in the next
section is the only way to run the monitor.

## Detecting a Failure Manually

```bash
# Requires GA4_SERVICE_ACCOUNT_KEY (service-account JSON, analytics.readonly
# on the property) and GA4_PROPERTY_ID (the numeric property ID) in env.
node scripts/ga4-site-monitor.mjs query --lookback-days 7
```

Prints the per-event verdicts as JSON and the bounded
`GA4_SITE_MONITOR_SUMMARY:` record line. Exit codes: 0 = window
evaluated (detected or clean), 1 = query error (a dead query never
reads as a clean window), 2 = credentials missing.

## The custom-dimension caveat

The outcome split rides `customEvent:outcome`, which GA4 serves only
when the property has `outcome` (and `status`, for
`contact_form_submit`) registered as custom dimensions — a GA4-admin UI
step under Admin → Custom definitions. Nothing in this repository can
verify registration status; the console repository hit the same class
with `http_status` (kubestellar/console#26412). The monitor is designed
for it: the primary query is `eventName` + `eventCount` (always
queryable), the outcome split degrades to the event-level count when
the dimension is unregistered, and the record's `splits` leg names
which basis decided (`available` / `unavailable` per event). If the
split reads `unavailable`, registering the dimension upgrades the
monitor's resolution without any code change.

## Triage

1. **A CSP/config break (the #8223 class).** One surface fails for
   every visitor while the site stays green. Check
   `next.config.ts`'s `connect-src` against the origins the failing
   surface fetches: the marketplace registry (`raw.githubusercontent.com`),
   the contact form (`self`, Netlify forms), the search API (`self`).
   The GA4 signal is a near-100% failure-outcome rate on one event.
2. **A backend down.** The failing surface's upstream is unavailable
   (the registry's raw GitHub origin, Netlify forms). The GA4 signal is
   a failure burst across all outcomes with a clean start boundary.
3. **An emitter regression.** The event itself disappears or its
   outcome labels change: check the emitter file (the table above links
   each event to its source) and the Vitest suite that pins its bounded
   labels. A renamed outcome label reads as `split: "available"` with a
   zero failure count on the old label — the watch list's
   `failureOutcomes` sets and the emitters move together by
   construction, so a mismatch here means one side landed alone.

## Filing and dedup

The `file` mode (or the workflow's filing step) searches for the open
issue titled `[GA4-Site] docs site client-side failure outcomes
detected`, comments on it when one exists, and creates it labeled
`ga4-site,bug` when none does. The title is the dedup key — it is
pinned by the test suite so a refactor cannot silently change it and
file a duplicate per run. A clean window comments the all-clear on the
open tracker; closing stays a human act.

## The record

Every run (manual or scheduled) emits one grep-able line:

```text
GA4_SITE_MONITOR_SUMMARY: {"lookback_days":"1","status":"clean","detected_events":"","action":"none","splits":"..."}
```

- `status`: `clean` / `detected` / `query_error` — a dead query never
  reads as clean (exit 1 carries it).
- `action`: `issue` / `comment` / `clean_window` / `none` / `unknown` —
  absent reads `unknown`, never `none` (an unmeasured arm is not a
  measured did-nothing).
- `splits`: per-event `available` / `unavailable`, naming the basis the
  verdict used.

## Applying the workflow half (for a workflows-capable lane)

The exact YAML lives on
[#8226](https://github.com/kubestellar/docs/issues/8226)'s "The
workflow half" section; this runbook and that spec move together (the
both-directions pattern every sibling monitor's runbook carries). The
workflow is a daily cron that checks out the repository, runs
`node scripts/ga4-site-monitor.mjs query` with the two secrets, and
runs the `file` mode on the result. It cannot land until the owner adds
the secrets; the runbook's Current Status flips in the same change.
