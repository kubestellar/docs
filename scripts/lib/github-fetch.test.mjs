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
      (page) => `${API_BASE}/repos/o/r/issues?page=${page}`,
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
      (page) => `${API_BASE}/repos/o/r/issues?page=${page}`,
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
      (page) => `${API_BASE}/repos/o/r/issues?page=${page}`,
      {},
      { maxPages: 3, delayMs: 0 }
    );

    expect(items).toHaveLength(REST_PER_PAGE * 3);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("passes the per-page URL built by buildUrl", async () => {
    vi.stubGlobal("fetch", mockFetchJson([[]]));

    await fetchAllPages((page) => `${API_BASE}/x?page=${page}`, {}, { delayMs: 0 });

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
        headers: { get: (name) => (name === "link" && next ? next : null) },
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
        { body: [{ id: 1 }], next: '<https://api.github.com/next?after=abc&page=2>; rel="next"' },
        { body: [{ id: 2 }], next: null },
      ])
    );

    const items = await fetchLinkedPages(`${API_BASE}/first`, {}, { delayMs: 0 });

    expect(items).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetch).toHaveBeenNthCalledWith(1, `${API_BASE}/first`, { headers: {} });
    expect(fetch).toHaveBeenNthCalledWith(2, "https://api.github.com/next?after=abc&page=2", { headers: {} });
  });

  it("stops after the page with no link header", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchLinkedPages([{ body: [{ id: 1 }], next: null }])
    );

    const items = await fetchLinkedPages(`${API_BASE}/only`, {}, { delayMs: 0 });

    expect(items).toEqual([{ id: 1 }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects with GitHub API <status> when a later page fails, returning no partial data", async () => {
    const failing = vi.fn(async (url) =>
      url.endsWith("first")
        ? {
            ok: true,
            json: async () => [{ id: 1 }],
            headers: {
              get: () => '<https://api.github.com/second>; rel="next"',
            },
          }
        : { ok: false, status: 403, text: async () => "rate limit" }
    );
    vi.stubGlobal("fetch", failing);

    await expect(
      fetchLinkedPages(`${API_BASE}/first`, {}, { delayMs: 0 })
    ).rejects.toThrow(/GitHub API 403/);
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
