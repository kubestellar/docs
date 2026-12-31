/**
 * GitHub REST API fetch helpers extracted from
 * scripts/generate-contributor-profiles.mjs so the pagination/label logic
 * can be reused and unit-tested independently of the network calls made by
 * the runner.
 *
 * `fetchAllPages` is the single owner of the "walk pages until short/empty"
 * loop; scripts/add-repo-breakdown.mjs and scripts/generate-contributor-
 * profiles.mjs each used to hand-roll their own untested copy of it (see
 * scripts/lib/leaderboard-fetch.mjs for the date-chunked variant used by
 * the leaderboard generator, which wraps this same contract).
 *
 * See scripts/lib/github-fetch.test.mjs for the contract these functions
 * must uphold.
 */

export const API_BASE = "https://api.github.com";
/** Items per page for REST API pagination */
export const REST_PER_PAGE = 100;
/** Maximum pages to fetch per repo */
export const REST_MAX_PAGES = 100;
/** Delay between REST API pages (ms) */
export const REST_PAGE_DELAY_MS = 100;

/**
 * Repos scanned by the leaderboard/contributor-profile generator scripts.
 * Single source of truth so add-repo-breakdown.mjs, generate-leaderboard.mjs
 * and generate-contributor-profiles.mjs can't drift from each other when a
 * repo is added or removed.
 */
export const TRACKED_REPOS = [
  "kubestellar/console",
  "kubestellar/console-marketplace",
  "kubestellar/console-kb",
  "kubestellar/docs",
];

// ── Label classification ──────────────────────────────────────────────
const BUG_LABELS = new Set(["bug", "kind/bug", "type/bug"]);
const FEATURE_LABELS = new Set([
  "enhancement",
  "feature",
  "kind/feature",
  "type/feature",
]);

/** Classify an issue as "bug", "feature", or "other" based on its labels. */
export function classifyIssueLabels(labels) {
  for (const label of labels) {
    if (BUG_LABELS.has(label.name)) return "bug";
    if (FEATURE_LABELS.has(label.name)) return "feature";
  }
  return "other";
}

/**
 * Read GITHUB_TOKEN from the environment and return the default REST
 * request headers, exiting the process with the shared usage error when
 * the token is missing. Both scripts/add-repo-breakdown.mjs and
 * scripts/generate-contributor-profiles.mjs ran this identical guard at
 * module top level; it lives here once so the jscpd ratchet stays clean.
 */
export function requireGitHubTokenHeaders(env = process.env) {
  const token = env.GITHUB_TOKEN;
  if (!token) {
    console.error("Error: GITHUB_TOKEN environment variable is required");
    process.exit(1);
  }
  return buildDefaultHeaders(token);
}

/** Build the default GitHub REST API request headers for the given token. */
export function buildDefaultHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Perform a GitHub REST API GET request, throwing on non-2xx responses. */
export async function ghFetch(url, headers) {
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub API ${res.status}: ${url}\n${body.slice(0, 200)}`);
  }
  return res.json();
}

/**
 * HTTP status codes worth one transparent retry before failing the whole
 * walk. 5xx are GitHub's transient server errors: a 4-page fetch of 100
 * issue/PR pages dies at page 101 on a single 502 today (run 47596871367,
 * #7755) because the caller gets no partial data and no second attempt.
 * 429/403 are rate-limit shapes whose `Retry-After` header is honored, so
 * they also recover without operator action. 4xx authentication/scope
 * errors are NOT retried: no delay makes them succeed.
 */
export const RETRYABLE_STATUS = new Set([403, 429, 500, 502, 503, 504]);
/** Attempts per page (1 try + 2 retries) before surfacing the error. */
export const REST_PAGE_MAX_ATTEMPTS = 3;
/** Base delay for the exponential backoff between attempts (ms). */
export const REST_RETRY_BASE_DELAY_MS = 1000;
/**
 * Response-header quota floor: once `x-ratelimit-remaining` drops to or
 * below this, the walk aborts with the spent-quota error class instead of
 * asking for more pages. A rate-limited 403/429 carries `remaining: 0`, so
 * this mainly catches the walk that enters the window with a nearly spent
 * quota (the leaderboard step, or anything else sharing the PAT, burned it
 * earlier in the hour) and would otherwise die mid-walk three retries at a
 * time (run 49916711420, issue #8041: the walk died at page 48 of
 * kubestellar/console after burning every retry against a spent quota).
 */
export const REST_RATE_LIMIT_FLOOR = 1;
/** Error marker included in the message thrown when the quota floor trips. */
export const RATE_LIMIT_EXHAUSTED_MARKER =
  "GitHub API rate limit exhausted for this token (x-ratelimit-remaining";

/** Follow GitHub's next links, including cursor-based pagination for large datasets. */
export async function fetchLinkedPages(
  url,
  headers,
  {
    delayMs = REST_PAGE_DELAY_MS,
    maxAttempts = REST_PAGE_MAX_ATTEMPTS,
    retryBaseDelayMs = REST_RETRY_BASE_DELAY_MS,
    rateLimitFloor = REST_RATE_LIMIT_FLOOR,
  } = {}
) {
  const allItems = [];
  while (url) {
    let res;
    let networkError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      networkError = null;
      try {
        res = await fetch(url, { headers });
      } catch (err) {
        // Network-level failure: the request never produced a response
        // (UND_ERR_SOCKET "other side closed", ECONNRESET, EAI_AGAIN,
        // TLS renegotiation drops). Same transient class as a 5xx, so
        // it rides the same attempt budget and backoff instead of
        // killing the whole walk: the contributor-profile step died
        // mid-walk on a single socket close (run 52884082727, issue
        // #8304: "Fatal error: Error: Failed to fetch kubestellar/
        // console: fetch failed" / UND_ERR_SOCKET after 164s of pages).
        networkError = err;
        if (attempt === maxAttempts) break;
        await delay(retryBaseDelayMs * 2 ** (attempt - 1));
        continue;
      }
      if (res.ok || !RETRYABLE_STATUS.has(res.status)) break;
      if (attempt === maxAttempts) break;
      // Honor the server's own Retry-After when present (seconds), else
      // exponential backoff: base * 2^(attempt-1).
      const retryAfter = Number(res.headers.get("retry-after"));
      const waitMs =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : retryBaseDelayMs * 2 ** (attempt - 1);
      await delay(waitMs);
    }
    if (networkError !== null) {
      throw new Error(
        `GitHub API network failure after ${maxAttempts} attempts: ${url}\n` +
          `${networkError.message ?? networkError}`
      );
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GitHub API ${res.status}: ${url}\n${body.slice(0, 200)}`);
    }
    allItems.push(...await res.json());
    const next = res.headers.get("link")?.split(",").find((link) => /;\s*rel="next"/.test(link));
    url = next?.match(/<([^>]+)>/)?.[1];
    if (url) {
      // Quota floor: stop before requesting the next page when the response
      // headers say the token is out of requests. Retrying a spent quota
      // cannot succeed until the window resets, so the walk aborts with the
      // documented spent-quota class (see the runbook's "Fetch-PAT quota
      // exhaustion") instead of burning maxAttempts per remaining page.
      // The header must be PRESENT and numeric: `Number(null)` is 0 (not
      // NaN), so a null `headers.get` (absent header, the mocked-walk and
      // proxy-stripped shapes) would otherwise read as a spent quota.
      const remainingHeader = res.headers.get("x-ratelimit-remaining");
      const remaining =
        remainingHeader === null || remainingHeader === "" ? NaN : Number(remainingHeader);
      if (Number.isFinite(remaining) && remaining <= rateLimitFloor) {
        throw new Error(
          `${RATE_LIMIT_EXHAUSTED_MARKER} ${remaining}) after ${allItems.length} item(s); ` +
            `retrying cannot succeed until the quota window resets - ` +
            `see runbooks/contributor-profiles-failure-monitoring.md, "Fetch-PAT quota exhaustion"`
        );
      }
      if (delayMs) await delay(delayMs);
    }
  }
  return allItems;
}

/**
 * Walk a REST API list endpoint page-by-page until a short page (or an
 * empty page) signals the end, delaying between requests to stay under
 * rate limits.
 *
 * `buildUrl(page)` returns the URL for the given 1-indexed page; callers
 * own the query string (filters, sort, etc.) so this stays usable for any
 * paginated GitHub list endpoint, not just issues.
 */
export async function fetchAllPages(
  buildUrl,
  headers,
  { maxPages = REST_MAX_PAGES, perPage = REST_PER_PAGE, delayMs = REST_PAGE_DELAY_MS } = {}
) {
  const allItems = [];

  for (let page = 1; page <= maxPages; page++) {
    if (page > 1 && delayMs) await delay(delayMs);

    const items = await ghFetch(buildUrl(page), headers);
    if (items.length === 0) break;

    allItems.push(...items);

    if (items.length < perPage) break;
  }

  return allItems;
}
