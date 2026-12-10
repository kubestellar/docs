# scanner session: docs #7829 / PR #7870 (gh-aw v1.4.8 recompile re-land)

Date: 2026-12-09 (~19:05-19:30Z). Repo rotation: docs (kick's two
actionable issues both live there; primary console had no scanner-lane
merge-eligible work this cycle).

## Fix-before-new check

- docs #7829 (Option A recompile): PR #7868 was closed as superseded by
  the merged #7863 v1.4.0 pin, with a close note naming the re-land
  recipe (start from v1.4.0 state; update aw-lock-body-hash-wiring test
  in the same change). Claimed it per the kick and implemented.
- docs #7856 (patrol tracker-of-record handoff): only remaining
  Done-when was the patrol's first cron fire (2026-12-10 08:13 UTC),
  which the cron owns. Verified both halves on main via merged #7857
  (runbook + workflow id 447134489 active) and closed the issue
  (verdict=complete).

## The re-land (PR #7870)

Cherry-picked 8d9bc25f04 (#7868's head commit) onto current main, then:

1. Folded the changelog.d fragment via assemble-changelog.mjs (#7868's
   second red unit-test case).
2. Rewrote the runtime-import premise case in
   aw-lock-body-hash-wiring.test.ts to accept both compiler shapes:
   the v1.0.1 `{{#runtime-import ...}}` directive (link-checker, still
   v1.0.1) and the v1.4.8 `author_file` entry inside GH_AW_PROMPT_CONFIG
   (the five recompiled locks). Verified every md/lock pair matches one
   shape on the real tree before pushing.
3. Fixed stale v1.0.1 header comments in the drift test.

## First CI round (escape lesson)

ESLint failed on `\"` inside a template literal (no-useless-escape,
120:21/120:24): a double quote needs no escaping in backticks. But the
needle needs backslash-quote bytes (`\":\"`) because that is literally
what sits in the YAML lock files. The correct form in a template
literal is `\\":\\"` - `\\` is a necessary escape (one backslash)
followed by a raw quote. Pushed as 82670ec0; verified the produced
string still matches all six locks by value before pushing.

## Other work this session

- mcp #1529 (ratchet floors): the total-floor half was wrong at
  creation - all four cited main runs measure 98.8%, never 98.9. Only
  pkg/deploy/mcp (98.6 -> 98.7) was stale. Pushed 4f55169 reverting the
  total to 98.8; build went green. Correction posted on issue #1528.
- console #25613: build-gate green but merge refused (not in governor
  merge-eligible list). #25610 green, awaiting prow lgtm after the
  approved label. #25612 merged by tide earlier in the window.
