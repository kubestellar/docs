// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";

/**
 * GA4 click coverage for src/components/docs/DocsSourceActions.tsx.
 *
 * DocsSourceActions renders the three outbound source links on every docs
 * page (Compose a PR / View Source / Open Issue) and is the component that
 * took over the edit-page surface when EditPageLink was removed as dead
 * code (#7068) — taking with it the docs_edit_page_click event wired four
 * days after its last consumer disappeared (#6731). Until now, the live
 * surface rendered none of it: every click left the site unmeasured.
 *
 * These tests pin the bounded docs_source_action_click contract: one event
 * per link click, action drawn from the fixed three-value set, project_id
 * from the fixed ProjectId union, and never the raw href/filePath.
 */

vi.mock("@/hooks/useSharedConfig", () => ({
  useSharedConfig: () => ({ config: null }),
}));

// Mocked at the module boundary so the click tests below can assert the
// bounded docs_source_action_click event without a GA4 script ever loading
// (mirroring the InstallModal/useDocsSearch gtagEvent mocks).
const gtagEventMock = vi.fn();
vi.mock("@/components/GoogleAnalytics", () => ({
  gtagEvent: (...args: unknown[]) => gtagEventMock(...args),
}));

import { DocsSourceActions } from "../components/docs/DocsSourceActions";

afterEach(() => {
  cleanup();
  gtagEventMock.mockClear();
});

describe("DocsSourceActions — docs_source_action_click GA4 event", () => {
  it("fires once with action=compose_pr when the Compose a PR link is clicked", () => {
    render(
      <DocsSourceActions
        filePath="console/getting-started.md"
        projectId="console"
        pageTitle="Getting Started"
      />
    );
    fireEvent.click(screen.getByTitle("Compose a PR"));
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("docs_source_action_click", {
      project_id: "console",
      action: "compose_pr",
    });
  });

  it("fires once with action=view_source when the View Source link is clicked", () => {
    render(
      <DocsSourceActions
        filePath="console/getting-started.md"
        projectId="console"
        pageTitle="Getting Started"
      />
    );
    fireEvent.click(screen.getByTitle("View Source"));
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("docs_source_action_click", {
      project_id: "console",
      action: "view_source",
    });
  });

  it("fires once with action=open_issue when the Open Issue link is clicked", () => {
    render(
      <DocsSourceActions
        filePath="a2a/index.md"
        projectId="a2a"
        pageTitle="A2A"
      />
    );
    fireEvent.click(screen.getByTitle("Open Issue"));
    expect(gtagEventMock).toHaveBeenCalledTimes(1);
    expect(gtagEventMock).toHaveBeenCalledWith("docs_source_action_click", {
      project_id: "a2a",
      action: "open_issue",
    });
  });

  it("carries only the two bounded labels — never the href, filePath, or pageTitle", () => {
    render(
      <DocsSourceActions
        filePath="console/getting-started.md"
        projectId="console"
        pageTitle="Getting Started"
      />
    );
    fireEvent.click(screen.getByTitle("Compose a PR"));
    const [eventName, payload] = gtagEventMock.mock.calls[0];
    expect(eventName).toBe("docs_source_action_click");
    expect(Object.keys(payload as Record<string, unknown>).sort()).toEqual([
      "action",
      "project_id",
    ]);
    // Neither the resolved GitHub URL nor the page title may leak into the
    // event stream (unbounded, and page-title would grow a label per page).
    const serialised = JSON.stringify(gtagEventMock.mock.calls);
    expect(serialised).not.toContain("getting-started.md");
    expect(serialised).not.toContain("Getting Started");
    expect(serialised).not.toContain("github.com");
  });

  it("fires in the compact variant too (the DocsLayout header icon surface)", () => {
    render(
      <DocsSourceActions
        filePath="console/getting-started.md"
        projectId="console"
        pageTitle="Getting Started"
        variant="compact"
      />
    );
    fireEvent.click(screen.getByTitle("Compose a PR"));
    expect(gtagEventMock).toHaveBeenCalledWith("docs_source_action_click", {
      project_id: "console",
      action: "compose_pr",
    });
  });

  it("stays silent on render: no event fires until a link is clicked", () => {
    render(
      <DocsSourceActions
        filePath="console/getting-started.md"
        projectId="console"
        pageTitle="Getting Started"
      />
    );
    expect(gtagEventMock).not.toHaveBeenCalled();
  });
});
