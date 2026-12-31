/**
 * Unit tests for scripts/lib/github-fetch.mjs — the pure label-classification
 * and header-building helpers extracted from
 * scripts/generate-contributor-profiles.mjs. `ghFetch` itself wraps the
 * global `fetch` and is exercised indirectly by the runner; these tests
 * focus on the deterministic, network-free pieces.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  classifyIssueLabels,
  buildDefaultHeaders,
  requireGitHubTokenHeaders,
  fetchAllPages,
  fetchLinkedPages,
  ghFetch,
  API_BASE,
  REST_PER_PAGE,
  REST_MAX_PAGES,
  REST_PAGE_DELAY_MS,
  REST_PAGE_MAX_ATTEMPTS,
  RETRYABLE_STATUS,
  REST_RATE_LIMIT_FLOOR,
  RATE_LIMIT_EXHAUSTED_MARKER,
} from "./github-fetch.mjs";

describe("classifyIssueLabels", () => {
  it("classifies bug labels as bug", () => {
    expect(classifyIssueLabels([{ name: "bug" }])).toBe("bug");
    expect(classifyIssueLabels([{ name: "kind/bug" }])).toBe("bug");
    expect(classifyIssueLabels([{ name: "type/bug" }])).toBe("bug");
  });

  it("classifies feature labels as feature", () => {
    expect(classifyIssueLabels([{ name: "enhancement" }])).toBe("feature");
    expect(classifyIssueLabels([{ name: "kind/feature" }])).toBe("feature");
    expect(classifyIssueLabels([{ name: "type/feature" }])).toBe("feature");
  });

  it("classifies unrecognized or missing labels as other", () => {
    expect(classifyIssueLabels([])).toBe("other");
    expect(classifyIssueLabels([{ name: "documentation" }])).toBe("other");
  });

  it("returns the classification of the first matching label in list order", () => {
    expect(
      classifyIssueLabels([{ name: "enhancement" }, { name: "bug" }])
    ).toBe("feature");
    expect(
      classifyIssueLabels([{ name: "bug" }, { name: "enhancement" }])
    ).toBe("bug");
  });
});

describe("buildDefaultHeaders", () => {
  it("builds the expected GitHub REST API headers for a token", () => {
    expect(buildDefaultHeaders("abc123")).toEqual({
      Accept: "application/vnd.github+json",
      Authorization: "Bearer abc123",
      "X-GitHub-Api-Version": "2022-11-28",
    });
  });
});

describe("requireGitHubTokenHeaders", () => {
  it("returns the default headers for a tokened environment", () => {
    expect(requireGitHubTokenHeaders({ GITHUB_TOKEN: "tok" })).toEqual(
      buildDefaultHeaders("tok")
    );
  });

  it("exits with the shared usage error when GITHUB_TOKEN is missing", () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit called");
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => requireGitHubTokenHeaders({})).toThrow("process.exit called");
    expect(exit).toHaveBeenCalledWith(1);
    expect(err).toHaveBeenCalledWith(
      "Error: GITHUB_TOKEN environment variable is required"
    );
    exit.mockRestore();
    err.mockRestore();
  });
});

describe("REST constants", () => {
  it("exposes the expected pagination defaults", () => {
    expect(API_BASE).toBe("https://api.github.com");
    expect(REST_PER_PAGE).toBe(100);
    expect(REST_MAX_PAGES).toBe(100);
    expect(REST_PAGE_DELAY_MS).toBe(100);
  });

  it("retries transient server/rate-limit statuses, not client errors", () => {
    // The #7755 failure class is a 502 mid-walk; 429/403 rate-limit shapes
    // recover via Retry-After, while 4xx auth/scope errors never will.
    for (const status of [403, 429, 500, 502, 503, 504]) {
      expect(RETRYABLE_STATUS.has(status)).toBe(true);
    }
    for (const status of [400, 401, 404, 410, 422]) {
      expect(RETRYABLE_STATUS.has(status)).toBe(false);
    }
    expect(REST_PAGE_MAX_ATTEMPTS).toBeGreaterThanOrEqual(2);
  });

  it("exposes a quota floor and the spent-quota error marker (#8041)", () => {
    expect(REST_RATE_LIMIT_FLOOR).toBeGreaterThanOrEqual(0);
    expect(RATE_LIMIT_EXHAUSTED_MARKER).toContain("rate limit exhausted");
  });
});

describe("fetchAllPages", () => {
  function mockFetchJson(pages) {
    let call = 0;
    return vi.fn(async () => {
      const body = pages[call] ?? [];
      call += 1;
      return { ok: true, json: async () => body };
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stops after a short page and concatenates all items", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchJson([
        Array.from({ length: REST_PER_PAGE }, (_, i) => ({ id: i })),
        [{ id: "last" }],
      ])
    );

    const items = await fetchAllPages(
      page => `${API_BASE}/repos/o/r/issues?page=${page}`,
      {},
      { delayMs: 0 }
    );

    expect(items).toHaveLength(REST_PER_PAGE + 1);
    expect(items.at(-1)).toEqual({ id: "last" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("stops immediately on an empty first page", async () => {
    vi.stubGlobal("fetch", mockFetchJson([[]]));

    const items = await fetchAllPages(
      page => `${API_BASE}/repos/o/r/issues?page=${page}`,
      {},
      { delayMs: 0 }
    );

    expect(items).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stops at maxPages even if every page is full", async () => {
    const fullPages = Array.from({ length: 5 }, () =>
      Array.from({ length: REST_PER_PAGE }, (_, i) => ({ id: i }))
    );
    vi.stubGlobal("fetch", mockFetchJson(fullPages));

    const items = await fetchAllPages(
      page => `${API_BASE}/repos/o/r/issues?page=${page}`,
      {},
      { maxPages: 3, delayMs: 0 }
    );

    expect(items).toHaveLength(REST_PER_PAGE * 3);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("passes the per-page URL built by buildUrl", async () => {
    vi.stubGlobal("fetch", mockFetchJson([[]]));

    await fetchAllPages(
      page => `${API_BASE}/x?page=${page}`,
      {},
      { delayMs: 0 }
    );

    expect(fetch).toHaveBeenCalledWith(`${API_BASE}/x?page=1`, { headers: {} });
  });
});

describe("fetchLinkedPages", () => {
  // Mock response carrying both a JSON body and a `link` header, mirroring
  // GitHub REST list responses. `next` is the raw Link-header value (or
  // null when the page has no next link).
  function mockFetchLinkedPages(pages) {
    let call = 0;
    return vi.fn(async () => {
      const { body, next } = pages[call] ?? { body: [], next: null };
      call += 1;
      return {
        ok: true,
        json: async () => body,
        headers: { get: name => (name === "link" && next ? next : null) },
      };
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows rel=next links even when a page is short", async () => {
    // The cursor case PR #7655 fixed: GitHub can return a short page that
    // still carries a next link (cursor pagination past 1000+ items). A
    // page-number walker stops here and silently truncates the result.
    vi.stubGlobal(
      "fetch",
      mockFetchLinkedPages([
        {
          body: [{ id: 1 }],
          next: '<https://api.github.com/next?after=abc&page=2>; rel="next"',
        },
        { body: [{ id: 2 }], next: null },
      ])
    );

    const items = await fetchLinkedPages(
      `${API_BASE}/first`,
      {},
      { delayMs: 0 }
    );

    expect(items).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetch).toHaveBeenNthCalledWith(1, `${API_BASE}/first`, {
      headers: {},
    });
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      "https://api.github.com/next?after=abc&page=2",
      { headers: {} }
    );
  });

  it("stops after the page with no link header", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchLinkedPages([{ body: [{ id: 1 }], next: null }])
    );

    const items = await fetchLinkedPages(
      `${API_BASE}/only`,
      {},
      { delayMs: 0 }
    );

    expect(items).toEqual([{ id: 1 }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects with GitHub API <status> when a later page fails, returning no partial data", async () => {
    const failing = vi.fn(async url =>
      url.endsWith("first")
        ? {
            ok: true,
            json: async () => [{ id: 1 }],
            headers: {
              get: () => '<https://api.github.com/second>; rel="next"',
            },
          }
        : { ok: false, status: 422, text: async () => "validation failed" }
    );
    vi.stubGlobal("fetch", failing);

    await expect(
      fetchLinkedPages(`${API_BASE}/first`, {}, { delayMs: 0 })
    ).rejects.toThrow(/GitHub API 422/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  // The live failure class behind #8304: the contributor-profile step
  // died on a single socket close mid-walk (run 52884082727: "Failed
  // to fetch kubestellar/console: fetch failed" / UND_ERR_SOCKET
  // "other side closed"). The request never produced a response, so no
  // HTTP status exists to retry on: the retry loop must catch the
  // thrown TypeError and ride the same backoff instead of letting it
  // kill the walk. Shared mock shape for both arms below (the jscpd
  // ratchet holds the suite to no duplicated blocks): a two-page walk
  // whose second page fails on its first call, parameterized by
  // failure mode - "network" throws (no response exists), "502"
  // returns the transient server error, falsy never fails. The #7755
  // 502-recovery test rides the same factory.
  function mockFailingSecondPage(failure) {
    let secondCalls = 0;
    return vi.fn(async url => {
      if (url.endsWith("second")) {
        secondCalls += 1;
        if (secondCalls === 1) {
          if (failure === "network") {
            throw new TypeError("fetch failed");
          }
          if (failure === "502") {
            return {
              ok: false,
              status: 502,
              text: async () => '{"message": "Server Error"}',
              headers: { get: () => null },
            };
          }
        }
      }
      return {
        ok: true,
        json: async () => (url.endsWith("first") ? [{ id: 1 }] : [{ id: 2 }]),
        headers: {
          get: name =>
            name === "link" && url.endsWith("first")
              ? '<https://api.github.com/second>; rel="next"'
              : null,
        },
      };
    });
  }

  it("retries a transient 502 mid-walk and completes the fetch (#7755)", async () => {
    // The live failure class: kubestellar/console's issue walk died at
    // page 101 on GitHub API 502 {"message":"Server Error"} (run
    // 47596871367). One transient 5xx must not kill a 100-page walk.
    vi.stubGlobal("fetch", mockFailingSecondPage("502"));

    const items = await fetchLinkedPages(
      `${API_BASE}/first`,
      {},
      { delayMs: 0, retryBaseDelayMs: 0 }
    );

    expect(items).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("honors Retry-After when a rate-limited page carries one", async () => {
    // retryBaseDelayMs is deliberately huge: if the walk ignored the
    // server's Retry-After and used the exponential backoff instead, this
    // test would not finish within its timeout.
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return {
            ok: false,
            status: 429,
            text: async () => "rate limit",
            headers: { get: name => (name === "retry-after" ? "1" : null) },
          };
        }
        return {
          ok: true,
          json: async () => [{ id: 1 }],
          headers: { get: () => null },
        };
      })
    );

    const items = await fetchLinkedPages(
      `${API_BASE}/first`,
      {},
      { delayMs: 0, retryBaseDelayMs: 60000 }
    );

    expect(items).toEqual([{ id: 1 }]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("retries a network-level fetch failure mid-walk and completes the fetch (#8304)", async () => {
    vi.stubGlobal("fetch", mockFailingSecondPage("network"));

    const items = await fetchLinkedPages(
      `${API_BASE}/first`,
      {},
      { delayMs: 0, retryBaseDelayMs: 0 }
    );

    expect(items).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("gives up after maxAttempts consecutive network failures and reports the failure class (#8304)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      })
    );

    await expect(
      fetchLinkedPages(
        `${API_BASE}/first`,
        {},
        { delayMs: 0, retryBaseDelayMs: 0 }
      )
    ).rejects.toThrow(/GitHub API network failure after 3 attempts/);
    expect(fetch).toHaveBeenCalledTimes(REST_PAGE_MAX_ATTEMPTS);
  });

  it("gives up after maxAttempts consecutive failures and reports the status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 503,
        text: async () => '{"message": "Service Unavailable"}',
        headers: { get: () => null },
      }))
    );

    await expect(
      fetchLinkedPages(
        `${API_BASE}/first`,
        {},
        { delayMs: 0, retryBaseDelayMs: 0 }
      )
    ).rejects.toThrow(/GitHub API 503/);
    expect(fetch).toHaveBeenCalledTimes(REST_PAGE_MAX_ATTEMPTS);
  });

  it("does not retry non-retryable statuses like 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 404,
        text: async () => "Not Found",
        headers: { get: () => null },
      }))
    );

    await expect(
      fetchLinkedPages(`${API_BASE}/first`, {}, { delayMs: 0 })
    ).rejects.toThrow(/GitHub API 404/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  // A two-page walk whose first page carries a next link; `remainingByPage`
  // maps each URL to the x-ratelimit-remaining value its response reports.
  function mockQuotaAwareWalk(remainingByPage) {
    return vi.fn(async url => ({
      ok: true,
      json: async () => [{ id: url.endsWith("first") ? 1 : 2 }],
      headers: {
        get: name => {
          if (name === "link") {
            return url.endsWith("first")
              ? '<https://api.github.com/second>; rel="next"'
              : null;
          }
          if (name === "x-ratelimit-remaining") {
            return remainingByPage[url];
          }
          return null;
        },
      },
    }));
  }

  it("aborts the walk with the spent-quota class when the next page would exceed the quota floor (#8041)", async () => {
    // The live failure class: the token's hourly quota is spent mid-walk
    // (run 49916711420 died at page 48 of kubestellar/console). The page
    // itself succeeded, but x-ratelimit-remaining hit the floor, so asking
    // for the next page (or retrying it) cannot succeed until the window
    // resets. The walk must stop here with a classable error, not burn
    // maxAttempts retries per remaining page.
    vi.stubGlobal("fetch", mockQuotaAwareWalk({ [`${API_BASE}/first`]: "1" }));

    await expect(
      fetchLinkedPages(`${API_BASE}/first`, {}, { delayMs: 0 })
    ).rejects.toThrow(/rate limit exhausted for this token/);
    // Only the first page was requested: no retry, no next page.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps walking while the quota stays above the floor", async () => {
    vi.stubGlobal(
      "fetch",
      mockQuotaAwareWalk({
        [`${API_BASE}/first`]: "4999",
        "https://api.github.com/second": "4998",
      })
    );

    const items = await fetchLinkedPages(
      `${API_BASE}/first`,
      {},
      { delayMs: 0 }
    );

    expect(items).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not consult the quota on the final page (no next link)", async () => {
    // remaining=0 on a page with no next link means the walk already
    // finished; that page's items must not be thrown away.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => [{ id: 1 }],
        headers: {
          get: name => (name === "x-ratelimit-remaining" ? "0" : null),
        },
      }))
    );

    const items = await fetchLinkedPages(
      `${API_BASE}/only`,
      {},
      { delayMs: 0 }
    );

    expect(items).toEqual([{ id: 1 }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("treats an absent x-ratelimit-remaining header as unlimited, not spent (#8041)", async () => {
    // Number(null) is 0, not NaN: a naive Number(headers.get(...)) reads
    // an absent header as a spent quota and aborts every walk whose
    // responses carry no quota header (the mocked-walk shape, and any
    // proxy that strips it). The two pre-existing mockFetchLinkedPages
    // tests (short-page cursor walk, 502-retry walk) pin this by
    // construction: their header stubs return null for the quota name.
    vi.stubGlobal(
      "fetch",
      mockFetchLinkedPages([
        {
          body: [{ id: 1 }],
          next: '<https://api.github.com/second>; rel="next"',
        },
        { body: [{ id: 2 }], next: null },
      ])
    );

    const items = await fetchLinkedPages(
      `${API_BASE}/first`,
      {},
      { delayMs: 0 }
    );

    expect(items).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("ghFetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects with GitHub API <status> on a non-2xx response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 404,
        text: async () => "Not Found",
      }))
    );

    await expect(ghFetch(`${API_BASE}/x`, {})).rejects.toThrow(
      /GitHub API 404[\s\S]*Not Found/
    );
  });

  it("still rejects (with empty body) when reading the error body throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 500,
        text: async () => {
          throw new Error("body unavailable");
        },
      }))
    );

    await expect(ghFetch(`${API_BASE}/x`, {})).rejects.toThrow(
      "GitHub API 500"
    );
  });

  it("returns the parsed JSON body on success", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => [{ id: 7 }] }))
    );

    await expect(ghFetch(`${API_BASE}/x`, {})).resolves.toEqual([{ id: 7 }]);
    expect(fetch).toHaveBeenCalledWith(`${API_BASE}/x`, { headers: {} });
  });
});
