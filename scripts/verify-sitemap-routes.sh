#!/bin/bash
# Sitemap/router divergence probe for runbooks/page-render-404s.md.
#
# WHY: /api/healthz checks that the content tree is present and every
# nav.yaml parses — it cannot see WHICH routes the router serves. #7692
# shipped 52 sitemap URLs that 404ed on the live site for weeks with every
# readiness indicator green (the sitemap derived routes from file paths
# while the router resolves them through project-id stripping + the nav
# routeMap). This script spot-checks a bounded sample of the sitemap's
# advertised docs URLs against the live site so that divergence class is
# caught on the site, not in search-console crawl errors.
#
# It is the "lightweight production probe" step 3 of #7692, following the
# scripts/verify-site-health.sh pattern (curl + bounded output + exit
# contract), and is safe to run by hand or from a scheduled workflow.
#
# Usage:
#   scripts/verify-sitemap-routes.sh [site-url] [sample-size]
#
#   site-url     defaults to the production site
#   sample-size  how many /docs URLs to spot-check (default 25, capped at
#                200). The sitemap is fetched once and shuffled with a
#                fixed seed so the sample is deterministic across runs.
#
# Exit status: 0 when every sampled URL returns 2xx/3xx, 1 when any returns
# 4xx/5xx or the sitemap itself cannot be fetched.

set -euo pipefail

SITE_URL="${1:-https://kubestellar.io}"
SAMPLE_SIZE="${2:-25}"
MAX_SAMPLE=200
SITEMAP_URL="${SITE_URL%/}/sitemap.xml"

# Bounded, deterministic shuffle seed: reproducible samples make a failure
# report actionable (the same URLs can be re-probed exactly).
SHUFFLE_SEED=7692

if [ "$SAMPLE_SIZE" -gt "$MAX_SAMPLE" ]; then
  SAMPLE_SIZE="$MAX_SAMPLE"
fi

echo "[verify-sitemap-routes] fetching $SITEMAP_URL"

sitemap_xml=""
if ! sitemap_xml=$(curl -sS --max-time 20 "$SITEMAP_URL" 2>&1); then
  echo "[verify-sitemap-routes] FAIL — could not fetch $SITEMAP_URL"
  echo "$sitemap_xml"
  exit 1
fi

# Extract /docs URLs (the family whose divergence #7692 was about; the
# marketing/leaderboard URLs are static lists already covered elsewhere).
docs_urls=$(printf '%s' "$sitemap_xml" \
  | grep -o '<loc>[^<]*</loc>' \
  | sed -e 's/^<loc>//' -e 's|</loc>$||' \
  | { grep '/docs' || true; } \
  | sort -u)

total_urls=$(printf '%s\n' "$docs_urls" | grep -c . || true)
if [ "$total_urls" -eq 0 ]; then
  echo "[verify-sitemap-routes] FAIL — sitemap contains no /docs URLs"
  exit 1
fi

# Deterministic sample: rank the URLs by a seeded hash of the FULL URL so
# run-to-run comparisons are stable while coverage spreads across route
# families. The key must depend on the whole URL, not rank: the previous
# (last-character + line-rank) key was dominated by NR over an
# alphabetically pre-sorted list, so a 25-URL sample never left the first
# alphabetical family and missed the /docs/kubestellar/* URLs this probe
# exists to catch (kubestellar/docs#7706). cksum hashes the whole URL; the
# leading hash+length pair sorts first so the URL text itself never drives
# ordering (which would re-introduce alphabetical rank).
sample=$(printf '%s\n' "$docs_urls" \
  | while IFS= read -r url; do
      printf '%s %s\n' "$(printf '%s' "$url" | cksum)" "$url"
    done \
  | awk -v seed="$SHUFFLE_SEED" '{hash = ($1 + seed) % 1000000; sub(/^[^ ]+ [^ ]+ /, ""); printf "%d %s\n", hash, $0}' \
  | sort -n -k1,1 \
  | cut -d' ' -f2- \
  | awk -v n="$SAMPLE_SIZE" 'NR <= n')

sample_count=$(printf '%s\n' "$sample" | grep -c . || true)
echo "[verify-sitemap-routes] probing $sample_count of $total_urls docs URLs"

failed=0
checked=0
while IFS= read -r url; do
  [ -z "$url" ] && continue
  status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$url" || echo 000)
  checked=$((checked + 1))
  case "$status" in
    2*|3*)
      ;;
    *)
      echo "[verify-sitemap-routes] BROKEN — $url returned $status"
      failed=$((failed + 1))
      ;;
  esac
done <<< "$sample"

if [ "$failed" -gt 0 ]; then
  echo "[verify-sitemap-routes] FAIL — $failed of $checked sampled docs URLs are broken"
  echo "See runbooks/page-render-404s.md for the sitemap/router divergence triage steps."
  exit 1
fi

echo "[verify-sitemap-routes] OK — all $checked sampled docs URLs returned 2xx/3xx"
