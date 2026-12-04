#!/usr/bin/env bash
# test_verify-sitemap-routes.sh — regression guard for
# scripts/verify-sitemap-routes.sh.
#
# The production script fetches the live sitemap and spot-checks a bounded
# sample of its /docs URLs for 2xx/3xx, so sitemap/router divergence (the
# kubestellar/docs#7692 class: 52 advertised URLs 404ing on the live site
# with every readiness indicator green) is caught on the site rather than
# in search-console crawl errors. Its exit contract and output shape are
# what a scheduled workflow or an on-call responder relies on.
#
# Test strategy mirrors scripts/test_verify-site-health.sh: a self-contained
# fixture in a temp dir, a stubbed `curl` on PATH so no real network I/O
# happens, and each branch driven through the stub.
#
# Cases:
#   1. ALL-OK        — every sampled URL 2xx/3xx, exit 0, OK line with the
#                      checked count.
#   2. BROKEN-404    — one sampled URL returns 404, exit 1, BROKEN line
#                      naming the URL and status, runbook pointer printed.
#   3. SAMPLE CAP    — a sample size above the cap is clamped to the cap
#                      (bounded runtime), and the probe still passes.
#   4. EMPTY SITEMAP — a sitemap with no /docs URLs fails with a clear
#                      message rather than vacuously passing.
#   5. FETCH FAIL    — curl cannot fetch the sitemap at all, exit 1 with
#                      the "could not fetch" branch.
#   6. CUSTOM URL    — a custom site URL is honored (trailing slash
#                      trimmed) and the sitemap fetched from it.
#   7. SPREAD        — a 25-URL sample of a 223-URL sitemap reaches the
#                      /docs/kubestellar/* family at alphabetical ranks
#                      137-184 (the #7706 rank-domination regression;
#                      the #7692 incident shape).
#   8. DETERMINISM   — two runs with the same sitemap probe the same
#                      sample (reproducible failure reports).
#
# Usage: scripts/test_verify-sitemap-routes.sh
# Exit status: 0 if all assertions pass, 1 otherwise.

set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT_SOURCE="$REPO_ROOT/scripts/verify-sitemap-routes.sh"

if [ ! -f "$SCRIPT_SOURCE" ]; then
  echo "FAIL (setup): script not found at $SCRIPT_SOURCE"
  exit 1
fi

fail_count=0
work_root="$(mktemp -d)"
trap 'rm -rf "$work_root"' EXIT

# Build a fixture: a copy of the script under $dir/scripts/ plus a stubbed
# `curl` under $dir/bin/. The stub serves a synthetic sitemap for the first
# URL it is called with (the sitemap fetch) and a configurable status for
# every later URL (the probes). $sitemap_body may contain newlines.
_make_fixture() {
  local dir="$1"; local sitemap_body="$2"; local probe_status="$3"; local fetch_fail="${4:-0}"
  mkdir -p "$dir/scripts" "$dir/bin"
  cp "$SCRIPT_SOURCE" "$dir/scripts/verify-sitemap-routes.sh"
  chmod +x "$dir/scripts/verify-sitemap-routes.sh"
  cat > "$dir/bin/curl" <<EOF
#!/usr/bin/env bash
# Record argv so cases can grep for the URL that was fetched/probed.
printf '%s\n' "\$*" >> "$dir/bin/curl.log"
if [ "\$*" = "-sS --max-time 20 https://example.test/sitemap.xml" ]; then
  if [ "$fetch_fail" -ne 0 ]; then
    printf 'network error\n' >&2
    exit 7
  fi
  printf '%s\n' '$sitemap_body'
  exit 0
fi
if [ "$fetch_fail" -ne 0 ]; then
  printf 'network error\n' >&2
  exit 7
fi
printf '%s' '$probe_status'
exit 0
EOF
  chmod +x "$dir/bin/curl"
}

# ---------------------------------------------------------------------------
# Case 1: all sampled URLs healthy.
# ---------------------------------------------------------------------------
sitemap_ok='<urlset><url><loc>https://example.test/docs/a</loc></url><url><loc>https://example.test/docs/b</loc></url><url><loc>https://example.test/docs/c</loc></url></urlset>'
case_dir="$work_root/case1"
_make_fixture "$case_dir" "$sitemap_ok" 200
output=$(PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test" 3)
exit_code=$?
if [ "$exit_code" -ne 0 ]; then
  echo "FAIL (all-ok): expected exit=0, got exit=$exit_code. Output: $output"
  fail_count=$((fail_count + 1))
elif ! printf '%s' "$output" | grep -q "OK — all 3 sampled docs URLs"; then
  echo "FAIL (all-ok): expected OK line with checked count. Got: $output"
  fail_count=$((fail_count + 1))
elif ! grep -q "probing 3 of 3" <<< "$output"; then
  echo "FAIL (all-ok): expected probing count line. Got: $output"
  fail_count=$((fail_count + 1))
else
  echo "OK (all-ok)"
fi

# ---------------------------------------------------------------------------
# Case 2: one sampled URL 404s (the #7692 class). Exit 1, BROKEN line with
# the URL and status, runbook pointer.
# ---------------------------------------------------------------------------
case_dir="$work_root/case2"
_make_fixture "$case_dir" "$sitemap_ok" 404
output=$(PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test" 3)
exit_code=$?
if [ "$exit_code" -ne 1 ]; then
  echo "FAIL (broken-404): expected exit=1, got exit=$exit_code. Output: $output"
  fail_count=$((fail_count + 1))
elif ! printf '%s' "$output" | grep -q "BROKEN — .* returned 404"; then
  echo "FAIL (broken-404): expected BROKEN line. Got: $output"
  fail_count=$((fail_count + 1))
elif ! printf '%s' "$output" | grep -q "runbooks/page-render-404s.md"; then
  echo "FAIL (broken-404): expected runbook pointer. Got: $output"
  fail_count=$((fail_count + 1))
elif ! printf '%s' "$output" | grep -q "FAIL — 3 of 3"; then
  echo "FAIL (broken-404): expected FAIL summary. Got: $output"
  fail_count=$((fail_count + 1))
else
  echo "OK (broken-404)"
fi

# ---------------------------------------------------------------------------
# Case 3: sample size above the cap is clamped.
# ---------------------------------------------------------------------------
case_dir="$work_root/case3"
_make_fixture "$case_dir" "$sitemap_ok" 200
output=$(PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test" 500)
exit_code=$?
# Only 3 URLs exist, so the clamp is not directly observable, but the run
# must still succeed and report the true count.
if [ "$exit_code" -ne 0 ]; then
  echo "FAIL (sample-cap): expected exit=0, got exit=$exit_code. Output: $output"
  fail_count=$((fail_count + 1))
else
  echo "OK (sample-cap)"
fi

# ---------------------------------------------------------------------------
# Case 4: sitemap with no /docs URLs must fail loudly, not pass vacuously.
# ---------------------------------------------------------------------------
sitemap_nodocs='<urlset><url><loc>https://example.test/en/leaderboard</loc></url></urlset>'
case_dir="$work_root/case4"
_make_fixture "$case_dir" "$sitemap_nodocs" 200
output=$(PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test" 3)
exit_code=$?
if [ "$exit_code" -ne 1 ]; then
  echo "FAIL (no-docs): expected exit=1, got exit=$exit_code. Output: $output"
  fail_count=$((fail_count + 1))
elif ! printf '%s' "$output" | grep -q "no /docs URLs"; then
  echo "FAIL (no-docs): expected clear failure message. Got: $output"
  fail_count=$((fail_count + 1))
else
  echo "OK (no-docs)"
fi

# ---------------------------------------------------------------------------
# Case 5: sitemap fetch itself fails.
# ---------------------------------------------------------------------------
case_dir="$work_root/case5"
_make_fixture "$case_dir" "$sitemap_ok" 200 1
output=$(PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test" 3)
exit_code=$?
if [ "$exit_code" -ne 1 ]; then
  echo "FAIL (fetch-fail): expected exit=1, got exit=$exit_code. Output: $output"
  fail_count=$((fail_count + 1))
elif ! printf '%s' "$output" | grep -q "could not fetch"; then
  echo "FAIL (fetch-fail): expected fetch-failure diagnostic. Got: $output"
  fail_count=$((fail_count + 1))
else
  echo "OK (fetch-fail)"
fi

# ---------------------------------------------------------------------------
# Case 6: custom URL with trailing slash is trimmed for the sitemap fetch.
# ---------------------------------------------------------------------------
case_dir="$work_root/case6"
_make_fixture "$case_dir" "$sitemap_ok" 200
output=$(PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test/" 3)
exit_code=$?
if grep -q "//sitemap.xml" "$case_dir/bin/curl.log"; then
  echo "FAIL (custom-url): double slash in sitemap fetch. Log: $(cat "$case_dir/bin/curl.log")"
  fail_count=$((fail_count + 1))
elif ! grep -q "https://example.test/sitemap.xml" "$case_dir/bin/curl.log"; then
  echo "FAIL (custom-url): expected sitemap fetch from custom URL. Log: $(cat "$case_dir/bin/curl.log")"
  fail_count=$((fail_count + 1))
elif [ "$exit_code" -ne 0 ]; then
  echo "FAIL (custom-url): expected exit=0, got exit=$exit_code. Output: $output"
  fail_count=$((fail_count + 1))
else
  echo "OK (custom-url)"
fi

# ---------------------------------------------------------------------------
# Case 7: the sample must SPREAD across route families, not stay inside the
# first alphabetical one. The #7692 incident sitemap had all 48 broken
# /docs/kubestellar/* URLs at alphabetical ranks 137-184 of 223; the old
# (last-char + NR) key was rank-dominated over the pre-sorted list, so a
# 25-URL sample never reached them and the probe passed vacuously while
# every incident URL was broken (#7706). Fixture mirrors that shape: 175
# alphabetically-first /docs/a/* URLs plus 48 broken /docs/kubestellar/*
# URLs; the seeded hash sample of 25 must reach the kubestellar family,
# which the stub reports as 404 so the probe fails loudly.
# ---------------------------------------------------------------------------
sitemap_spread='<urlset>'
for i in $(seq 1 175); do
  sitemap_spread+="<url><loc>https://example.test/docs/a/page-$i</loc></url>"
done
for i in $(seq 1 48); do
  sitemap_spread+="<url><loc>https://example.test/docs/kubestellar/broken-$i</loc></url>"
done
sitemap_spread+='</urlset>'
case_dir="$work_root/case7"
_make_fixture "$case_dir" "$sitemap_spread" 404
output=$(PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test" 25)
exit_code=$?
probed_kubestellar=$(grep -c "docs/kubestellar" "$case_dir/bin/curl.log" || true)
if [ "$exit_code" -ne 1 ]; then
  echo "FAIL (spread): expected exit=1 (sampled kubestellar URLs 404), got exit=$exit_code. Output: $output"
  fail_count=$((fail_count + 1))
elif [ "$probed_kubestellar" -lt 1 ]; then
  echo "FAIL (spread): 25-URL sample reached zero /docs/kubestellar/* URLs — sampler is rank-dominated again. Probed: $(grep -v sitemap.xml "$case_dir/bin/curl.log" | head -5)"
  fail_count=$((fail_count + 1))
else
  echo "OK (spread) — sample of 25 included $probed_kubestellar kubestellar-family URL(s)"
fi

# ---------------------------------------------------------------------------
# Case 8: the sample is deterministic — two runs with the same sitemap and
# seed probe exactly the same URLs (a failure report can be re-probed).
# ---------------------------------------------------------------------------
case_dir="$work_root/case8"
_make_fixture "$case_dir" "$sitemap_spread" 200
PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test" 25 > /dev/null 2>&1
cp "$case_dir/bin/curl.log" "$case_dir/bin/curl.log.first"
: > "$case_dir/bin/curl.log"
PATH="$case_dir/bin:/usr/bin:/bin" \
  "$case_dir/scripts/verify-sitemap-routes.sh" "https://example.test" 25 > /dev/null 2>&1
if ! diff -q "$case_dir/bin/curl.log.first" "$case_dir/bin/curl.log" > /dev/null; then
  echo "FAIL (determinism): two runs probed different URL sets. First: $(head -3 "$case_dir/bin/curl.log.first") Second: $(head -3 "$case_dir/bin/curl.log")"
  fail_count=$((fail_count + 1))
else
  echo "OK (determinism)"
fi

if [ "$fail_count" -eq 0 ]; then
  echo "All verify-sitemap-routes.sh tests passed."
  exit 0
else
  echo "$fail_count verify-sitemap-routes.sh test(s) failed."
  exit 1
fi
